// ESPN'den kadro, maaş ve istatistik çeker; data/league.json üretir.
// Ayrıca logo ve oyuncu fotoğraflarını assets/ altına indirir (aynı origin = canvas'a güvenli).
// Çalıştır: node scripts/fetch_data.mjs   (Node 20+)
import fs from "node:fs/promises";
import path from "node:path";
import { computeTradeValue } from "../js/value.js";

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
    await fs.writeFile(file, Buffer.from(await r.arrayBuffer()));
    return true;
  } catch { return false; }
}

// Teşhis: ham ESPN verisinden örnekler (data/debug.json). Sorun çözülünce silinebilir.
const debug = { zeroSalary: [], statsError: null, statsKeys: null, statsSample: null, statsParsed: 0 };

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
      const cur = [a.contract?.salary, cs.find((c) => c.season?.year === year)?.salary, a.contract?.incomingTradeValue].find((v) => v > 0) || 0;
      if (!cur && debug.zeroSalary.length < 4) {
        debug.zeroSalary.push({ name: a.displayName, keys: Object.keys(a), contract: a.contract ?? null, contracts: cs.slice(0, 3), year });
      }
      return {
        id: String(a.id),
        name: a.displayName || a.fullName,
        pos: a.position?.abbreviation || "",
        age: a.age ?? null,
        salary: cur || 0,
        yearsLeft: a.contract?.yearsRemaining ?? null,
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

  // 3) İstatistikler (başarısız olursa maaş/yaş tahminiyle devam)
  const stats = new Map();
  try {
    for (let page = 1; page <= 15; page++) {
      const url = `${WEB}/statistics/byathlete?region=us&lang=en&contentorigin=espn&isqualified=false&page=${page}&limit=50&sort=offensive.avgPoints%3Adesc&season=${year}&seasontype=2`;
      const d = await getJson(url, 2);
      const list = d.athletes || [];
      if (page === 1) { debug.statsKeys = Object.keys(d); debug.statsSample = JSON.stringify(list[0] ?? d).slice(0, 3000); }
      if (!list.length) break;
      for (const it of list) {
        const m = {};
        for (const cat of it.categories || []) (cat.names || []).forEach((n, i) => (m[n] = cat.values?.[i]));
        stats.set(String(it.athlete?.id), {
          gp: +m.gamesPlayed || 0, mpg: +m.avgMinutes || 0, pts: +m.avgPoints || 0,
          reb: +m.avgRebounds || 0, ast: +m.avgAssists || 0, stl: +m.avgSteals || 0, blk: +m.avgBlocks || 0,
        });
      }
    }
    console.log("İstatistik bulunan oyuncu:", stats.size);
    debug.statsParsed = stats.size;
  } catch (e) {
    debug.statsError = e.message;
    console.warn("İstatistikler alınamadı, maaş/yaş tahmini kullanılacak:", e.message);
  }

  // 4) Değerler + override'lar
  let overrides = {};
  try { overrides = JSON.parse(await fs.readFile(path.join(ROOT, "overrides.json"), "utf8")); } catch {}
  for (const t of teams) {
    for (const p of t.players) {
      p.stats = stats.get(p.id) || null;
      p.tv = computeTradeValue(p);
      const o = overrides[p.id] ?? overrides[p.name];
      if (o && typeof o.value === "number") p.tv = o.value;
      if (o && o.noTrade === true) p.noTrade = true;
    }
  }

  // 5) Sağlık kontrolü: bozuk veriyle siteyi ezme
  const total = teams.reduce((s, t) => s + t.players.length, 0);
  const withSalary = teams.reduce((s, t) => s + t.players.filter((p) => p.salary > 0).length, 0);
  if (teams.length < 30 || total < 350 || withSalary < 300) {
    throw new Error(`Veri şüpheli: ${teams.length} takım, ${total} oyuncu, ${withSalary} maaşlı. Yazılmadı.`);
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
    teams: teams.map((t) => ({
      id: t.id, abbr: t.abbr, name: t.name, color: t.color,
      logo: `assets/logos/${t.abbr.toLowerCase()}.png`,
      players: t.players.map((p) => ({
        id: p.id, name: p.name, pos: p.pos, age: p.age, salary: p.salary, tv: p.tv, noTrade: p.noTrade,
        headshot: `assets/players/${p.id}.png`,
      })),
    })),
  };
  await fs.mkdir(path.join(ROOT, "data"), { recursive: true });
  await fs.writeFile(path.join(ROOT, "data/league.json"), JSON.stringify(out));
  debug.zeroSalaryCount = teams.reduce((s, t) => s + t.players.filter((p) => !p.salary).length, 0);
  await fs.writeFile(path.join(ROOT, "data/debug.json"), JSON.stringify(debug, null, 1));
  console.log(`Yazıldı: ${out.teams.length} takım, ${total} oyuncu`);
}

main().catch((e) => { console.error(e); process.exit(1); });
