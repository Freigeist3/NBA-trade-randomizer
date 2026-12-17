import { makeState, generateTrade, starsOf } from "./engine.js";

const ITEM = 120;
const $ = (s) => document.querySelector(s);
const money = (n) => "$" + (n / 1e6).toFixed(1) + "M";
const stars = (tv) => { const n = starsOf(tv); return "★".repeat(n) + "<i>" + "★".repeat(5 - n) + "</i>"; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const rnd = (n) => Math.floor(Math.random() * n);

let league = null, mode = "balanced", busy = false;
let teamA = null, teamB = null, trade = null;
const reels = { A: { el: $("#reelA .strip"), shown: null }, B: { el: $("#reelB .strip"), shown: null } };

function logoItem(t) {
  const d = document.createElement("div");
  d.className = "item";
  d.innerHTML = `<img src="${t.logo}" alt="${t.abbr}">`;
  return d;
}

function idle(reel) {
  const el = reel.el; el.innerHTML = "";
  el.style.transform = "translateY(0)";
  for (let i = 0; i < 3; i++) el.appendChild(logoItem(league.teams[rnd(league.teams.length)]));
}

function spinReel(reel, target, ms) {
  const el = reel.el;
  const prev = reel.shown || league.teams[rnd(league.teams.length)];
  const seq = [league.teams[rnd(league.teams.length)], prev];
  const n = 34;
  for (let i = 0; i < n; i++) seq.push(league.teams[rnd(league.teams.length)]);
  seq.push(target, league.teams[rnd(league.teams.length)]);
  el.innerHTML = ""; seq.forEach((t) => el.appendChild(logoItem(t)));
  const endY = -(seq.length - 3) * ITEM; // hedef orta satırda
  el.style.transform = "translateY(0)";
  const anim = el.animate(
    [{ transform: "translateY(0)" }, { transform: `translateY(${endY}px)` }],
    { duration: ms, easing: "cubic-bezier(.12,.75,.18,1)", fill: "forwards" }
  );
  return anim.finished.then(() => { el.style.transform = `translateY(${endY}px)`; anim.cancel(); reel.shown = target; });
}

function pickTeams(keepA) {
  const a = keepA || league.teams[rnd(league.teams.length)];
  let b; do { b = league.teams[rnd(league.teams.length)]; } while (b === a);
  return [a, b];
}

function phHtml(p) {
  const ini = p.name.split(" ").map((w) => w[0]).slice(0, 2).join("");
  return `<img class="ph" src="${p.headshot}" alt="" onerror="this.outerHTML='<div class=&quot;ph&quot;>${ini}</div>'">`;
}

function panel(team, list, otherTeam) {
  return `<div class="panel">
    <h3><img src="${team.logo}" alt=""><div>${team.name}<small>${team.abbr} gönderir → ${otherTeam.abbr}</small></div></h3>
    ${list.map((p) => `<div class="player">${phHtml(p)}<div><div class="nm">${p.name}</div>
      <div class="meta">${p.pos || ""} · ${p.age ?? "?"} yaş · ${money(p.salary)}</div>
      <div class="stars">${stars(p.tv)}</div></div></div>`).join("")}
  </div>`;
}

function tagText(t) {
  if (t.mode === "balanced") return `<b>Dengeli takas</b> · değer dengesi %${Math.round(t.ratio * 100)}`;
  if (t.ratio < 0.35) return `<b>Crazy takas</b> · bir taraf çok kazanıyor 👀`;
  if (t.ratio < 0.65) return `<b>Crazy takas</b> · tartışmalık`;
  return `<b>Crazy mod</b> ama yine de dengeli çıktı`;
}

function render() {
  const t = trade;
  $("#result").innerHTML =
    panel(teamA, t.aSends, teamB) + panel(teamB, t.bSends, teamA) +
    `<div class="tag">${tagText(t)}<br><small>${teamA.abbr} payroll ${money(t.payroll.a.before)} → ${money(t.payroll.a.after)} · ${teamB.abbr} payroll ${money(t.payroll.b.before)} → ${money(t.payroll.b.after)}</small></div>`;
  $("#result").classList.remove("hidden");
  $("#actions").classList.remove("hidden");
}

function makeTrade() {
  const t = generateTrade(makeState(teamA), makeState(teamB), mode);
  return t;
}

async function spin() {
  if (busy || !league) return;
  busy = true; $("#spin").disabled = true;
  $("#result").classList.add("hidden"); $("#actions").classList.add("hidden");
  $("#status").textContent = "Takımlar seçiliyor…";
  let attempts = 0;
  while (true) {
    [teamA, teamB] = pickTeams();
    await spinReel(reels.A, teamA, 2200);
    await spinReel(reels.B, teamB, 2600);
    $("#status").textContent = "Takas hazırlanıyor…";
    await wait(350);
    trade = makeTrade();
    if (trade) break;
    if (++attempts >= 6) { $("#status").textContent = "Uygun takas bulunamadı, tekrar dene."; busy = false; $("#spin").disabled = false; return; }
    $("#status").textContent = "Bu ikili için kurallara uyan takas çıkmadı, yeniden çevriliyor…";
  }
  $("#status").textContent = "";
  render(); busy = false; $("#spin").disabled = false;
}

function again() {
  if (busy || !teamA) return;
  const t = makeTrade();
  if (!t) { $("#status").textContent = "Bu iki takım için başka takas bulunamadı."; return; }
  trade = t; $("#status").textContent = ""; render();
}

// ---------- Instagram görseli (1080x1350) ----------
const loadImg = (src) => new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });

