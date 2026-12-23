import { makeState, buildContext, generateTrade, starsOf } from "./engine.js?v=15";

const $ = (s) => document.querySelector(s);
const app = $("#app");
const money = (n) => "$" + (n / 1e6).toFixed(1) + "M";
const starN = (p) => p.star ?? starsOf(p.tv);
const stars = (p) => { const n = starN(p); return "★".repeat(n) + "<i>" + "★".repeat(5 - n) + "</i>"; };
const ord = (r) => (r === 1 ? "1st" : "2nd");
let ctx = null;
import { summarize, payPct, PAY_MARKS } from "./summary.js?v=15";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const rnd = (n) => Math.floor(Math.random() * n);
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
const T = (ms) => (reduce ? 400 : ms);


// Cubic-bezier easing (same maths as CSS), so JS-driven and CSS-driven motion share one curve.
function bez(x1, y1, x2, y2) {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx, cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const X = (s) => ((ax * s + bx) * s + cx) * s, Y = (s) => ((ay * s + by) * s + cy) * s, dX = (s) => (3 * ax * s + 2 * bx) * s + cx;
  return (x) => {
    if (x <= 0) return 0; if (x >= 1) return 1;
    let s = x;
    for (let i = 0; i < 8; i++) { const e = X(s) - x; if (Math.abs(e) < 1e-5) break; const d = dX(s); if (Math.abs(d) < 1e-6) break; s -= e / d; }
    if (Math.abs(X(s) - x) > 1e-4) { let lo = 0, hi = 1; s = x; for (let i = 0; i < 30; i++) { if (X(s) < x) lo = s; else hi = s; s = (lo + hi) / 2; } }
    return Y(s);
  };
}
const calm = bez(0.45, 0.05, 0.2, 1);      // must match --calm in the CSS
const spinEase = bez(0.22, 0, 0.12, 1);    // wheel: gentle start, quick middle, long visible slow-down
const REVEAL = 1800;                        // must match the reveal transition in the CSS

let league = null, busy = false;
const mode = "balanced"; // Crazy mode is parked: the engine still supports it, the UI does not offer it.
let teamA = null, teamB = null, trade = null, hasResult = false;

// ---------- Logo wheel ----------
// Flat wheel: the centre logo is big and fully bright; the further a logo is from the centre,
// the smaller and fainter it gets.
class Wheel {
  constructor(el, teams) {
    this.el = el; this.teams = teams; this.N = teams.length; this.drum = el.querySelector('.drum');
    this.p = Math.floor(Math.random() * this.N); this.locked = false; this.fade = 1; this.u = 0; this.spinning = false;
    this.items = teams.map((t) => {
      const d = document.createElement("div");
      d.className = "wl";
      d.innerHTML = `<img src="${t.logo}" alt="${t.abbr}" draggable="false">`;
      this.drum.appendChild(d);
      return d;
    });
    this.measure();
    this.render();
  }
  measure() { this.L = this.items[0].offsetWidth || this.el.clientWidth * 0.77; }
  render() {
    const N = this.N, L = this.L, k = 1 - 0.38 * this.u;
    this.drum.style.transform = `scale(${k.toFixed(4)})`;
    for (let i = 0; i < N; i++) {
      let d = i - this.p;
      d = ((((d + N / 2) % N) + N) % N) - N / 2;
      const a = Math.abs(d), it = this.items[i];
      if (a > 1.7) { if (it._h !== true) { it.style.opacity = 0; it._h = true; } continue; }
      it._h = false;
      const base = Math.pow(Math.max(0, 1 - a / 1.7), 1.1);   // brightness: 1 in the centre, fading outwards
      const center = Math.max(0, 1 - a * 1.6);
      const fade = this.locked ? 0 : this.fade;          // a pinned wheel shows only its team
      const o = base * (fade + (1 - fade) * center);
      const s = 1 - 0.3 * Math.min(a, 1.2);                   // smaller away from the centre
      it.style.opacity = o.toFixed(3);
      it.style.transform = `translateY(${(d * L * 0.95).toFixed(1)}px) scale(${s.toFixed(3)})`;
    }
  }
  spinTo(idx, ms) {
    return new Promise((res) => {
      const N = this.N, start = this.p;
      const delta = (((idx - start) % N) + N) % N;
      const dist = delta + N * (reduce ? 0 : 1);
      const t0 = performance.now();
      this.spinning = true;
      const step = (now) => {
        const t = Math.min(1, (now - t0) / ms);
        const e = spinEase(t);
        this.p = start + dist * e;
        this.render();
        if (t < 1) requestAnimationFrame(step);
        else { this.p = idx; this.spinning = false; this.render(); res(); }
      };
      requestAnimationFrame(step);
    });
  }
  // 0: open wheel, 1: collapsed single logo
  setCompact(to, ms) {
    return new Promise((res) => {
      const from = this.u, t0 = performance.now();
      const step = (now) => {
        const t = Math.min(1, (now - t0) / ms);
        const e = calm(t);
        this.u = from + (to - from) * e;
        this.fade = 1 - Math.min(1, this.u * 1.7);
        this.el.style.setProperty("--u", this.u.toFixed(4));
        this.render();
        if (t < 1) requestAnimationFrame(step); else res();
      };
      requestAnimationFrame(step);
    });
  }
}

