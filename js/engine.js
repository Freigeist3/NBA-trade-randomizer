// Trade engine: checks cap/apron rules and builds balanced trades between two teams.
// Every generated trade is legal for BOTH teams (salary matching, aprons, roster size, Stepien rule).
//
// What a trade can contain (v2):
//   - 0-3 players per side (1-for-1, 2-for-1, 1-for-3, ... or picks only for a player)
//   - 0-3 future draft picks per side (own 1st/2nd round picks for the next four drafts)
// Roster spots: a team that ends up with more than 15 players must waive its cheapest, least valuable
// players (their salary stays on the books, so payroll does not change).
//
// Simplifications: each team owns exactly its own picks (no swaps/protections), no cash,
// no trade exceptions. Payroll = sum of roster salaries (no dead money or cap holds).

export const RULES = {
  cap: 165_000_000,
  tax: 200_400_000,
  apron1: 209_000_000,
  apron2: 221_700_000,
  cushion: 100_000,
  tier1Out: 9_100_000,
  tier2Out: 35_200_000,
  tier1Add: 250_000,
  tier2Add: 9_100_000,
  rosterMax: 15,
  rosterMin: 13,
  minSalary: 1_200_000,        // below this: two-way / 10-day, not part of cap or trades
  waiveMaxSalary: 4_500_000,   // a player can be waived to open a roster spot only if cheap and unimportant
  waiveMaxTv: 24,
  maxWaive: 2,
};

export const PICK_YEARS = [2027, 2028, 2029, 2030];

// ---- stars (league relative; the data script sends the cut-offs) ----
let CUTS = [32, 52.9, 68.6, 85.8]; // minimum trade value for 2, 3, 4, 5 stars
export const starsOf = (tv) => (tv >= CUTS[3] ? 5 : tv >= CUTS[2] ? 4 : tv >= CUTS[1] ? 3 : tv >= CUTS[0] ? 2 : 1);

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const _ac = new Map();
const asset = (tv) => {
  let v = _ac.get(tv);
  if (v === undefined) { v = Math.pow(Math.max(tv, 0) / 100, 2.4) * 100; _ac.set(tv, v); }
  return v;
};
const W = [1, 0.5, 0.25, 0.15, 0.1];

// Trade-market value: the league pays less for old players than their current level suggests, a bit more for youth.
const ageMarket = (age = 27) =>
  age <= 22 ? 1.08 : age <= 24 ? 1.04 : age <= 30 ? 1 : age === 31 ? 0.96 : age === 32 ? 0.93 : age === 33 ? 0.87 : age === 34 ? 0.82 : age === 35 ? 0.75 : age === 36 ? 0.7 : 0.62;
// Teenage / 22-year-old stars are close to untouchable: they cost much more than their current level.
const PROSPECT_AGE = 22, PROSPECT_MULT = 1.3;
// A player still on a tiny contract at 25-33 is a role player in the league's eyes, however good his box score looks.
const BARGAIN_SALARY = 5_000_000, BARGAIN_MULT = 0.8;
const isBargain = (p) => p.salary < BARGAIN_SALARY && p.age >= 25 && p.age <= 33 && starsOf(p.tv) >= 3;
export const marketTv = (item) => {
  if (item.kind === "pick" || item.age == null) return item.tv;
  if (isBargain(item)) return item.tv * BARGAIN_MULT;
  return item.tv * (item.age <= PROSPECT_AGE && starsOf(item.tv) >= 3 ? PROSPECT_MULT : ageMarket(item.age));
};

// Nobody gives up a 1st-round pick when the main thing coming back is an ageing, non-star player.
const VET_AGE = 34, VET_STAR_TV = 60;
export function badPickForVet(givenPicks, receivedPlayers) {
  if (!givenPicks.some((k) => k.round === 1) || !receivedPlayers.length) return false;
  const main = receivedPlayers.reduce((a, b) => (b.tv > a.tv ? b : a));
  return (main.age ?? 27) >= VET_AGE && main.tv < VET_STAR_TV;
}

