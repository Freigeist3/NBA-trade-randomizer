// Numbers shared by the on-page result summary and the PNG share card.
import { RULES } from "./engine.js?v=18";

export const PAY_MIN = 150e6, PAY_MAX = 235e6;
const PAY_LOW = 80e6, LOW_PART = 0.2; // payrolls under PAY_MIN are squeezed into the first fifth, so they still show
export const payPct = (v) => Math.max(0, Math.min(1, v < PAY_MIN
  ? (LOW_PART * (v - PAY_LOW)) / (PAY_MIN - PAY_LOW)
  : LOW_PART + ((1 - LOW_PART) * (v - PAY_MIN)) / (PAY_MAX - PAY_MIN)));
export const PAY_MARKS = [
  { key: "Cap", v: RULES.cap },
  { key: "Tax", v: RULES.tax },
  { key: "A1", v: RULES.apron1 },
  { key: "A2", v: RULES.apron2 },
];

export function summarize(t) {
  const na = t.aSends.length, nb = t.bSends.length, pk = t.aPicks.length + t.bPicks.length;
  const shape = na && nb ? `${na}-for-${nb}` : "Picks for player";
  return {
    chips: [shape, ...(pk ? [`${pk} pick${pk > 1 ? "s" : ""}`] : [])],
  };
}
