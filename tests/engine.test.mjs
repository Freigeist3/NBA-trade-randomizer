// Çalıştır: node tests/engine.test.mjs
// Sahte (örnek) verilerle motoru 870 takım çiftinde, iki modda dener ve
// üretilen her takasın kuralları bağımsız bir denetleyiciyle doğrular.
import { RULES, makeState, generateTrade, starsOf } from "../js/engine.js";
import { computeTradeValue } from "../js/value.js";

let seed = 12345;
const rng = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
const rint = (a, b) => Math.floor(a + rng() * (b - a + 1));

function fakeTeam(i) {
  const players = [];
  const n = rint(14, 16);
  for (let k = 0; k < n; k++) {
    let salary;
    if (k < 2) salary = rint(30, 55) * 1e6;
    else if (k < 6) salary = rint(8, 30) * 1e6;
    else salary = rint(1_400_000, 8_000_000);
    const p = {
      id: `${i}-${k}`,
      name: `P${i}_${k}`,
      age: rint(20, 36),
      salary,
      stats: { gp: 20, mpg: 30 - k, pts: Math.max(2, 28 - k * 2 + rint(-3, 3)), reb: rint(2, 9), ast: rint(1, 8), stl: 1, blk: 0.5 },
    };
    p.tv = computeTradeValue(p);
    players.push(p);
  }
  return { abbr: `T${i}`, players };
}

const teams = Array.from({ length: 30 }, (_, i) => fakeTeam(i));
const states = teams.map(makeState);
const payrolls = states.map((s) => Math.round(s.payroll / 1e6));
console.log("Payroll aralığı (M$):", Math.min(...payrolls), "-", Math.max(...payrolls));

// Bağımsız denetleyici (motordan ayrı yazıldı)
function verify(st, give, get) {
  const out = give.reduce((s, p) => s + p.salary, 0);
  const inn = get.reduce((s, p) => s + p.salary, 0);
  const after = st.payroll - out + inn;
  const size = st.roster.length - give.length + get.length;
  if (size > Math.max(15, st.roster.length) || size < 13) return "kadro";
  if (after > RULES.cap + RULES.cushion) {
    let max;
    if (out <= 9_100_000) max = 2 * out + 250_000;
    else if (out <= 35_200_000) max = out + 9_100_000;
    else max = 1.25 * out + 250_000;
    if (inn > max) return "eşleştirme";
  }
  if (after > RULES.apron1 && inn > out) return "apron1";
  if (after > RULES.apron2 && give.length > 1) return "apron2-birleştirme";
  return null;
}

const stats = { balanced: { ok: 0, none: 0, bad: 0, ratioSum: 0, starBad: 0 }, crazy: { ok: 0, none: 0, bad: 0, ratioSum: 0, starBad: 0 } };
const t0 = Date.now();
for (let a = 0; a < 30; a++) {
  for (let b = 0; b < 30; b++) {
    if (a === b) continue;
    for (const mode of ["balanced", "crazy"]) {
      const r = generateTrade(states[a], states[b], mode, rng);
      const s = stats[mode];
      if (!r) { s.none++; continue; }
      const e1 = verify(states[a], r.aSends, r.bSends);
      const e2 = verify(states[b], r.bSends, r.aSends);
      if (e1 || e2) { s.bad++; console.log("GEÇERSİZ", mode, a, b, e1, e2); continue; }
      s.ok++;
      s.ratioSum += r.ratio;
      const sa = starsOf(r.aSends[0].tv), sb = starsOf(r.bSends[0].tv);
      if (mode === "balanced" && Math.abs(sa - sb) > 1) s.starBad++;
    }
  }
}
console.log("Süre:", Date.now() - t0, "ms");
for (const m of ["balanced", "crazy"]) {
  const s = stats[m];
  console.log(m, { üretilen: s.ok, bulunamayan: s.none, kuralİhlali: s.bad, ortalamaDenge: (s.ratioSum / Math.max(1, s.ok)).toFixed(2), yıldızFarkıİhlali: s.starBad });
}
if (stats.balanced.bad || stats.crazy.bad || stats.balanced.starBad) { console.error("TEST BAŞARISIZ"); process.exit(1); }
console.log("TEST GEÇTİ");