// A 1st-round pick is what a team adds to get an upgrade: the best player coming back has to be clearly better
// than the best player going out, or be a real star.
const UPGRADE_STAR_TV = 65, UPGRADE_MARGIN = 8;
export function badPickNoUpgrade(givenPicks, givenPlayers, receivedPlayers) {
  if (!givenPicks.some((k) => k.round === 1) || !receivedPlayers.length) return false;
  const best = (list) => Math.max(0, ...list.map(marketTv));
  const got = best(receivedPlayers);
  return got < UPGRADE_STAR_TV && got < best(givenPlayers) + UPGRADE_MARGIN;
}

// ---- league context: team strength, stage (contender / rebuilder), projected draft slots ----
export function buildContext(league) {
  if (league.starCuts) CUTS = [league.starCuts[2], league.starCuts[3], league.starCuts[4], league.starCuts[5]]; // keys: star level -> minimum tv
  const raw = league.teams.map((t) => {
    const tvs = t.players.filter((p) => !p.salaryEst && p.salary >= RULES.minSalary).map((p) => p.tv).sort((a, b) => b - a).slice(0, 9);
    const wts = [1, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3, 0.2];
    const talent = tvs.reduce((s, v, i) => s + v * wts[i], 0);
    const g = (t.w ?? 0) + (t.l ?? 0);
    return { abbr: t.abbr, talent, pct: g > 0 ? t.w / g : null, g };
  });
  const z = (key, rows) => {
    const xs = rows.map((r) => r[key]);
    const m = xs.reduce((a, b) => a + b, 0) / xs.length;
    const sd = Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length) || 1;
    return (r) => (r[key] - m) / sd;
  };
  const zT = z("talent", raw);
  const withRec = raw.filter((r) => r.pct != null);
  const zR = withRec.length >= 20 ? z("pct", withRec) : null;
  raw.forEach((r) => {
    const wr = zR && r.pct != null ? clamp((r.g - 10) / 40, 0, 1) * 0.6 : 0;
    r.strength = (1 - wr) * zT(r) + wr * (zR ? zR(r) : 0);
  });
  const order = [...raw].sort((a, b) => a.strength - b.strength); // worst first
  const info = {};
  order.forEach((r, i) => {
    const rankW = i + 1; // 1 = weakest team
    info[r.abbr] = { rankW, stage: rankW <= 10 ? "R" : rankW >= 21 ? "C" : "M", slot: 3.6 + ((rankW - 1) * 26) / 29 };
  });
  return { info };
}

// Estimated trade value of a draft pick (same 0-100 scale as players). Future years regress toward mid-round.
export function pickTv(round, year, slot) {
  const ahead = Math.max(0, year - PICK_YEARS[0]);
  const s = 15.5 + (slot - 15.5) * Math.pow(0.78, ahead);
  if (round === 1) return Math.round((24 + 44 * Math.exp(-(s - 1) / 10)) * 10) / 10;
  return Math.round((10 + (6 * (30 - clamp(s, 1, 30))) / 29) * 10) / 10;
}

export function makeState(team, ctx) {
  // Players whose salary is only an estimate (no contract found: mostly two-way / rookies) are left out.
  const roster = team.players.filter((p) => p.salary >= RULES.minSalary && !p.salaryEst);
  const payroll = roster.reduce((s, p) => s + p.salary, 0);
  const pool = roster.filter((p) => !p.noTrade);
  const waivable = roster.filter((p) => p.salary <= RULES.waiveMaxSalary && p.tv <= RULES.waiveMaxTv).sort((a, b) => a.tv - b.tv || a.salary - b.salary);
  // Real pick ownership comes from the data (team.picks); without it each team is assumed to own its own picks.
  const owned = team.picks ?? PICK_YEARS.flatMap((year) => [1, 2].map((round) => ({ year, round, from: team.abbr })));
  const picks = owned
    .filter((k) => PICK_YEARS.includes(k.year) && ctx?.info?.[k.from])
    .map((k) => ({ kind: "pick", id: `${k.from}-${k.year}-${k.round}`, team: k.from, holder: team.abbr, year: k.year, round: k.round, tv: pickTv(k.round, k.year, ctx.info[k.from].slot), salary: 0 }));
  const inf = ctx?.info?.[team.abbr];
  const firstCount = {};
  for (const y of PICK_YEARS) firstCount[y] = team.firstCount?.[y] ?? picks.filter((k) => k.year === y && k.round === 1).length;
  return { team, roster, payroll, pool, picks, firstCount, waivable, stage: inf?.stage ?? "M" };
}

