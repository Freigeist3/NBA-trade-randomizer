// Oyuncu değeri (0-100) hesabı. Hem veri betiği (Node) hem de testler kullanır.
// İstatistik varsa: %65 üretim + %35 maaş. Yoksa sadece maaştan tahmin.

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

export function computeValue(p) {
  const salary = p.salary || 0;
  const salV = Math.min(1, Math.pow(salary / 55_000_000, 0.8)) * 100;
  const s = p.stats;
  let value;
  if (s && s.gp >= 5 && s.mpg >= 10) {
    const prod = s.pts + 1.1 * s.reb + 1.5 * s.ast + 2 * (s.stl + s.blk);
    const statV = clamp((prod - 8) / 42, 0, 1) * 100;
    value = 0.65 * statV + 0.35 * salV;
  } else {
    value = 0.9 * salV;
  }
  return value;
}

// Yaşa göre takas değeri: genç potansiyel biraz artı, 31+ yaş eksi.
export function computeTradeValue(p) {
  const v = computeValue(p);
  const age = p.age || 27;
  let mult = 1;
  if (age <= 24) mult = 1 + 0.015 * (25 - age);
  else if (age >= 31) mult = Math.max(0.75, 1 - 0.025 * (age - 30));
  return Math.round(clamp(v * mult, 0, 100) * 10) / 10;
}