let wheelA, wheelB, order = [];

// Very slow idle rotation while nothing is happening (before the first spin and after a result is cleared).
const IDLE = [0.08, 0.065]; // logos per second
let idleLast = performance.now();
function idleLoop(now) {
  const dt = Math.min(0.1, (now - idleLast) / 1000); idleLast = now;
  if (!reduce && wheelA && !busy && !hasResult) {
    [wheelA, wheelB].forEach((w, i) => { if (!w.spinning && !w.locked) { w.p = (w.p + IDLE[i] * dt) % w.N; w.render(); } });
  }
  requestAnimationFrame(idleLoop);
}


// ---------- Background: diagonal drifting logo rows ----------
const bg = { rows: [], speed: 14, target: 14 };
const BASE = 14, FAST = 120;
function buildBackground() {
  const diag = $("#diag");
  const dg = Math.hypot(innerWidth, innerHeight);   // length the rotated layer must cover
  const per = 12, STEP = 78 + 96, setW = per * STEP, rowGap = 170;
  const count = Math.ceil(dg / rowGap) + 1;
  const copies = Math.ceil((dg + 240) / setW) + 1;
  for (let i = 0; i < count; i++) {
    const row = document.createElement("div");
    row.className = "drow";
    row.style.top = ((i - (count - 1) / 2) * rowGap).toFixed(0) + "px";
    row.style.left = (-(dg / 2 + 120)).toFixed(0) + "px";
    const set = [...order].sort(() => Math.random() - 0.5).slice(0, per);
    row.innerHTML = Array.from({ length: copies }, () => set).flat().map((t) => `<img src="${t.logo}" alt="" draggable="false">`).join("");
    diag.appendChild(row);
    bg.rows.push({ el: row, dir: i % 2 ? 1 : -1, x: Math.random() * setW, setW, rowSpeed: 0.8 + Math.random() * 0.5 });
  }
}
let bgLast = performance.now();
function bgLoop(now) {
  const dt = Math.min(0.1, (now - bgLast) / 1000); bgLast = now;
  bg.speed += (bg.target - bg.speed) * Math.min(1, dt * 1.6);
  if (!reduce) for (const r of bg.rows) {
    r.x = (r.x + bg.speed * r.rowSpeed * dt) % r.setW;
    const off = r.dir === 1 ? -r.x : r.x - r.setW;
    r.el.style.transform = `translateX(${off.toFixed(1)}px)`;
  }
  requestAnimationFrame(bgLoop);
}
const setGlow = (side, team) => {
  const g = document.querySelector(".glow." + side);
  if (!team) { g.classList.remove("on"); return; }
  g.style.setProperty("--c", "#" + (team.color || "888888"));
  g.classList.add("on");
};