// ---- packages ----
function valueOf(items) {
  const tvs = items.map(marketTv).sort((a, b) => b - a);
  let v = 0;
  tvs.forEach((tv, i) => (v += (W[i] ?? 0.1) * asset(tv)));
  return v;
}

// How a team sees an asset: contenders like veterans, rebuilders like youth and picks.
function mult(item, stage) {
  if (stage === "M") return 1;
  if (item.kind === "pick") return stage === "C" ? 0.9 : 1.12;
  const age = item.age ?? 27;
  if (stage === "C") return age >= 29 ? 1.08 : age <= 23 ? 0.95 : 1;
  return age >= 29 ? 0.88 : age <= 23 ? 1.07 : 1;
}
const perceived = (items, stage) => valueOf(items.map((i) => ({ tv: marketTv(i) * mult(i, stage) })));

function pack(players, picks = []) {
  const items = [...players, ...picks].sort((a, b) => b.tv - a.tv);
  return {
    players: [...players].sort((a, b) => b.tv - a.tv),
    picks,
    items,
    as: items.map((i) => asset(marketTv(i))).sort((a, b) => b - a),
    n: players.length,
    sal: players.reduce((s, p) => s + p.salary, 0),
    best: items.length ? items[0].tv : 0,
    value: valueOf(items),
  };
}

// weighted value of two descending asset lists merged, without allocating
function mergedValue(x, y) {
  let i = 0, j = 0, v = 0, k = 0;
  while (i < x.length || j < y.length) {
    const a = j >= y.length || (i < x.length && x[i] >= y[j]) ? x[i++] : y[j++];
    v += (W[k] ?? 0.1) * a; k++;
  }
  return v;
}

function playerPackages(pool, maxK) {
  const out = [pack([])];
  const rec = (start, picked) => {
    if (picked.length) out.push(pack([...picked]));
    if (picked.length === maxK) return;
    for (let i = start; i < pool.length; i++) { picked.push(pool[i]); rec(i + 1, picked); picked.pop(); }
  };
  rec(0, []);
  return out;
}

// Pick bundles a team may add: up to 2 firsts + 2 seconds, at most 3 picks, Stepien-legal.
function pickBundles(st) {
  const out = [];
  const ps = st.picks;
  const rec = (start, picked) => {
    if (picked.length) {
      const firsts = picked.filter((p) => p.round === 1).length;
      if (firsts <= 2 && picked.length - firsts <= 2 && stepienOk(st, picked, [])) out.push(picked.slice());
    }
    if (picked.length === 3) return;
    for (let i = start; i < ps.length; i++) { picked.push(ps[i]); rec(i + 1, picked); picked.pop(); }
  };
  rec(0, []);
  const withV = out.map((bd) => ({ bd, v: valueOf(bd), as: bd.map((i) => asset(i.tv)).sort((a, b) => b - a) })).sort((a, b) => a.v - b.v);
  return withV;
}

// Stepien rule: a team may not be left without a 1st-round pick in two consecutive drafts.
export function stepienOk(st, outPicks, inPicks) {
  const delta = (list, y) => list.filter((p) => p.round === 1 && p.year === y).length;
  const has = (y) => (st.firstCount[y] ?? 0) - delta(outPicks, y) + delta(inPicks, y) >= 1;
  for (let i = 0; i < PICK_YEARS.length - 1; i++) if (!has(PICK_YEARS[i]) && !has(PICK_YEARS[i + 1])) return false;
  return true;
}

