// Takas motoru: cap/apron kurallarını denetler ve dengeli ya da crazy takas üretir.
// Üretilen her takas, her iki takım için de kurallara uyar. Crazy mod sadece
// DEĞER dengesini gevşetir, cap kurallarını değil.
//
// Basitleştirmeler: pick takası yok, nakit yok, trade exception yok.
// Payroll = kadrodaki oyuncu maaşları toplamı (dead money / cap hold dahil değil).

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
  minSalary: 1_200_000, // altı: two-way / 10 günlük, cap ve takasa dahil edilmez
};

export const starsOf = (tv) => (tv >= 75 ? 5 : tv >= 55 ? 4 : tv >= 38 ? 3 : tv >= 22 ? 2 : 1);

const asset = (tv) => Math.pow(Math.max(tv, 0) / 100, 2.2) * 100;
const W = [1, 0.5, 0.25, 0.15];

export function makeState(team) {
  // Maaşı tahmini olan (ESPN/BBR'de sözleşmesi bulunamayan: çoğunlukla two-way/rookie) oyuncular kadro ve takas dışı.
  const roster = team.players.filter((p) => p.salary >= RULES.minSalary && !p.salaryEst);
  const payroll = roster.reduce((s, p) => s + p.salary, 0);
  const pool = roster.filter((p) => !p.noTrade);
  return { team, roster, payroll, pool };
}

function pack(ps) {
  const sorted = [...ps].sort((a, b) => b.tv - a.tv);
  let value = 0;
  sorted.forEach((p, i) => (value += (W[i] ?? 0.1) * asset(p.tv)));
  return {
    players: sorted,
    n: ps.length,
    sal: ps.reduce((s, p) => s + p.salary, 0),
    maxSal: Math.max(...ps.map((p) => p.salary)),
    best: sorted[0].tv,
    bestStars: starsOf(sorted[0].tv),
    value,
  };
}

function buildPackages(pool, maxK) {
  const out = [];
  const rec = (start, picked) => {
    if (picked.length) out.push(pack(picked));
    if (picked.length === maxK) return;
    for (let i = start; i < pool.length; i++) {
      picked.push(pool[i]);
      rec(i + 1, picked);
      picked.pop();
    }
  };
  rec(0, []);
  return out;
}

// Bir takımın (st) verdiği paket `out`, aldığı paket `inn` için kurallara uyuyor mu?
export function sideOk(st, out, inn) {
  const R = RULES;
  const after = st.payroll - out.sal + inn.sal;
  const size = st.roster.length - out.n + inn.n;
  if (size > Math.max(R.rosterMax, st.roster.length)) return false;
  if (size < R.rosterMin) return false;
  if (after > R.cap + R.cushion) {
    const maxIn =
      out.sal <= R.tier1Out
        ? 2 * out.sal + R.tier1Add
        : out.sal <= R.tier2Out
        ? out.sal + R.tier2Add
        : 1.25 * out.sal + R.tier1Add;
    if (inn.sal > maxIn) return false;
  }
  if (after > R.apron1 && inn.sal > out.sal) return false;
  if (after > R.apron2 && out.n > 1) return false; // 2. apron üstü: maaş birleştirme yok
  return true;
}

const pick = (arr, weightFn, rng) => {
  let total = 0;
  const ws = arr.map((c) => (total += weightFn(c)));
  const r = rng() * total;
  return arr[ws.findIndex((w) => w >= r)] ?? arr[arr.length - 1];
};

export function generateTrade(stA, stB, mode = "balanced", rng = Math.random) {
  const pa = buildPackages(stA.pool, 3);
  const pb = buildPackages(stB.pool, 3);
  const keepAll = mode === "crazy";
  const cands = [];
  for (let i = 0; i < pa.length; i++) {
    const A = pa[i];
    for (let j = 0; j < pb.length; j++) {
      const B = pb[j];
      const lo = Math.min(A.value, B.value), hi = Math.max(A.value, B.value);
      const ratio = hi > 0 ? lo / hi : 1;
      if (!keepAll && ratio < 0.5) continue;
      if (!sideOk(stA, A, B) || !sideOk(stB, B, A)) continue;
      cands.push({ A, B, ratio, meaningful: Math.max(A.best, B.best) >= (keepAll ? 40 : 45) });
    }
  }
  if (!cands.length) return null;

  let chosen;
  if (mode === "balanced") {
    const starOK = (c) => Math.abs(c.A.bestStars - c.B.bestStars) <= 1;
    let pool = cands.filter((c) => c.meaningful && starOK(c));
    if (!pool.length) pool = cands.filter(starOK);
    if (!pool.length) return null;
    for (const th of [0.88, 0.78, 0.65, 0.5]) {
      const list = pool.filter((c) => c.ratio >= th);
      if (list.length >= 6 || (th === 0.5 && list.length)) {
        chosen = pick(list, (c) => Math.pow(c.A.value + c.B.value + 1, 0.7) * c.ratio * c.ratio, rng);
        break;
      }
    }
  } else {
    let pool = cands.filter((c) => c.meaningful);
    if (!pool.length) pool = cands;
    const wild = pool.filter((c) => c.ratio < 0.55);
    if (wild.length && rng() < 0.5) pool = wild;
    chosen = pool[Math.floor(rng() * pool.length)];
  }
  if (!chosen) return null;

  const { A, B, ratio } = chosen;
  return {
    mode,
    ratio,
    aSends: A.players,
    bSends: B.players,
    payroll: {
      a: { before: stA.payroll, after: stA.payroll - A.sal + B.sal },
      b: { before: stB.payroll, after: stB.payroll - B.sal + A.sal },
    },
  };
}