// ---------- Trade view ----------
function phHtml(p) {
  const ini = p.name.split(" ").map((w) => w[0]).slice(0, 2).join("");
  return `<img class="ph" src="${p.headshot}" alt="" onerror="this.outerHTML='<div class=&quot;ph&quot;>${ini}</div>'">`;
}
function col(side, team, list, picks, waives) {
  const n = list.length;
  const pl = list.map((p, i) => `<div class="pl" style="--i:${i}">${phHtml(p)}<div>
      <div class="nm">${p.name}</div>
      <div class="meta">${p.pos || ""} · age ${p.age ?? "?"} · ${money(p.salary)}</div>
      <div class="stars">${stars(p)}</div></div></div>`).join("");
  const pk = picks.map((k, i) => `<div class="pl pick" style="--i:${n + i}"><div class="ph pk">${k.year}</div><div>
      <div class="nm">${k.year} ${ord(k.round)}-round pick</div>
      <div class="meta">${k.team === k.holder ? "Own pick" : "From " + k.team}</div></div></div>`).join("");
  const wv = waives.length ? `<div class="waive">Would waive ${waives.map((w) => w.name).join(" and ")} to open a roster spot</div>` : "";
  return `<div class="col ${side}">
    <div class="chead"><small>${team.abbr} sends</small><span>${team.name}</span></div>
    ${pl}${pk}${wv}
  </div>`;
}
const hex = (t) => "#" + (t.color || "888888");
function payRow(team, pay) {
  const up = pay.after > pay.before;
  return `<div class="prow"><b>${team.abbr}</b>
    <div class="ptrack">${PAY_MARKS.map((m) => `<u style="left:${(payPct(m.v) * 100).toFixed(1)}%"></u>`).join("")}
      <i class="pfill" style="width:${(payPct(pay.after) * 100).toFixed(1)}%;background:${hex(team)}"></i>
      <s class="pbefore" style="left:${(payPct(pay.before) * 100).toFixed(1)}%"></s></div>
    <span class="pnum">${money(pay.before)} <em>${up ? "↗" : "↘"}</em> ${money(pay.after)}</span></div>`;
}
function summaryHtml(t) {
  const s = summarize(t);
  const axis = `<div class="paxis">${PAY_MARKS.map((m) => `<span style="left:${(payPct(m.v) * 100).toFixed(1)}%" title="${m.key === "Cap" ? "Salary cap" : m.key === "Tax" ? "Tax line" : m.key === "A1" ? "First apron" : "Second apron"}">${m.key}</span>`).join("")}</div>`;
  return `<div class="chips"><span class="chip dark">Balanced trade</span>${s.chips.map((c) => `<span class="chip">${c}</span>`).join("")}</div>
    <div class="meter">
      <div class="mtop"><span>${teamA.abbr} sends ${s.shareA}%</span><b>${s.balance}% balanced</b><span>${teamB.abbr} sends ${s.shareB}%</span></div>
      <div class="mbar"><i style="width:${s.shareA}%;background:${hex(teamA)}"></i><i style="width:${s.shareB}%;background:${hex(teamB)}"></i><u></u></div>
    </div>
    <div class="pay"><div class="plabel">Payroll after the trade</div><div class="prows"><div class="paxrow"><b></b>${axis}<span class="pnum"></span></div>${payRow(teamA, trade.payroll.a)}${payRow(teamB, trade.payroll.b)}</div></div>`;
}
function renderResult() {
  $("#result").innerHTML = col("left", teamA, trade.aSends, trade.aPicks, trade.aWaives) + col("right", teamB, trade.bSends, trade.bPicks, trade.bWaives);
  $("#tag").innerHTML = summaryHtml(trade);
  // restart animations
  for (const el of [$("#tag"), document.querySelector(".actions")]) { el.style.animation = "none"; void el.offsetWidth; el.style.animation = ""; }
}

const makeTrade = () => generateTrade(makeState(teamA, ctx), makeState(teamB, ctx), mode);

async function collapse() {
  if (!hasResult) return;
  app.classList.remove("done", "revealed");
  wheelA.setCompact(0, T(REVEAL)); wheelB.setCompact(0, T(REVEAL));
  await wait(T(REVEAL));
  $("#result").innerHTML = ""; $("#tag").innerHTML = "";
  hasResult = false;
}

async function reveal() {
  renderResult();
  hasResult = true;
  app.classList.add("done");
  wheelA.setCompact(1, T(REVEAL)); wheelB.setCompact(1, T(REVEAL));
  setTimeout(() => app.classList.add("revealed"), T(REVEAL + 100));
}