// Does team `st` pass the rules when it gives `out` and gets `inn`? Returns { ok, waive }.
export function sideCheck(st, out, inn) {
  const R = RULES;
  const after = st.payroll - out.sal + inn.sal;
  const size = st.roster.length - out.n + inn.n;
  const waive = [];
  const maxSize = Math.max(R.rosterMax, st.roster.length);
  if (size > maxSize) {
    const need = size - maxSize;
    if (need > R.maxWaive) return { ok: false };
    for (const w of st.waivable) {
      if (!out.players.includes(w)) waive.push(w);
      if (waive.length === need) break;
    }
    if (waive.length < need) return { ok: false };
  }
  if (size < Math.min(R.rosterMin, st.roster.length)) return { ok: false };
  if (after > R.cap + R.cushion) {
    const maxIn =
      out.sal <= R.tier1Out ? 2 * out.sal + R.tier1Add : out.sal <= R.tier2Out ? out.sal + R.tier2Add : 1.25 * out.sal + R.tier1Add;
    if (inn.sal > maxIn) return { ok: false };
  }
  if (after > R.apron1 && inn.sal > out.sal) return { ok: false };
  if (after > R.apron2 && out.n > 1) return { ok: false }; // above the 2nd apron: no salary aggregation
  return { ok: true, waive };
}
export const sideOk = (st, out, inn) => sideCheck(st, out, inn).ok;

const pickWeighted = (arr, weightFn, rng) => {
  let total = 0;
  const ws = arr.map((c) => (total += weightFn(c)));
  const r = rng() * total;
  return arr[ws.findIndex((w) => w >= r)] ?? arr[arr.length - 1];
};

const structW = (nA, nB, hasPicks) => (1 / (1 + 0.3 * (nA + nB - 2))) * (hasPicks ? 0.8 : 1);

