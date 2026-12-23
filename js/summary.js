// Numbers shared by the on-page result summary and the PNG share card.
import { RULES } from "./engine.js?v=14";

export const PAY_MIN = 150e6, PAY_MAX = 235e6;
export const payPct = (v) => Math.max(0, Math.min(1, (v - PAY_MIN) / (PAY_MAX - PAY_MIN)));
export const PAY_MARKS = [
  { key: "Cap", v: RULES.cap },
  { key: "Tax", v: RULES.tax },
  { key: "A1", v: RULES.apron1 },
  { key: "A2", v: RULES.apron2 },
];

export function summarize(t) {
  const na = t.aSends.length, nb = t.bSends.length, pk = t.aPicks.length + t.bPicks.length;
  const shape = na && nb ? `${na}-for-${nb}` : "Picks for player";
  const total = t.aValue + t.bValue || 1;
  const shareA = Math.round((t.aValue / total) * 100);
  return {
    chips: [shape, ...(pk ? [`${pk} pick${pk > 1 ? "s" : ""}`] : [])],
    balance: Math.round(t.ratio * 100),
    shareA,
    shareB: 100 - shareA,
  };
}