async function downloadCard() {
  const W = 1080, H = 1350;
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const g = c.getContext("2d");
  const col = (t, d) => "#" + (t.color || d);
  let bg = g.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, "#0b0f1a"); bg.addColorStop(1, "#111a33");
  g.fillStyle = bg; g.fillRect(0, 0, W, H);
  for (const [t, x] of [[teamA, 0], [teamB, W]]) {
    const rg = g.createRadialGradient(x, 360, 10, x, 360, 620);
    rg.addColorStop(0, col(t, "444444") + "88"); rg.addColorStop(1, "#00000000");
    g.fillStyle = rg; g.fillRect(0, 0, W, H);
  }
  g.textAlign = "center"; g.fillStyle = "#eef2ff"; g.font = "800 54px system-ui, sans-serif";
  g.fillText("NBA TRADE RANDOMIZER", W / 2, 90);
  g.fillStyle = "#ff8a1f"; g.font = "600 30px system-ui, sans-serif";
  g.fillText(trade.mode === "balanced" ? "DENGELİ TAKAS" : "CRAZY TAKAS", W / 2, 140);

  const [la, lb] = await Promise.all([loadImg(teamA.logo), loadImg(teamB.logo)]);
  if (la) g.drawImage(la, 140, 190, 260, 260);
  if (lb) g.drawImage(lb, W - 400, 190, 260, 260);
  g.fillStyle = "#ff8a1f"; g.font = "800 90px system-ui, sans-serif"; g.fillText("⇄", W / 2, 350);
  g.fillStyle = "#eef2ff"; g.font = "700 34px system-ui, sans-serif";
  g.fillText(teamA.name, 270, 490); g.fillText(teamB.name, W - 270, 490);

  async function side(list, cx) {
    let y = 525;
    for (const p of list) {
      const im = await loadImg(p.headshot);
      const R = 52;
      g.save(); g.beginPath(); g.arc(cx, y + R, R, 0, Math.PI * 2); g.clip();
      g.fillStyle = "#0f1626"; g.fillRect(cx - R, y, 2 * R, 2 * R);
      if (im) { const r = Math.max(1, im.width / im.height); g.drawImage(im, cx - R * r, y, 2 * R * r, 2 * R); }
      g.restore();
      g.strokeStyle = "#26324d"; g.lineWidth = 4; g.beginPath(); g.arc(cx, y + R, R, 0, Math.PI * 2); g.stroke();
      g.fillStyle = "#eef2ff"; g.font = "700 30px system-ui, sans-serif"; g.fillText(p.name, cx, y + 2 * R + 38);
      const n = starsOf(p.tv);
      g.fillStyle = "#ffcf4a"; g.font = "26px system-ui, sans-serif"; g.fillText("★".repeat(n) + "☆".repeat(5 - n), cx, y + 2 * R + 70);
      g.fillStyle = "#8b97b8"; g.font = "24px system-ui, sans-serif"; g.fillText(money(p.salary), cx, y + 2 * R + 98);
      y += 236;
    }
  }
  await side(trade.aSends, 270); await side(trade.bSends, W - 270);

  g.fillStyle = "#8b97b8"; g.font = "24px system-ui, sans-serif";
  g.fillText("Sence kim kazandı? 👇", W / 2, H - 40);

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
  idle(reels.A); idle(reels.B);
  $("#spin").addEventListener("click", spin);
  $("#again").addEventListener("click", again);
  $("#download").addEventListener("click", downloadCard);
  document.querySelectorAll(".mode").forEach((b) => b.addEventListener("click", () => {
    mode = b.dataset.mode;
    document.querySelectorAll(".mode").forEach((x) => x.classList.toggle("active", x === b));
  }));
}
init();
