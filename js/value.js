// Player value model (v2). Used by the data script (Node) and by the audit report.
//
// Pipeline for one player:
//   1. Performance: ESPN per-game stats -> a "Game Score" style number (efficiency aware), blended over
//      this season, last season (decayed) and a small salary/rookie-scale prior, weighted by minutes played.
//   2. ovr (0-100): performance mapped to a quality scale (a 24 Game Score is a superstar, a 12 is a rotation player).
//   3. Trade value tv (0-100): ovr x age curve (young up, old down) + contract surplus
//      (what the player is worth on the market minus what he is paid, over the years he is under contract).
// Salary is NOT a quality signal here, only a weak prior for players with almost no minutes.

export const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

// Piecewise-linear lookup over [[x, y], ...] sorted by x.
export function interp(x, pts) {
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    if (x <= pts[i][0]) {
      const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
    }
  }
  return pts[pts.length - 1][1];
}

export const PERF_TO_OVR = [[0, 2], [3, 6], [6, 19], [9, 33], [12, 47], [15, 60], [18, 73], [21, 85], [24, 93], [28, 100]];
const SALARY_PRIOR = [[0.7, 3], [2, 5], [6, 8], [12, 10.5], [20, 13], [30, 16], [40, 19], [50, 21], [62, 23]]; // $M -> performance
const ROOKIE_PRIOR = [[1.5, 5], [3, 7], [6, 9.5], [10, 12], [14.5, 14.5]];                                  // rookie-scale $M -> performance
const MARKET = [[20, 2.5], [30, 4], [40, 7], [50, 12], [60, 19], [70, 29], [80, 40], [90, 52], [100, 62]];  // ovr -> fair salary in $M
const AGE_MULT = { 19: 1.12, 20: 1.1, 21: 1.08, 22: 1.06, 23: 1.04, 24: 1.02, 25: 1, 26: 1, 27: 1, 28: 1, 29: 0.99, 30: 0.975, 31: 0.955, 32: 0.93, 33: 0.9, 34: 0.86, 35: 0.82, 36: 0.78 };
export const ageMult = (age) => (age == null ? 1 : age <= 19 ? 1.12 : age >= 37 ? 0.74 : AGE_MULT[age]);

const PRIOR_MINUTES = 200;
const SALARY_OVR = [[2, 30], [10, 42], [20, 50], [30, 58], [40, 66], [50, 72], [62, 76]]; // $M -> level
const UNRATED_MAX = 65.9; // without a hand-set rating a player tops out at 2 stars

// Game Score (Hollinger) with rebounds folded into one number and slightly more credit for defensive events.
export function gameScore(m) {
  const g = (k) => +m?.[k] || 0;
  return (
    g("avgPoints") + 0.4 * g("avgFieldGoalsMade") - 0.7 * g("avgFieldGoalsAttempted") -
    0.4 * (g("avgFreeThrowsAttempted") - g("avgFreeThrowsMade")) + 0.4 * g("avgRebounds") +
    1.2 * g("avgSteals") + 0.9 * g("avgAssists") + 0.9 * g("avgBlocks") - 0.4 * g("avgFouls") - g("avgTurnovers")
  );
}

export function trueShooting(m) {
  const g = (k) => +m?.[k] || 0;
  const d = 2 * (g("avgFieldGoalsAttempted") + 0.44 * g("avgFreeThrowsAttempted"));
  return d > 0 ? g("avgPoints") / d : null;
}

// One season -> { perf, min, gp, mpg } or null. Low-minute players get a per-36 boost only gradually.
export function seasonPerf(m) {
  if (!m) return null;
  const gp = +m.gamesPlayed || 0, mpg = +m.avgMinutes || 0;
  if (gp <= 0 || mpg <= 0) return null;
  const gs = gameScore(m);
  const w36 = clamp((mpg - 14) / 16, 0, 1) * 0.25;
  return { perf: (1 - w36) * gs + w36 * ((gs / mpg) * 36), min: gp * mpg, gp, mpg, gs };
}

export function priorPerf(p) {
  const sal = (p.salary || 0) / 1e6;
  let v = interp(sal, SALARY_PRIOR);
  if ((p.exp ?? 9) <= 3 && sal <= 16) v = Math.max(v, interp(sal, ROOKIE_PRIOR));
  return v;
}

const prevDecay = (age) => (age != null && age <= 23 ? 0.5 : age != null && age >= 33 ? 0.6 : 0.7);