async function spin() {
  if (busy || !league) return;
  busy = true; $("#spin").disabled = true; $("#pin").disabled = true;
  await collapse();
  setGlow("a", null); setGlow("b", null);
  $("#spin").textContent = "SPINNING…";
  let attempts = 0;
  let idxA = pinned >= 0 ? pinned : rnd(order.length), idxB;
  while (true) {
    if (pinned >= 0) {
      setGlow("a", order[pinned]);
    } else if (attempts % 3 === 0) {
      $("#status").textContent = "Picking the first team…";
      idxA = rnd(order.length);
      bg.target = FAST; setGlow("a", null); setGlow("b", null);
      await wheelA.spinTo(idxA, T(4300));
      bg.target = 30; setGlow("a", order[idxA]);
      await wait(T(500));
    }
    do { idxB = rnd(order.length); } while (idxB === idxA);
    $("#status").textContent = pinned >= 0 ? "Picking the other team…" : "Picking the second team…";
    bg.target = FAST; setGlow("b", null);
    await wheelB.spinTo(idxB, T(4800));
    bg.target = BASE; setGlow("b", order[idxB]);
    teamA = order[idxA]; teamB = order[idxB];
    $("#status").textContent = "Building the trade…";
    await wait(T(700));
    trade = makeTrade();
    if (trade && !(mode === "balanced" && trade.ratio < 0.72 && attempts < 4)) break;
    if (++attempts >= 7 && !trade) { $("#status").textContent = "No valid trade found, try again."; $("#spin").textContent = "SPIN!"; $("#spin").disabled = false; $("#pin").disabled = false; busy = false; return; }
    $("#status").textContent = trade ? "That pair did not give a balanced trade, spinning again…" : "No rule-compliant trade for that pair, spinning again…";
  }
  $("#status").textContent = "";
  await reveal();
  $("#spin").textContent = "SPIN AGAIN!";
  $("#spin").disabled = false; $("#pin").disabled = false; busy = false;
}

async function again() {
  if (busy || !teamA) return;
  const t = makeTrade();
  if (!t) { $("#status").textContent = "No other trade found for these two teams."; return; }
  busy = true;
  trade = t; $("#status").textContent = "";
  document.querySelectorAll(".pl").forEach((e) => { e.style.transition = "opacity .5s"; e.style.opacity = 0; });
  await wait(T(550));
  renderResult();
  // on regenerate, start without waiting for the reveal
  document.querySelectorAll(".pl").forEach((e) => (e.style.animationDelay = `calc(.1s + var(--i) * .22s)`));
  busy = false;
}

// ---------- Share card (1080x1350) ----------
const loadImg = (src) => new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
const FONT = '"Outfit", system-ui, sans-serif';
const SITE_URL = "freigeist3.github.io/NBA-trade-randomizer";
const HANDLE = ""; // Instagram handle such as "@yourpage"; shown on the share photo when set

const rrect = (g, x, y, w, h, r) => { g.beginPath(); g.roundRect(x, y, w, h, r); };
const fit = (g, txt, maxW, size, weight) => { let sz = size; g.font = `${weight} ${sz}px ${FONT}`; while (g.measureText(txt).width > maxW && sz > 14) { sz -= 1; g.font = `${weight} ${sz}px ${FONT}`; } };