export function generateTrade(stA, stB, mode = "balanced", rng = Math.random) {
  const crazy = mode === "crazy";
  const pa = playerPackages(stA.pool, 3);
  const pb = playerPackages(stB.pool, 3).sort((x, y) => x.value - y.value);
  const minR = crazy ? 0.15 : 0.3;
  const bundlesA = pickBundles(stA), bundlesB = pickBundles(stB);
  const cands = [];

  const consider = (A, B, ratio) => {
    if (badPickForVet(A.picks, B.players) || badPickForVet(B.picks, A.players)) return;
    if (badPickNoUpgrade(A.picks, A.players, B.players) || badPickNoUpgrade(B.picks, B.players, A.players)) return;
    const ca = sideCheck(stA, A, B), cb = sideCheck(stB, B, A);
    if (!ca.ok || !cb.ok) return;
    const gainA = perceived(B.items, stA.stage) / Math.max(perceived(A.items, stA.stage), 1e-6);
    const gainB = perceived(A.items, stB.stage) / Math.max(perceived(B.items, stB.stage), 1e-6);
    cands.push({ A, B, ratio, winwin: Math.min(gainA, gainB), waiveA: ca.waive, waiveB: cb.waive });
  };

  const lowerBound = (v) => { let l = 0, h = pb.length; while (l < h) { const m = (l + h) >> 1; if (pb[m].value < v) l = m + 1; else h = m; } return l; };
  for (const A0 of pa) {
    const from = lowerBound(A0.value * minR - 1e-9);
    for (let bi = from; bi < pb.length; bi++) {
      const B0 = pb[bi];
      if (B0.value > A0.value / minR + 1e-9) break;
      if (!A0.n && !B0.n) continue;
      // cheap rule screen on players only, picks do not change salaries or roster counts
      const hi = Math.max(A0.value, B0.value), lo = Math.min(A0.value, B0.value);
      const r0 = hi > 0 ? lo / hi : 1;
      if (!sideCheck(stA, A0, B0).ok || !sideCheck(stB, B0, A0).ok) continue;
      if (r0 >= (crazy ? 0.2 : 0.55)) consider(A0, B0, r0);
      // let the weaker side add picks to close the gap
      if (r0 < 0.93 && hi > 0) {
        const aLow = A0.value < B0.value;
        const bundles = aLow ? bundlesA : bundlesB;
        const base = aLow ? A0 : B0;
        let best = null, bestScore = Infinity;
        const need = hi - base.value;
        // bundles are sorted by value: only try the few closest to what is missing
        let lo2 = 0, hi2 = bundles.length;
        while (lo2 < hi2) { const m = (lo2 + hi2) >> 1; if (bundles[m].v < need) lo2 = m + 1; else hi2 = m; }
        for (let j = Math.max(0, lo2 - 4); j < Math.min(bundles.length, lo2 + 4); j++) {
          const { bd, as } = bundles[j];
          const v = mergedValue(base.as, as);
          if (v > hi * 1.08) continue;
          const score = Math.abs(hi - v) + 0.03 * hi * bd.length;
          if (score < bestScore) { bestScore = score; best = { bd, v }; }
        }
        if (best) {
          const r = Math.min(best.v, hi) / Math.max(best.v, hi);
          if (r >= (crazy ? 0.2 : 0.7)) {
            const filled = pack(base.players, best.bd);
            aLow ? consider(filled, B0, r) : consider(A0, filled, r);
          }
        }
      }
    }
  }
  if (!cands.length) return null;

  const starGap = (c) => Math.abs(starsOf(c.A.best) - starsOf(c.B.best));
  const meaningful = (c) => Math.max(c.A.best, c.B.best) >= (crazy ? 40 : 45) && Math.min(c.A.best, c.B.best) >= (crazy ? 0 : 24);

  // A post people want to argue about has at least one recognisable name (3 stars or more).
  // The stars on screen must not look lopsided: the best player on each side is at most one star apart.
  const top = (s) => Math.max(0, ...s.players.map((p) => p.star ?? starsOf(p.tv)));
  const looksFair = (c) => !c.A.n || !c.B.n || Math.abs(top(c.A) - top(c.B)) <= 1;
  const headliner = (c) => [...c.A.players, ...c.B.players].some((p) => (p.star ?? starsOf(p.tv)) >= 3 && !isBargain(p));

  let pool;
  if (!crazy) {
    pool = cands.filter((c) => meaningful(c) && headliner(c) && looksFair(c) && starGap(c) <= 1 && c.winwin >= 0.78);
    if (!pool.length) pool = cands.filter((c) => meaningful(c) && headliner(c) && looksFair(c) && starGap(c) <= 1 && c.winwin >= 0.7);
    if (!pool.length) pool = cands.filter((c) => meaningful(c) && looksFair(c) && starGap(c) <= 1 && c.winwin >= 0.78);
    if (!pool.length) pool = cands.filter((c) => meaningful(c) && looksFair(c) && starGap(c) <= 1 && c.winwin >= 0.7);
    if (!pool.length) return null;
    for (const th of [0.9, 0.82, 0.74, 0.62, 0.5]) {
      const list = pool.filter((c) => c.ratio >= th);
      if (list.length >= 15 || (th === 0.5 && list.length)) { pool = list; break; }
    }
  } else {
    pool = cands.filter((c) => meaningful(c));
    if (!pool.length) pool = cands;
    const wild = pool.filter((c) => c.ratio < 0.55);
    if (wild.length && rng() < 0.5) pool = wild;
  }

  // 1) pick the trade shape (1-for-1, 2-for-1, ... with or without picks), favouring simpler shapes
  const shapes = new Map();
  for (const c of pool) {
    const key = `${c.A.n}-${c.B.n}-${c.A.picks.length + c.B.picks.length > 0 ? 1 : 0}`;
    if (!shapes.has(key)) shapes.set(key, []);
    shapes.get(key).push(c);
  }
  const keys = [...shapes.keys()];
  const shapeKey = pickWeighted(keys, (k) => { const [a, b, p] = k.split("-").map(Number); return structW(a, b, p); }, rng);
  // 2) inside that shape: prefer balanced, win-win, meaningful trades
  const list = shapes.get(shapeKey);
  const chosen = crazy ? list[Math.floor(rng() * list.length)]
    : pickWeighted(list, (c) => Math.pow(c.A.value + c.B.value + 3, 0.45) * Math.pow(c.ratio, 3) * Math.pow(clamp(c.winwin, 0.5, 1.2), 3), rng);

  const { A, B, ratio } = chosen;
  return {
    mode,
    ratio,
    winwin: chosen.winwin,
    aValue: A.value,
    bValue: B.value,
    aSends: A.players,
    bSends: B.players,
    aPicks: A.picks,
    bPicks: B.picks,
    aWaives: chosen.waiveA,
    bWaives: chosen.waiveB,
    payroll: {
      a: { before: stA.payroll, after: stA.payroll - A.sal + B.sal },
      b: { before: stB.payroll, after: stB.payroll - B.sal + A.sal },
    },
  };
}
