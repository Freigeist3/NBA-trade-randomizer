// ESPN'den kadro, maaş ve istatistik çeker; data/league.json üretir.
// Ayrıca logo ve oyuncu fotoğraflarını assets/ altına indirir (aynı origin = canvas'a güvenli).
// Çalıştır: node scripts/fetch_data.mjs   (Node 20+)
import fs from "node:fs/promises";
import path from "node:path";
import { evaluate, assignStars, starOfLevel } from "../js/value.js";
import { parseFutureDraft, buildPickTable } from "./realgm_picks.mjs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const SITE = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba";
const WEB = "https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba";

async function getJson(url, tries = 3) {
  for (let i = 1; i <= tries; i++) {
    try {
      const r = await fetch(url, { headers: { "user-agent": "nba-trade-randomizer" } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } catch (e) {
      if (i === tries) throw new Error(`${url}: ${e.message}`);
      await new Promise((r) => setTimeout(r, 800 * i));
    }
  }
}

async function pool(items, n, fn) {
  const q = [...items];
  await Promise.all(Array.from({ length: n }, async () => { while (q.length) await fn(q.shift()); }));
}

async function saveImage(url, file) {
  if (!url) return false;
  try { await fs.access(file); return true; } catch {}
  try {
    const r = await fetch(url);
    if (!r.ok) return false;
    await fs.mkdir(path.dirname(file), { recursive: true });
    let buf = Buffer.from(await r.arrayBuffer());
    // Keep images small so the site loads fast (logos 256px palette PNG, headshots 220px). Needs `sharp` (installed in the workflow).
    try {
      const { default: sharp } = await import("sharp");
      const isLogo = file.includes(`${path.sep}logos${path.sep}`);
      const img = sharp(buf).resize(isLogo ? 256 : 220, isLogo ? 256 : 220, { fit: "inside" });
      buf = await (isLogo ? img.png({ palette: true, colours: 128 }) : img.png({ compressionLevel: 9 })).toBuffer();
    } catch {}
    await fs.writeFile(file, buf);
    return true;
  } catch { return false; }
}

// Teşhis: ham ESPN verisinden örnekler (data/debug.json). Sorun çözülünce silinebilir.
const debug = { zeroSalary: [], statsError: null, statsKeys: null, statsSample: null, statsParsed: 0 };


// ---- Basketball-Reference: ESPN'de sözleşmesi olmayan oyuncular için maaş ----
// Nazik kullanım: günde bir kez, 30 sayfa, istekler arası 4 sn (BBR sınırı dakikada 20 istek).
const BBR_CODE = { GS: "GSW", NO: "NOP", NY: "NYK", SA: "SAS", UTAH: "UTA", WSH: "WAS", BKN: "BRK", CHA: "CHO", PHX: "PHO" };
const norm = (n) => n.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[.'’\-]/g, "").replace(/\b(jr|sr|ii|iii|iv)\b/g, "").replace(/\s+/g, " ").trim();
const decode = (t) => t.replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, "&");

const contracts = {};
async function bbrSalaries(teams) {
  const byTeam = new Map(), all = new Map();
  debug.bbr = { ok: 0, failed: [], header: null };
  for (const t of teams) {
    const code = BBR_CODE[t.abbr] || t.abbr;
    try {
      const r = await fetch(`https://www.basketball-reference.com/contracts/${code}.html`, { headers: { "user-agent": "Mozilla/5.0 (compatible; nba-trade-randomizer; daily)" } });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const html = await r.text();
      const hm = html.match(/<th[^>]*data-stat="y1"[^>]*>([^<]*)</);
      if (hm && !debug.bbr.header) debug.bbr.header = hm[1];
      const rows = html.split(/<tr[ >]/).slice(1);
      const map = new Map();
      for (const row of rows) {
        const nmx = row.match(/data-stat="player"[^>]*>(?:<a[^>]*>)?([^<]+)</);
        if (nmx) {
          const cells = [...row.matchAll(/<td([^>]*)data-stat="y(\d)"([^>]*)>\$?([\d,]*)</g)].map((m) => [+m[2], parseInt((m[4] || "0").replace(/,/g, ""), 10) || 0, ((m[1] + m[3]).match(/class="([^"]*)"/) || [])[1] || ""]);
          if (cells.length) contracts[`${t.abbr}|${norm(decode(nmx[1]))}`] = cells.sort((a, b) => a[0] - b[0]).map((c) => [c[1], c[2].replace(/\bright\b|\bcenter\b|\bleft\b/g, "").trim()]);
        }
        const nm = row.match(/data-stat="player"[^>]*>(?:<a[^>]*>)?([^<]+)</);
        const sal = row.match(/data-stat="y1"[^>]*>\$?([\d,]+)</);
        if (!nm || !sal) continue;
        const v = parseInt(sal[1].replace(/,/g, ""), 10);
        if (v > 0) { map.set(norm(decode(nm[1])), v); all.set(norm(decode(nm[1])), v); }
      }
      byTeam.set(t.abbr, map); debug.bbr.ok++;
    } catch (e) { debug.bbr.failed.push(`${t.abbr}: ${e.message}`); }
    await new Promise((r) => setTimeout(r, 4000));
  }
  let filled = 0, missing = [];
  for (const t of teams) for (const p of t.players) {
    if (!p.salaryEst) continue;
    const key = norm(p.name);
    const v = byTeam.get(t.abbr)?.get(key) ?? all.get(key);
    if (v) { p.salary = v; p.salaryEst = false; filled++; } else if (missing.length < 15) missing.push(p.name);
  }
  debug.bbr.filled = filled; debug.bbr.stillMissing = missing;
  console.log(`BBR maaş tamamlandı: ${filled}`);
}

const seasonEndYear = () => { const d = new Date(); return d.getUTCMonth() >= 8 ? d.getUTCFullYear() + 1 : d.getUTCFullYear(); };

async function main() {
  // 1) Takımlar
  const tl = await getJson(`${SITE}/teams`);
  const rawTeams = tl.sports[0].leagues[0].teams.map((t) => t.team);
  console.log("Takım:", rawTeams.length);

  // 2) Kadrolar
  const teams = [];
  let year = seasonEndYear();
  await pool(rawTeams, 5, async (t) => {
    const data = await getJson(`${SITE}/teams/${t.id}/roster`);
    if (data.season?.year) year = data.season.year;
    let athletes = data.athletes || [];
    if (athletes[0]?.items) athletes = athletes.flatMap((g) => g.items);
    const players = athletes.map((a) => {
      const cs = a.contracts || [];
      let cur = [a.contract?.salary, cs.find((c) => c.season?.year === year)?.salary, a.contract?.incomingTradeValue].find((v) => v > 0) || 0;
      let salaryEst = false;
      if (!cur) {
        // ESPN'de güncel sözleşme yok (yeni imza / rookie): son bilinen maaş, o da yoksa kıdeme göre tahmin.
        const last = [...cs].sort((x, y) => (y.season?.year ?? 0) - (x.season?.year ?? 0)).find((c) => c.salary > 0);
        cur = last ? last.salary : (a.experience?.years ?? 0) === 0 ? 2_500_000 : 2_000_000;
        salaryEst = true;
      }
      if (!cur && debug.zeroSalary.length < 4) {
        debug.zeroSalary.push({ name: a.displayName, keys: Object.keys(a), contract: a.contract ?? null, contracts: cs.slice(0, 3), year });
      }
      return {
        id: String(a.id),
        name: a.displayName || a.fullName,
        pos: a.position?.abbreviation || "",
        age: a.age ?? null,
        salary: cur || 0,
        salaryEst,
        yearsLeft: a.contract?.yearsRemaining ?? null,
        exp: a.experience?.years ?? null,
        draft: a.draft ? { y: a.draft.year ?? null, r: a.draft.round ?? null, s: a.draft.selection ?? null } : null,
        noTrade: !!a.contract?.tradeRestriction,
        headshotUrl: a.headshot?.href || `https://a.espncdn.com/i/headshots/nba/players/full/${a.id}.png`,
      };
    });
    teams.push({
      id: String(t.id), abbr: t.abbreviation, name: t.displayName,
      color: t.color, logoUrl: t.logos?.[0]?.href, players,
    });
  });
  teams.sort((a, b) => a.name.localeCompare(b.name));

  try { await bbrSalaries(teams); } catch (e) { debug.bbrError = e.message; console.warn('BBR maaşları alınamadı:', e.message); }

  // 3) Statistics: current and previous season (value model blends both), plus standings.
  const fetchStats = async (season, label) => {
    const raw = {};
    try {
      for (let page = 1; page <= 15; page++) {
        const url = `${WEB}/statistics/byathlete?region=us&lang=en&contentorigin=espn&isqualified=false&page=${page}&limit=50&sort=offensive.avgPoints%3Adesc&season=${season}&seasontype=2`;
        const d = await getJson(url, 2);
        const list = d.athletes || [];
        if (!list.length) break;
        const defs = Object.fromEntries((d.categories || []).map((c) => [c.name, c.names || []]));
        for (const it of list) {
          const m = {};
          for (const cat of it.categories || []) (defs[cat.name] || cat.names || []).forEach((n, i) => (m[n] = cat.values?.[i]));
          raw[String(it.athlete?.id)] = m;
        }
      }
      debug[label] = Object.keys(raw).length;
    } catch (e) { debug[label + "Error"] = e.message; console.warn(label, "failed:", e.message); }
    return raw;
  };
  const rawStats = await fetchStats(year, "statsParsed");
  const rawPrev = await fetchStats(year - 1, "statsPrevParsed");
  const toStats = (m) => m && {
    gp: +m.gamesPlayed || 0, mpg: +m.avgMinutes || 0, pts: +m.avgPoints || 0,
    reb: +m.avgRebounds || 0, ast: +m.avgAssists || 0, stl: +m.avgSteals || 0, blk: +m.avgBlocks || 0,
  };
  const stats = new Map(Object.entries(rawStats).map(([id, m]) => [id, toStats(m)]));
  console.log("Players with stats:", stats.size, "| previous season:", Object.keys(rawPrev).length);

  // Standings (wins/losses) for projecting draft-pick value. Optional: failures are ignored.
  const records = {};
  try {
    const st = await getJson(`https://site.api.espn.com/apis/v2/sports/basketball/nba/standings?season=${year}`, 2);
    const entries = (st.children || []).flatMap((c) => c.standings?.entries || []);
    for (const e of entries) {
      const g = (n) => e.stats?.find((x) => x.name === n)?.value;
      records[String(e.team?.id)] = { w: g("wins") ?? 0, l: g("losses") ?? 0 };
    }
    debug.standings = Object.keys(records).length;
  } catch (e) { debug.standingsError = e.message; }
  for (const t of teams) { const r = records[t.id]; if (r) { t.w = r.w; t.l = r.l; } }

  // 4) Values (see js/value.js) + manual overrides + league-relative star ratings
  let overrides = {};
  try { overrides = JSON.parse(await fs.readFile(path.join(ROOT, "overrides.json"), "utf8")); } catch {}
  for (const t of teams) {
    for (const p of t.players) {
      const o = overrides[p.id] ?? overrides[p.name];
      const e = evaluate({ ...p, rating: o?.rating, yl: p.yearsLeft, cur: rawStats[p.id] ?? null, prev: rawPrev[p.id] ?? null, contract: contracts[`${t.abbr}|${norm(p.name)}`] ?? null });
      p.tv = e.tv; p.ovr = e.ovr;
      if (o && typeof o.value === "number") p.tv = o.value;
      if (o && o.noTrade === true) p.noTrade = true;
    }
  }
  const rated = teams.flatMap((t) => t.players).filter((p) => !p.salaryEst && p.salary >= 1_200_000);
  const starCuts = assignStars(rated);
  for (const t of teams) for (const p of t.players) if (p.star == null) p.star = starOfLevel(p.ovr);

  // 5) Sağlık kontrolü: bozuk veriyle siteyi ezme
  const total = teams.reduce((s, t) => s + t.players.length, 0);
  const withSalary = teams.reduce((s, t) => s + t.players.filter((p) => p.salary > 0).length, 0);
  if (teams.length < 30 || total < 350 || withSalary < 300) {
    throw new Error(`Veri şüpheli: ${teams.length} takım, ${total} oyuncu, ${withSalary} maaşlı. Yazılmadı.`);
  }


  // 5b) Future draft picks. ESPN has no public data for them; RealGM lists who holds what but blocks the GitHub runner (HTTP 403),
  // so the Action falls back to data/picks_snapshot.json, which is refreshed by hand from a normal browser.
  let pickTable = null, picksAsOf = null;
  const fromSnapshot = async () => {
    const snap = JSON.parse(await fs.readFile(path.join(ROOT, "data/picks_snapshot.json"), "utf8"));
    picksAsOf = snap.fetched;
    return Object.fromEntries(Object.entries(snap.teams).map(([abbr, e]) => [abbr, {
      picks: e.p.map((k) => { const [year, round, from] = k.split("-"); return { year: +year, round: +round, from }; }),
      firstCount: e.fc,
    }]));
  };
  try {
    const byYear = {};
    for (const y of [2027, 2028, 2029, 2030]) {
      const r = await fetch(`https://basketball.realgm.com/nba/draft/future_drafts/summary/${y}`, { headers: { "user-agent": "Mozilla/5.0 (compatible; nba-trade-randomizer; daily)" } });
      if (!r.ok) throw new Error(`RealGM ${y}: HTTP ${r.status}`);
      byYear[y] = parseFutureDraft(await r.text(), y);
      await new Promise((r) => setTimeout(r, 3000));
    }
    const last = (n) => { const w = n.trim().split(/\s+/).pop().toLowerCase(); return w === "sixers" ? "76ers" : w; };
    const byName = {};
    for (const t of teams) byName[last(t.name)] = t.abbr;
    const named = Object.fromEntries(Object.entries(byYear).map(([y, m]) => [y, Object.fromEntries(Object.entries(m).map(([n, v]) => [last(n), v]))]));
    pickTable = buildPickTable(named, byName);
    const nTeams = Object.keys(pickTable).length, nPicks = Object.values(pickTable).reduce((s, e) => s + e.picks.length, 0);
    if (nTeams < 30 || nPicks < 60) throw new Error(`pick table looks wrong: ${nTeams} teams, ${nPicks} picks`);
    picksAsOf = new Date().toISOString().slice(0, 10);
    debug.picks = { source: "live", teams: nTeams, tradeablePicks: nPicks };
  } catch (e) {
    console.warn("Live pick fetch failed, using snapshot:", e.message);
    try { pickTable = await fromSnapshot(); debug.picks = { source: "snapshot", asOf: picksAsOf, liveError: e.message }; }
    catch (e2) { pickTable = null; debug.picks = { source: "none", error: e2.message }; }
  }

  // 6) Görseller
  const jobs = [];
  for (const t of teams) {
    jobs.push(async () => { await saveImage(t.logoUrl, path.join(ROOT, "assets/logos", `${t.abbr.toLowerCase()}.png`)); });
    for (const p of t.players) if (p.salary >= 1_200_000) jobs.push(async () => { await saveImage(p.headshotUrl, path.join(ROOT, "assets/players", `${p.id}.png`)); });
  }
  await pool(jobs, 8, (j) => j());

  // 7) Yaz
  const out = {
    updated: new Date().toISOString(),
    season: year,
    starCuts,
    picksAsOf,
    teams: teams.map((t) => ({
      id: t.id, abbr: t.abbr, name: t.name, color: t.color, w: t.w ?? null, l: t.l ?? null,
      logo: `assets/logos/${t.abbr.toLowerCase()}.png`,
      ...(pickTable?.[t.abbr] ? { picks: pickTable[t.abbr].picks, firstCount: pickTable[t.abbr].firstCount } : {}),
      players: t.players.map((p) => ({
        id: p.id, name: p.name, pos: p.pos, age: p.age, salary: p.salary, salaryEst: p.salaryEst, tv: p.tv, ovr: p.ovr, star: p.star, noTrade: p.noTrade, yl: p.yearsLeft, exp: p.exp, dr: p.draft,
        headshot: `assets/players/${p.id}.png`,
      })),
    })),
  };
  await fs.mkdir(path.join(ROOT, "data"), { recursive: true });
  await fs.writeFile(path.join(ROOT, "data/league.json"), JSON.stringify(out));
  // Audit/model inputs (not loaded by the site): every ESPN stat column per player, and BBR multi-year contracts.
  await fs.writeFile(path.join(ROOT, "data/stats.json"), JSON.stringify(rawStats));
  await fs.writeFile(path.join(ROOT, "data/stats_prev.json"), JSON.stringify(rawPrev));
  await fs.writeFile(path.join(ROOT, "data/contracts.json"), JSON.stringify(contracts));
  debug.estimatedSalaryCount = teams.reduce((s, t) => s + t.players.filter((p) => p.salaryEst).length, 0);
  await fs.writeFile(path.join(ROOT, "data/debug.json"), JSON.stringify(debug, null, 1));
  console.log(`Yazıldı: ${out.teams.length} takım, ${total} oyuncu`);
}

main().catch((e) => { console.error(e); process.exit(1); });