async function renderCard() {
  try { await Promise.all([document.fonts.load(`700 30px Outfit`), document.fonts.load(`600 30px Outfit`), document.fonts.load(`300 30px Outfit`)]); } catch {}
  const W = 1080, H = 1350, INK = "#2a2418", MUTE = "#8a7f66", LINE = "#e6dcc9", CHIP = "#f0e7d5";
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const g = c.getContext("2d");
  const bgc = g.createRadialGradient(W / 2, 420, 60, W / 2, 420, 1000); bgc.addColorStop(0, "#fffdf9"); bgc.addColorStop(1, "#f2e9d8"); g.fillStyle = bgc; g.fillRect(0, 0, W, H);
  const sm = summarize(trade);

  // title
  g.textAlign = "left"; g.fillStyle = INK;
  g.font = `300 46px ${FONT}`; const w1 = g.measureText("NBA ").width;
  g.font = `700 46px ${FONT}`; const w2 = g.measureText("TRADE RANDOMIZER").width;
  const x0 = (W - w1 - w2) / 2;
  g.font = `300 46px ${FONT}`; g.fillText("NBA ", x0, 88);
  g.font = `700 46px ${FONT}`; g.fillText("TRADE RANDOMIZER", x0 + w1, 88);

  // chips: Balanced trade + trade shape
  const chips = [["BALANCED TRADE", true], ...sm.chips.map((t) => [t.toUpperCase(), false])];
  g.font = `600 22px ${FONT}`;
  const widths = chips.map(([t]) => g.measureText(t).width + 44);
  let cx0 = (W - widths.reduce((a, b) => a + b, 0) - 14 * (chips.length - 1)) / 2;
  chips.forEach(([t, dark], i) => {
    rrect(g, cx0, 118, widths[i], 44, 22);
    if (dark) { g.fillStyle = INK; g.fill(); g.fillStyle = "#fbf6ee"; } else { g.strokeStyle = "#d6c9ab"; g.lineWidth = 2; g.stroke(); g.fillStyle = INK; }
    g.textAlign = "center"; g.fillText(t, cx0 + widths[i] / 2, 148);
    cx0 += widths[i] + 14;
  });

  // logos and team names
  const [la, lb] = await Promise.all([loadImg(teamA.logo), loadImg(teamB.logo)]);
  const XA = 60, XB = 570, COLW = 450;
  for (const [im, x] of [[la, XA], [lb, XB]]) if (im) g.drawImage(im, x + COLW / 2 - 100, 196, 200, 200);
  g.textAlign = "center"; g.fillStyle = MUTE; g.font = `300 64px ${FONT}`; g.fillText("⇄", W / 2, 322);
  for (const [t, x] of [[teamA, XA], [teamB, XB]]) {
    g.fillStyle = INK; fit(g, t.name, COLW, 32, 600); g.fillText(t.name, x + COLW / 2, 440);
    g.fillStyle = MUTE; g.font = `300 20px ${FONT}`; g.fillText(`${t.abbr} SENDS`.split("").join(" "), x + COLW / 2, 472);
  }

  // asset rows
  const Y0 = 500, Y1 = 985;
  const rows = Math.max(trade.aSends.length + trade.aPicks.length, trade.bSends.length + trade.bPicks.length, 1);
  const RH = Math.min(150, (Y1 - Y0) / rows);
  const R = Math.min(58, RH * 0.38);
  const ink = (n) => Math.round(n * Math.min(1.18, RH / 110 + 0.1));
  const yTop = Y0 + Math.max(0, Y1 - Y0 - rows * RH) / 2;
  async function side(list, picks, x) {
    let y = yTop;
    g.textAlign = "left";
    for (const p of list) {
      g.strokeStyle = LINE; g.lineWidth = 1.5; g.beginPath(); g.moveTo(x, y); g.lineTo(x + COLW, y); g.stroke();
      const im = await loadImg(p.headshot);
      const cy = y + RH / 2;
      g.save(); g.beginPath(); g.arc(x + R, cy, R, 0, Math.PI * 2); g.clip();
      g.fillStyle = CHIP; g.fillRect(x, cy - R, 2 * R, 2 * R);
      if (im) { const r = Math.max(1, im.width / im.height); g.drawImage(im, x + R - R * r, cy - R, 2 * R * r, 2 * R); }
      g.restore();
      const tx = x + 2 * R + 18, tw = COLW - 2 * R - 18;
      g.fillStyle = INK; fit(g, p.name, tw, ink(29), 600); g.fillText(p.name, tx, cy - ink(8));
      g.fillStyle = MUTE; fit(g, `${p.pos || ""} · ${p.age ?? "?"} yrs · ${money(p.salary)}`, tw, ink(21), 300); g.fillText(`${p.pos || ""} · ${p.age ?? "?"} yrs · ${money(p.salary)}`, tx, cy + ink(16));
      g.fillStyle = "#d48f00"; g.font = `${ink(20)}px ${FONT}`; g.fillText("★".repeat(starN(p)), tx, cy + ink(42));
      g.fillStyle = "#ddd3bf"; g.fillText("★".repeat(5 - starN(p)), tx + g.measureText("★".repeat(starN(p))).width, cy + ink(42));
      y += RH;
    }
    for (const k of picks) {
      g.strokeStyle = LINE; g.lineWidth = 1.5; g.beginPath(); g.moveTo(x, y); g.lineTo(x + COLW, y); g.stroke();
      const cy = y + RH / 2;
      rrect(g, x, cy - R, 2 * R, 2 * R, 16); g.fillStyle = CHIP; g.fill();
      g.fillStyle = INK; g.textAlign = "center"; g.font = `700 ${ink(22)}px ${FONT}`; g.fillText(String(k.year).slice(2) === "" ? "" : `'${String(k.year).slice(2)}`, x + R, cy + ink(8));
      g.textAlign = "left";
      const tx = x + 2 * R + 18, tw = COLW - 2 * R - 18;
      g.fillStyle = INK; fit(g, `${k.year} ${ord(k.round)}-round pick`, tw, ink(29), 600); g.fillText(`${k.year} ${ord(k.round)}-round pick`, tx, cy - ink(4));
      g.fillStyle = MUTE; g.font = `300 ${ink(21)}px ${FONT}`; g.fillText(k.team === k.holder ? "Own pick" : `From ${k.team}`, tx, cy + ink(24));
      y += RH;
    }
  }
  await side(trade.aSends, trade.aPicks, XA); await side(trade.bSends, trade.bPicks, XB);

  // summary panel
  const PX = 60, PY = 1000, PW = W - 120, PH = 265;
  rrect(g, PX, PY, PW, PH, 28); g.fillStyle = "rgba(240,231,213,.65)"; g.fill();
  const IX = PX + 36, IW = PW - 72;
  g.textAlign = "left"; g.fillStyle = MUTE; g.font = `300 22px ${FONT}`; g.fillText(`${teamA.abbr} sends ${sm.shareA}%`, IX, PY + 50);
  g.textAlign = "right"; g.fillText(`${teamB.abbr} sends ${sm.shareB}%`, IX + IW, PY + 50);
  g.textAlign = "center"; g.fillStyle = INK; g.font = `700 26px ${FONT}`; g.fillText(`${sm.balance}% balanced`, W / 2, PY + 50);
  const bw = IW, bx = IX, by = PY + 66, bh = 20, wa = Math.round((bw - 4) * sm.shareA / 100);
  g.save(); rrect(g, bx, by, bw, bh, 10); g.clip();
  g.fillStyle = hex(teamA); g.fillRect(bx, by, wa, bh); g.fillStyle = hex(teamB); g.fillRect(bx + wa + 4, by, bw - wa - 4, bh);
  g.restore();
  g.fillStyle = INK; g.fillRect(bx + bw / 2 - 1.5, by - 5, 3, bh + 10);

  // payroll rows
  g.textAlign = "left"; g.fillStyle = MUTE; g.font = `300 20px ${FONT}`; g.fillText("PAYROLL AFTER THE TRADE", IX, PY + 134);
  const tx0 = IX + 78, tw = 560, nx = IX + IW;
  const pos = (v) => tx0 + tw * payPct(v);
  g.textAlign = "center"; g.font = `400 16px ${FONT}`;
  for (const m of PAY_MARKS) g.fillText(m.key, pos(m.v), PY + 160);
  [[teamA, trade.payroll.a, PY + 192], [teamB, trade.payroll.b, PY + 232]].forEach(([t, pay, y]) => {
    g.textAlign = "left"; g.fillStyle = INK; g.font = `700 22px ${FONT}`; g.fillText(t.abbr, IX, y + 8);
    rrect(g, tx0, y - 8, tw, 16, 8); g.fillStyle = "#e6dcc9"; g.fill();
    g.save(); rrect(g, tx0, y - 8, tw, 16, 8); g.clip(); g.fillStyle = hex(t); g.fillRect(tx0, y - 8, tw * payPct(pay.after), 16); g.restore();
    g.strokeStyle = "rgba(42,36,24,.35)"; g.lineWidth = 2;
    for (const m of PAY_MARKS) { g.beginPath(); g.moveTo(pos(m.v), y - 12); g.lineTo(pos(m.v), y + 12); g.stroke(); }
    g.fillStyle = INK; g.fillRect(pos(pay.before) - 2, y - 13, 4, 26);
    g.textAlign = "right"; g.fillStyle = INK; g.font = `400 21px ${FONT}`; g.fillText(`${money(pay.before)} ${pay.after > pay.before ? "↗" : "↘"} ${money(pay.after)}`, nx, y + 7);
  });

  g.textAlign = "center"; g.fillStyle = INK; g.font = `600 30px ${FONT}`; g.fillText("Who won this trade?", W / 2, H - 50);
  g.fillStyle = MUTE; g.font = `400 21px ${FONT}`; g.fillText([HANDLE, SITE_URL].filter(Boolean).join("  ·  "), W / 2, H - 17);
  return c;
}

