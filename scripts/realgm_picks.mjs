// Parses RealGM "future drafts by year" pages (ESPN has no public future-pick data) into
// who currently holds which picks.  Only picks that are clean to trade are returned:
//   - a team's own pick with no protection/swap/"to X" text
//   - an incoming pick that is simply "ABC" or "ABC (via DEF)" with no conditions
// Everything else (swaps, protections, conditional picks) is ignored so the site never trades an encumbered pick.
// Also returns `firstCount[year]`: guaranteed 1st-round picks the team holds, for the Stepien rule.

export const RG_TO_ESPN = {
  ATL: "ATL", BOS: "BOS", BRK: "BKN", CHA: "CHA", CHI: "CHI", CLE: "CLE", DAL: "DAL", DEN: "DEN", DET: "DET", GOS: "GS",
  HOU: "HOU", IND: "IND", LAC: "LAC", LAL: "LAL", MEM: "MEM", MIA: "MIA", MIL: "MIL", MIN: "MIN", NOP: "NO", NYK: "NY",
  OKC: "OKC", ORL: "ORL", PHL: "PHI", PHX: "PHX", POR: "POR", SAC: "SAC", SAN: "SA", TOR: "TOR", UTH: "UTAH", WAS: "WSH",
};

const text = (h) => h.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const CLEAN_VIA = /^\(via [A-Z]{3}( to [A-Z]{3})*\)$/;

// returns { [teamName]: { 1: {count, picks:[{from, via}], ownClean}, 2: {...} } }
export function parseFutureDraft(html, year) {
  const out = {};
  const parts = html.split(/<h2>/).slice(1);
  for (const part of parts) {
    const head = part.match(/^([^<]*?)\s+\d{4} NBA Draft Picks<\/h2>/);
    if (!head) continue;
    const team = text(head[1]);
    const res = {};
    for (const row of part.split(/<tr>/).slice(1)) {
      const rm = row.match(/<td[^>]*>\s*<p>(1st|2nd)<\/p>\s*<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>/);
      if (!rm) continue;
      const round = rm[1] === "1st" ? 1 : 2;
      const cell = rm[2];
      const g = cell.match(/color:\s*green[^>]*>\s*(\d+)/);
      const count = g ? +g[1] : 0;
      const paras = [...cell.matchAll(/<p>([\s\S]*?)<\/p>/g)].map((m) => m[1]).filter((p) => !/color:\s*(green|gold)/.test(p));
      const items = [];
      for (let p of paras) {
        const smalls = [];
        p = p.replace(/<small>([\s\S]*?)<\/small>/g, (_, s) => { smalls.push(text(s)); return `\u0001${smalls.length - 1}\u0001`; });
        for (const piece of p.split(/;|<br\s*\/?>/)) {
          const ss = [...piece.matchAll(/\u0001(\d+)\u0001/g)].map((m) => smalls[+m[1]]);
          const main = text(piece.replace(/\u0001\d+\u0001/g, ""));
          if (main || ss.length) items.push({ main, smalls: ss });
        }
      }
      const picks = [];
      let ownClean = false, blocked = false;
      for (const it of items) {
        if (/^to\b/i.test(it.main) || /\bto [A-Z]{3}\b/.test(it.main)) blocked = true;
        if (/^Own$/i.test(it.main) && !it.smalls.length) ownClean = true;
        else if (/^[A-Z]{3}$/.test(it.main) && it.smalls.every((s) => CLEAN_VIA.test(s))) picks.push({ from: it.main, via: it.smalls[0] || null });
      }
      res[round] = { count, picks, ownClean: ownClean && !blocked };
    }
    out[team] = res;
  }
  return out;
}

// Merge per-year results into { espnAbbr: { picks:[{year,round,from}], firstCount:{year:n} } } using team names to find codes.
export function buildPickTable(byYear, teamsByName) {
  const table = {};
  for (const [year, parsed] of Object.entries(byYear)) {
    for (const [name, rounds] of Object.entries(parsed)) {
      const t = teamsByName[name];
      if (!t) continue;
      const e = (table[t] ??= { picks: [], firstCount: {} });
      for (const [round, r] of Object.entries(rounds)) {
        if (+round === 1) e.firstCount[year] = r.count;
        if (r.ownClean) e.picks.push({ year: +year, round: +round, from: t });
        for (const k of r.picks) {
          const from = RG_TO_ESPN[k.from];
          if (from && from !== t) e.picks.push({ year: +year, round: +round, from });
        }
      }
    }
  }
  return table;
}
