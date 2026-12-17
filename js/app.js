import { makeState, generateTrade, starsOf } from "./engine.js";

const $ = (s) => document.querySelector(s);
const app = $("#app");
const money = (n) => "$" + (n / 1e6).toFixed(1) + "M";
const stars = (tv) => { const n = starsOf(tv); return "★".repeat(n) + "<i>" + "★".repeat(5 - n) + "</i>"; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const rnd = (n) => Math.floor(Math.random() * n);
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
const T = (ms) => (reduce ? 400 : ms);

let league = null, mode = "balanced", busy = false;
let teamA = null, teamB = null, trade = null, hasResult = false;

// ---------- Logo çarkı ----------
// Ortadaki logo büyük; yukarı/aşağı doğru küçülüp soluyor, çember üzerinde dönüyormuş gibi.
const yOf = (d) => {
  const a = Math.abs(d);
  const y = 0.92 * Math.min(a, 1) + 0.6 * Math.max(0, Math.min(a, 2) - 1) + 0.42 * Math.max(0, a - 2);
  return Math.sign(d) * y;
};
const sOf = (a) => 1 / (1 + 0.62 * Math.pow(a, 1.3));
const oOf = (a) => Math.max(0, 1 - 0.4 * Math.pow(a, 1.1));

class Wheel {
  constructor(el, teams) {
    this.el = el; this.teams = teams; this.N = teams.length;
    this.p = Math.floor(Math.random() * this.N); this.fade = 1; this.u = 0; this.spinning = false;
    this.items = teams.map((t) => {
      const d = document.createElement("div");
      d.className = "wl";
      d.innerHTML = `<img src="${t.logo}" alt="${t.abbr}" draggable="false">`;
      el.appendChild(d);
      return d;
    });
    this.measure();
    this.render();
  }
  measure() { this.L = this.items[0].offsetWidth || this.el.clientWidth * 0.8; }
  render() {
    const N = this.N, L = this.L, k = 1 - 0.38 * this.u;
    for (let i = 0; i < N; i++) {
      let d = i - this.p;
      d = ((((d + N / 2) % N) + N) % N) - N / 2;
      const a = Math.abs(d), it = this.items[i];
      if (a > 2.5) { if (it._h !== true) { it.style.opacity = 0; it._h = true; } continue; }
      it._h = false;
      const center = Math.max(0, 1 - a * 1.6);
      const o = oOf(a) * (this.fade + (1 - this.fade) * center);
      it.style.opacity = o.toFixed(3);
      it.style.transform = `translate(-50%,-50%) translateY(${(yOf(d) * L * k).toFixed(1)}px) scale(${(sOf(a) * k).toFixed(3)})`;
      it.style.zIndex = String(Math.round(100 - a * 20));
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
        const e = 1 - Math.pow(1 - t, 3.4); // yumuşak yavaşlama
        this.p = start + dist * e;
        this.render();
        if (t < 1) requestAnimationFrame(step);
        else { this.p = idx; this.spinning = false; this.render(); res(); }
      };
      requestAnimationFrame(step);
    });
  }
  // 0: açık çark, 1: küçülmüş ve yukarı toplanmış tek logo
  setCompact(to, ms) {
    return new Promise((res) => {
      const from = this.u, t0 = performance.now();
      const step = (now) => {
        const t = Math.min(1, (now - t0) / ms);
        const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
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


// ---------- Arka plan: çapraz akan logo şeritleri ----------
const bg = { rows: [], speed: 14, target: 14 };
const BASE = 14, FAST = 120;
function buildBackground() {
  const diag = $("#diag");
  const dg = Math.hypot(innerWidth, innerHeight);   // dönmüş katmanın kaplaması gereken uzunluk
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

// ---------- Takas ekranı ----------
function phHtml(p) {
  const ini = p.name.split(" ").map((w) => w[0]).slice(0, 2).join("");
  return `<img class="ph" src="${p.headshot}" alt="" onerror="this.outerHTML='<div class=&quot;ph&quot;>${ini}</div>'">`;
}
function col(side, team, list) {
  return `<div class="col ${side}">
    <div class="chead"><small>${team.abbr} gönderir</small><span>${team.name}</span></div>
    ${list.map((p, i) => `<div class="pl" style="--i:${i}">${phHtml(p)}<div>
      <div class="nm">${p.name}</div>
      <div class="meta">${p.pos || ""} · ${p.age ?? "?"} yaş · ${money(p.salary)}</div>
      <div class="stars">${stars(p.tv)}</div></div></div>`).join("")}
  </div>`;
}
function tagText(t) {
  if (t.mode === "balanced") return `<b>Dengeli takas</b> · değer dengesi %${Math.round(t.ratio * 100)}`;
  if (t.ratio < 0.35) return `<b>Crazy takas</b> · bir taraf çok kazanıyor`;
  if (t.ratio < 0.65) return `<b>Crazy takas</b> · tartışmalık`;
  return `<b>Crazy mod</b> ama yine de dengeli çıktı`;
}
function renderResult() {
  $("#result").innerHTML = col("left", teamA, trade.aSends) + col("right", teamB, trade.bSends);
  $("#tag").innerHTML = `${tagText(trade)}<br>${teamA.abbr} payroll ${money(trade.payroll.a.before)} → ${money(trade.payroll.a.after)} · ${teamB.abbr} payroll ${money(trade.payroll.b.before)} → ${money(trade.payroll.b.after)}`;
  // animasyonları yeniden başlat
  for (const el of [$("#tag"), document.querySelector(".actions")]) { el.style.animation = "none"; void el.offsetWidth; el.style.animation = ""; }
}

const makeTrade = () => generateTrade(makeState(teamA), makeState(teamB), mode);

async function collapse() {
  if (!hasResult) return;
  app.classList.remove("done", "revealed");
  wheelA.setCompact(0, T(1400)); wheelB.setCompact(0, T(1400));
  await wait(T(1400));
  $("#result").innerHTML = ""; $("#tag").innerHTML = "";
  hasResult = false;
}

async function reveal() {
  renderResult();
  hasResult = true;
  app.classList.add("done");
  wheelA.setCompact(1, T(1400)); wheelB.setCompact(1, T(1400));
  setTimeout(() => app.classList.add("revealed"), T(1500));
}

async function spin() {
  if (busy || !league) return;
  busy = true; $("#spin").disabled = true;
  await collapse();
  setGlow("a", null); setGlow("b", null);
  $("#spin").textContent = "ÇEVİRİYOR…";
  let attempts = 0;
  let idxA = rnd(order.length), idxB;
  while (true) {
    if (attempts % 3 === 0) {
      $("#status").textContent = "Birinci takım seçiliyor…";
      idxA = rnd(order.length);
      bg.target = FAST; setGlow("a", null); setGlow("b", null);
      await wheelA.spinTo(idxA, T(3400));
      bg.target = 30; setGlow("a", order[idxA]);
      await wait(T(500));
    }
    do { idxB = rnd(order.length); } while (idxB === idxA);
    $("#status").textContent = "İkinci takım seçiliyor…";
    bg.target = FAST; setGlow("b", null);
    await wheelB.spinTo(idxB, T(3800));
    bg.target = BASE; setGlow("b", order[idxB]);
    teamA = order[idxA]; teamB = order[idxB];
    $("#status").textContent = "Takas hazırlanıyor…";
    await wait(T(700));
    trade = makeTrade();
    if (trade && !(mode === "balanced" && trade.ratio < 0.72 && attempts < 4)) break;
    if (++attempts >= 7 && !trade) { $("#status").textContent = "Uygun takas bulunamadı, tekrar dene."; $("#spin").textContent = "ÇEVİR"; $("#spin").disabled = false; busy = false; return; }
    $("#status").textContent = trade ? "Bu ikili yeterince dengeli bir takas vermedi, yeniden çevriliyor…" : "Bu ikili için kurallara uyan takas çıkmadı, yeniden çevriliyor…";
  }
  $("#status").textContent = "";
  await reveal();
  $("#spin").textContent = "TEKRAR ÇEVİR";
  $("#spin").disabled = false; busy = false;
}

async function again() {
  if (busy || !teamA) return;
  const t = makeTrade();
  if (!t) { $("#status").textContent = "Bu iki takım için başka takas bulunamadı."; return; }
  busy = true;
  trade = t; $("#status").textContent = "";
  document.querySelectorAll(".pl").forEach((e) => { e.style.transition = "opacity .5s"; e.style.opacity = 0; });
  await wait(T(550));
  renderResult();
  // tekrar üretimde açılma beklemeden başlasın
  document.querySelectorAll(".pl").forEach((e) => (e.style.animationDelay = `calc(.1s + var(--i) * .22s)`));
  busy = false;
}

// ---------- Instagram görseli (1080x1350) ----------
const loadImg = (src) => new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
const FONT = '"Outfit", system-ui, sans-serif';

async function downloadCard() {
  try { await Promise.all([document.fonts.load(`700 30px Outfit`), document.fonts.load(`300 30px Outfit`)]); } catch {}
  const W = 1080, H = 1350, INK = "#1c2126", MUTE = "#75828c";
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const g = c.getContext("2d");
  const bgc = g.createRadialGradient(W / 2, 420, 60, W / 2, 420, 1000); bgc.addColorStop(0, "#f4f7f9"); bgc.addColorStop(1, "#dce4ea"); g.fillStyle = bgc; g.fillRect(0, 0, W, H);
  g.textAlign = "center"; g.fillStyle = INK;
  g.textAlign = "left";
  g.font = `300 50px ${FONT}`; const w1 = g.measureText("NBA ").width;
  g.font = `700 50px ${FONT}`; const w2 = g.measureText("TRADE RANDOMIZER").width;
  const x0 = (W - w1 - w2) / 2;
  g.font = `300 50px ${FONT}`; g.fillText("NBA ", x0, 100);
  g.font = `700 50px ${FONT}`; g.fillText("TRADE RANDOMIZER", x0 + w1, 100);
  g.textAlign = "center";
  g.fillStyle = MUTE; g.font = `300 28px ${FONT}`;
  g.fillText(trade.mode === "balanced" ? "Dengeli takas" : "Crazy takas", W / 2, 148);

  const [la, lb] = await Promise.all([loadImg(teamA.logo), loadImg(teamB.logo)]);
  for (const [im, cx] of [[la, 270], [lb, W - 270]]) {
    g.save(); g.shadowColor = "rgba(40,62,82,.2)"; g.shadowBlur = 40; g.shadowOffsetY = 12;
    g.fillStyle = "#fff"; g.beginPath(); g.arc(cx, 330, 138, 0, Math.PI * 2); g.fill(); g.restore();
    if (im) g.drawImage(im, cx - 100, 230, 200, 200);
  }
  g.fillStyle = MUTE; g.font = `300 70px ${FONT}`; g.fillText("⇄", W / 2, 350);
  g.fillStyle = INK; g.font = `600 32px ${FONT}`;
  g.fillText(teamA.name, 270, 520); g.fillText(teamB.name, W - 270, 520);

  async function side(list, cx) {
    let y = 570;
    for (const p of list) {
      const im = await loadImg(p.headshot);
      const R = 50;
      g.save(); g.beginPath(); g.arc(cx, y + R, R, 0, Math.PI * 2); g.clip();
      g.fillStyle = "#d9e2e8"; g.fillRect(cx - R, y, 2 * R, 2 * R);
      if (im) { const r = Math.max(1, im.width / im.height); g.drawImage(im, cx - R * r, y, 2 * R * r, 2 * R); }
      g.restore();
      g.fillStyle = INK; g.font = `600 30px ${FONT}`; g.fillText(p.name, cx, y + 2 * R + 38);
      const n = starsOf(p.tv);
      g.fillStyle = "#e0a100"; g.font = `26px ${FONT}`; g.fillText("★".repeat(n), cx - 0, y + 2 * R + 70);
      g.fillStyle = MUTE; g.font = `300 24px ${FONT}`; g.fillText(money(p.salary), cx, y + 2 * R + 98);
      y += 232;
    }
  }
  await side(trade.aSends, 270); await side(trade.bSends, W - 270);

  g.fillStyle = MUTE; g.font = `300 26px ${FONT}`;
  g.fillText("Sence kim kazandı?", W / 2, H - 40);

  c.toBlob((b) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(b);
    a.download = `trade-${teamA.abbr}-${teamB.abbr}.png`;
    a.click();
  }, "image/png");
}

// ---------- başlangıç ----------
async function init() {
  try {
    const r = await fetch("data/league.json", { cache: "no-cache" });
    if (!r.ok) throw new Error(r.status);
    league = await r.json();
    if (!league.teams?.length) throw new Error("boş");
  } catch (e) {
    $("#status").textContent = "Veri henüz yok. GitHub'da Actions → Update data → Run workflow ile veriyi çek.";
    $("#spin").disabled = true;
    return;
  }
  order = [...league.teams].sort(() => Math.random() - 0.5);
  wheelA = new Wheel($("#reelA"), order);
  wheelB = new Wheel($("#reelB"), order);
  wheelB.p = (wheelA.p + Math.floor(order.length / 2)) % order.length;
  wheelB.render();
  buildBackground(); requestAnimationFrame(bgLoop);
  addEventListener("resize", () => { wheelA.measure(); wheelB.measure(); wheelA.render(); wheelB.render(); });
  $("#spin").addEventListener("click", spin);
  $("#again").addEventListener("click", again);
  $("#download").addEventListener("click", downloadCard);
  document.querySelectorAll(".mode").forEach((b) => b.addEventListener("click", () => {
    mode = b.dataset.mode;
    document.querySelectorAll(".mode").forEach((x) => x.classList.toggle("active", x === b));
  }));
}
init();