async function shareCard() {
  const c = await renderCard();
  const blob = await new Promise((r) => c.toBlob(r, "image/png"));
  const name = `trade-${teamA.abbr}-${teamB.abbr}.png`;
  const file = new File([blob], name, { type: "image/png" });
  try {
    if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: "NBA Trade Randomizer", text: `https://${SITE_URL}/` }); return; }
  } catch (e) { if (e?.name === "AbortError") return; }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ---------- Pinned team ----------
let pinned = -1; // index in `order`, or -1
const PIN_KEY = "pinnedTeam";

function applyPin(abbr) {
  pinned = abbr ? order.findIndex((t) => t.abbr === abbr) : -1;
  wheelA.locked = pinned >= 0;
  if (pinned >= 0) wheelA.p = pinned;
  wheelA.render();
  $("#pinLabel").textContent = pinned >= 0 ? `${order[pinned].name} pinned · change` : "Pin my team";
  $("#pin").classList.toggle("on", pinned >= 0);
  $("#unpin").hidden = pinned < 0;
  document.querySelectorAll("#pickerGrid button").forEach((b) => b.classList.toggle("sel", b.dataset.abbr === abbr));
}

async function choosePin(abbr) {
  closePicker();
  if (busy) return;
  try { abbr ? localStorage.setItem(PIN_KEY, abbr) : localStorage.removeItem(PIN_KEY); } catch {}
  busy = true;
  // the result on screen belongs to the old pair, so clear it first
  if (hasResult) { setGlow("a", null); setGlow("b", null); await collapse(); $("#spin").textContent = "SPIN!"; teamA = teamB = trade = null; }
  applyPin(abbr);
  busy = false;
}