// Contract years from Basketball-Reference rows [[amount, cssClass], ...] (index 0 = current season).
export function contractYears(p) {
  const arr = [];
  if (p.contract?.length) {
    for (const [amt, cls] of p.contract) {
      if (!amt) break;
      arr.push({ amt, opt: (cls || "").includes("salary-tm") ? "T" : (cls || "").includes("salary-pl") ? "P" : "" });
    }
  }
  if (!arr.length) {
    const n = clamp(p.yl ?? 1, 1, 5);
    for (let i = 0; i < n; i++) arr.push({ amt: p.salary || 0, opt: "" });
  }
  return arr;
}

export function evaluate(p) {
  const cur = seasonPerf(p.cur), prev = seasonPerf(p.prev);
  const parts = [{ perf: priorPerf(p), w: PRIOR_MINUTES }];
  if (cur) parts.push({ perf: cur.perf, w: cur.min });
  if (prev) parts.push({ perf: prev.perf, w: prev.min * prevDecay(p.age) });
  const wSum = parts.reduce((s, x) => s + x.w, 0);
  const perf = parts.reduce((s, x) => s + x.perf * x.w, 0) / wSum;
  const boxOvr = interp(perf, PERF_TO_OVR);
  // Level of play. Box scores miss defence and pad cheap bench players, so two more signals are mixed in:
  // a hand-set rating (overrides.json), or else what teams already pay a veteran (only ever raises the number).
  let ovr = boxOvr;
  if (typeof p.rating === "number") ovr = 0.75 * p.rating + 0.25 * boxOvr;
  else {
    const sal = (p.salary || 0) / 1e6;
    if ((p.exp ?? 0) >= 5 || sal > 16) ovr = Math.max(ovr, 0.75 * ovr + 0.25 * interp(sal, SALARY_OVR));
    ovr = Math.min(ovr, UNRATED_MAX);
  }

  const mult = ageMult(p.age);
  let tv = clamp(20 + (ovr - 20) * mult, 1, 100); // age scales the part above a replacement-level floor

  // Contract surplus over up to 4 seasons (value ages each year; options count for less).
  const yrs = contractYears(p).slice(0, 4);
  let sumW = 0, surplus = 0;
  yrs.forEach((y, i) => {
    const w = Math.pow(0.85, i) * (y.opt === "T" ? 0.45 : y.opt === "P" ? 0.6 : 1);
    const vAge = clamp(ovr * ageMult(p.age == null ? null : p.age + i), 1, 100);
    surplus += w * (interp(vAge, MARKET) - y.amt / 1e6);
    sumW += w;
  });
  const adj = clamp(0.06 * surplus, -12, 14);
  tv = Math.round(clamp(tv + adj, 1, 100) * 10) / 10;

  return {
    tv, ovr: Math.round(ovr * 10) / 10, perf: Math.round(perf * 100) / 100, ageMult: mult, contractAdj: Math.round(adj * 10) / 10,
    years: yrs.length, gsCur: cur?.gs ?? null, gsPrev: prev?.gs ?? null, minCur: cur?.min ?? 0, minPrev: prev?.min ?? 0,
  };
}

export const computeTradeValue = (p) => evaluate(p).tv;

// Stars show how good a player is now (not what he would fetch in a trade: age and contract are in tv).
export const STAR_LEVELS = [87, 77, 63, 46]; // minimum level for 5, 4, 3, 2 stars
export const starOfLevel = (ovr) => (ovr >= STAR_LEVELS[0] ? 5 : ovr >= STAR_LEVELS[1] ? 4 : ovr >= STAR_LEVELS[2] ? 3 : ovr >= STAR_LEVELS[3] ? 2 : 1);
// The trade engine compares values on the same 1-5 idea; its cut-offs stay league relative (top 12, next 28, ...).
export const STAR_CUTS = [12, 40, 100, 220];
export function assignStars(players) {
  const sorted = [...players].sort((a, b) => b.tv - a.tv);
  sorted.forEach((p) => { p.star = starOfLevel(p.ovr); });
  const at = (n) => sorted[Math.min(n, sorted.length) - 1]?.tv ?? 0;
  return { 5: at(STAR_CUTS[0]), 4: at(STAR_CUTS[1]), 3: at(STAR_CUTS[2]), 2: at(STAR_CUTS[3]) }; // minimum tv for each engine tier
}
