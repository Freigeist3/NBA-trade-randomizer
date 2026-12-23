// Run: node tests/engine.test.mjs
// Builds 30 fake teams (direct trade values), runs the engine on a sample of the 870 team pairs in both modes and
// checks every generated trade with an independent verifier: roster size/waivers, salary matching,
// aprons, pick ownership, the Stepien rule and the star gap.
import { RULES, PICK_YEARS, makeState, buildContext, generateTrade, starsOf, badPickForVet, badPickNoUpgrade } from "../js/engine.js";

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
    players.push({ id: `${i}-${k}`, name: `P${i}_${k}`, age: rint(20, 36), salary, tv: Math.max(2, Math.round(85 - k * 6 + rint(-14, 14))) , noTrade: rng() < 0.03 });
  }
  const w = rint(5, 25);
  return { abbr: `T${i}`, w, l: 28 - w, players };
}

// Real-looking pick ownership: each team keeps most of its own picks, trades a few away, and holds some from others.
function assignPicks(teams) {
  for (const t of teams) { t.picks = []; t.firstCount = {}; }
  for (const t of teams) {
    for (const year of PICK_YEARS) for (const round of [1, 2]) {
      const r = rng();
      const gone = round === 1 ? r < 0.2 : r < 0.35;
      const owner = gone ? teams[(teams.indexOf(t) + rint(1, 29)) % 30] : t;
      owner.picks.push({ year, round, from: t.abbr });
    }
  }
  for (const t of teams) for (const y of PICK_YEARS) t.firstCount[y] = t.picks.filter((k) => k.year === y && k.round === 1).length;
}

const teams = Array.from({ length: 30 }, (_, i) => fakeTeam(i));
assignPicks(teams);
const league = { teams, starCuts: { 5: 85, 4: 68, 3: 53, 2: 32 } };
const ctx = buildContext(league);
const states = teams.map((t) => makeState(t, ctx));
const payrolls = states.map((s) => Math.round(s.payroll / 1e6));
console.log("Payroll range (M$):", Math.min(...payrolls), "-", Math.max(...payrolls));

function verify(st, giveP, giveK, getP, getK, waives) {
  const out = giveP.reduce((s, p) => s + p.salary, 0);
  const inn = getP.reduce((s, p) => s + p.salary, 0);
  const after = st.payroll - out + inn;
  const rosterNow = st.roster.length;
  for (const p of giveP) if (!st.roster.includes(p) || p.noTrade) return "player not tradable/owned";
  for (const k of giveK) if (k.holder !== st.team.abbr || !st.team.picks.some((o) => o.year === k.year && o.round === k.round && o.from === k.team)) return "pick not owned";
  if (giveK.length > 3 || getK.length > 3) return "too many picks";
  const size = rosterNow - giveP.length + getP.length;
  const need = Math.max(0, size - Math.max(15, rosterNow));
  if (need !== waives.length) return "waive count";
  if (waives.length > 2) return "too many waives";
  for (const w of waives) if (giveP.includes(w) || w.salary > 4_500_000 || w.tv > 24 || !st.roster.includes(w)) return "bad waive";
  if (size - waives.length < Math.min(13, rosterNow)) return "roster min";
  if (after > RULES.cap + RULES.cushion) {
    let max;
    if (out <= 9_100_000) max = 2 * out + 250_000;
    else if (out <= 35_200_000) max = out + 9_100_000;
    else max = 1.25 * out + 250_000;
    if (inn > max) return "matching";
  }
  if (after > RULES.apron1 && inn > out) return "apron1";
  if (after > RULES.apron2 && giveP.length > 1) return "apron2 aggregation";
  // Stepien: no two consecutive drafts without a 1st (only flagged when the trade makes it worse)
  const cnt = (y, d) => st.team.firstCount[y] - (d ? giveK.filter((k) => k.round === 1 && k.year === y).length : 0) + (d ? getK.filter((k) => k.round === 1 && k.year === y).length : 0);
  for (let i = 0; i < PICK_YEARS.length - 1; i++) {
    const [y1, y2] = [PICK_YEARS[i], PICK_YEARS[i + 1]];
    const badAfter = cnt(y1, true) < 1 && cnt(y2, true) < 1, badBefore = cnt(y1, false) < 1 && cnt(y2, false) < 1;
    if (badAfter && !badBefore) return "stepien";
  }
  if (!giveP.length && !giveK.length) return "empty side";
  return null;
}

const mk = () => ({ ok: 0, none: 0, bad: 0, ratioSum: 0, starBad: 0, picks: 0, shapes: new Set() });
const stats = { balanced: mk(), crazy: mk() };
const t0 = Date.now();
for (let a = 0; a < 30; a++) {
  for (let b = 0; b < 30; b++) {
    if (a === b) continue;
    for (const mode of ["balanced", "crazy"]) {
      // sample to keep the run short: 1/3 of pairs in balanced mode, 1/9 in crazy mode
      if ((a * 30 + b) % (mode === "balanced" ? 3 : 9) !== 0) continue;
      const r = generateTrade(states[a], states[b], mode, rng);
      const s = stats[mode];
      if (!r) { s.none++; continue; }
      const e1 = verify(states[a], r.aSends, r.aPicks, r.bSends, r.bPicks, r.aWaives);
      const e2 = verify(states[b], r.bSends, r.bPicks, r.aSends, r.aPicks, r.bWaives);
      if (e1 || e2) { s.bad++; console.log("INVALID", mode, a, b, e1, e2); continue; }
      if (badPickForVet(r.aPicks, r.bSends) || badPickForVet(r.bPicks, r.aSends)) { s.bad++; console.log("1st for old player", mode, a, b); continue; }
      if (badPickNoUpgrade(r.aPicks, r.aSends, r.bSends) || badPickNoUpgrade(r.bPicks, r.bSends, r.aSends)) { s.bad++; console.log("1st without an upgrade", mode, a, b); continue; }
      s.ok++;
      if ([...r.aSends, ...r.bSends].some((p) => starsOf(p.tv) >= 3)) s.head = (s.head || 0) + 1;
      s.ratioSum += r.ratio;
      if (r.aPicks.length + r.bPicks.length) s.picks++;
      s.shapes.add(`${r.aSends.length}v${r.bSends.length}`);
      if (mode === "balanced") {
        const best = (pl, pk) => Math.max(0, ...pl.map((p) => p.tv), ...pk.map((p) => p.tv));
        if (Math.abs(starsOf(best(r.aSends, r.aPicks)) - starsOf(best(r.bSends, r.bPicks))) > 1) s.starBad++;
      }
    }
  }
}
console.log("Time:", Date.now() - t0, "ms");
for (const m of ["balanced", "crazy"]) {
  const s = stats[m];
  console.log(m, { generated: s.ok, notFound: s.none, ruleViolations: s.bad, avgBalance: (s.ratioSum / Math.max(1, s.ok)).toFixed(2), withPicks: s.picks, withHeadliner: s.head, starGapViolations: s.starBad, shapes: [...s.shapes].sort().join(" ") });
}
const bal = stats.balanced;
if (stats.balanced.bad || stats.crazy.bad || bal.starBad || bal.ok < 250 || bal.picks < 30 || bal.shapes.size < 6) { console.error("TEST FAILED"); process.exit(1); }
console.log("TEST PASSED");
