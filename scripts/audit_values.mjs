// Valuation audit: node scripts/audit_values.mjs [out.json]
// Rebuilds every player's value from the raw files in data/ and writes one row per player.
import fs from "node:fs";
import path from "node:path";
import { evaluate, assignStars, gameScore, trueShooting } from "../js/value.js";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const read = (f, d = {}) => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, "data", f), "utf8")); } catch { return d; } };
const league = read("league.json"), cur = read("stats.json"), prev = read("stats_prev.json"), contracts = read("contracts.json");
const norm = (n) => n.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[.'’\-]/g, "").replace(/\b(jr|sr|ii|iii|iv)\b/g, "").replace(/\s+/g, " ").trim();

const overrides = (() => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, "overrides.json"), "utf8")); } catch { return {}; } })();
const rows = [];
for (const t of league.teams) for (const p of t.players) {
  if (p.salaryEst) continue;
  const input = { ...p, rating: (overrides[p.id] ?? overrides[p.name])?.rating, cur: cur[p.id] ?? null, prev: prev[p.id] ?? null, contract: contracts[`${t.abbr}|${norm(p.name)}`] ?? null };
  const e = evaluate(input);
  const m = input.cur;
  rows.push({
    id: p.id, name: p.name, team: t.abbr, pos: p.pos, age: p.age, salary: p.salary, years: e.years,
    gp: m?.gamesPlayed ?? 0, mpg: m ? +m.avgMinutes.toFixed(1) : 0, pts: m ? +m.avgPoints.toFixed(1) : 0, reb: m ? +m.avgRebounds.toFixed(1) : 0, ast: m ? +m.avgAssists.toFixed(1) : 0,
    ts: m ? +((trueShooting(m) ?? 0) * 100).toFixed(1) : null,
    gsCur: e.gsCur != null ? +e.gsCur.toFixed(1) : null, gsPrev: e.gsPrev != null ? +e.gsPrev.toFixed(1) : null,
    perf: e.perf, ovr: e.ovr, ageMult: e.ageMult, contractAdj: e.contractAdj, tvOld: p.tv, tv: e.tv,
  });
}
const thr = assignStars(rows);
const oldRank = [...rows].sort((a, b) => b.tvOld - a.tvOld); oldRank.forEach((r, i) => (r.rankOld = i + 1));
const newRank = [...rows].sort((a, b) => b.tv - a.tv); newRank.forEach((r, i) => (r.rank = i + 1));
const starsOld = (tv) => (tv >= 75 ? 5 : tv >= 55 ? 4 : tv >= 38 ? 3 : tv >= 22 ? 2 : 1);
rows.forEach((r) => (r.starOld = starsOld(r.tvOld)));
const out = { thresholds: thr, rows: newRank };
fs.writeFileSync(process.argv[2] || "/tmp/audit.json", JSON.stringify(out));
console.log("rows", rows.length, "thresholds", thr);