const openPicker = () => { if (busy) return; $("#picker").hidden = false; };
const closePicker = () => { $("#picker").hidden = true; };

function buildPicker() {
  $("#pickerGrid").innerHTML = [...league.teams].sort((a, b) => a.name.localeCompare(b.name))
    .map((t) => `<button type="button" data-abbr="${t.abbr}" aria-label="${t.name}"><img src="${t.logo}" alt="" loading="lazy"><span>${t.abbr}</span></button>`).join("");
  $("#pickerGrid").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) choosePin(b.dataset.abbr); });
  $("#pin").addEventListener("click", openPicker);
  $("#unpin").addEventListener("click", () => choosePin(null));
  $("#pickerClose").addEventListener("click", closePicker);
  $("#picker").addEventListener("click", (e) => { if (e.target.id === "picker") closePicker(); });
  addEventListener("keydown", (e) => { if (e.key === "Escape") closePicker(); });
}

// ---------- init ----------
async function init() {
  try {
    league = await (window.__league || fetch("data/league.json").then((r) => r.json()));
    if (!league.teams?.length) throw new Error("empty");
  } catch (e) {
    $("#status").textContent = "No data yet. On GitHub, run Actions → Update data → Run workflow to fetch it.";
    $("#spin").disabled = true;
    return;
  }
  ctx = buildContext(league);
  order = [...league.teams].sort(() => Math.random() - 0.5);
  wheelA = new Wheel($("#reelA"), order);
  wheelB = new Wheel($("#reelB"), order);
  wheelB.p = (wheelA.p + Math.floor(order.length / 2)) % order.length;
  wheelB.render();
  buildBackground(); requestAnimationFrame(bgLoop); requestAnimationFrame(idleLoop);
  addEventListener("resize", () => { wheelA.measure(); wheelB.measure(); wheelA.render(); wheelB.render(); });
  buildPicker();
  let saved = null;
  try { saved = localStorage.getItem(PIN_KEY); } catch {}
  if (saved) applyPin(saved);
  $("#spin").addEventListener("click", spin);
  $("#again").addEventListener("click", again);
  $("#download").addEventListener("click", shareCard);

}
init();
