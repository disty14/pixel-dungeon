"use strict";


/* ============================================================
 * 【戰鬥特效層】衝擊波、光束、閃電、匯聚、血滴、錯誤抖動
 * 全部只是 DOM 疊層，不參與任何數值結算
 * ============================================================ */
// 各機制卡的主題色（rgb 片段）
const FX_COLORS = {
  berserk: "214,37,61",     // 狂暴：紅
  boost: "47,136,196",      // 增幅：藍
  chain: "47,136,196",      // 連鎖：藍
  peak: "47,136,196",       // 頂尖：藍
  corrode: "214,37,61",     // 侵蝕：暗紅
  rowboost: "47,136,196",  // 戰列強化：藍
  colossus: "214,37,61",   // 巨像：紅
  bolt: "47,136,196",      // 雷擊：淡藍
  sacrifice: "214,37,61",   // 獻祭：血紅
  parity: "214,37,61",     // 奇偶共鳴：紅
  crosshair: "47,136,196",  // 十字狙擊：藍
  lone_wolf: "47,136,196",  // 孤狼：藍
  devourer: "214,37,61",    // 吞噬者：暗紅
  overclock: "214,37,61",   // 過載：紅
  altar: "47,136,196",      // 聖光祭壇：藍
  railgun: "47,136,196",    // 軌道砲：藍
  synergy_bridge: "47,136,196", // 雙生連結：藍
};

function fxColor(mech) {
  return FX_COLORS[mech] || "214,37,61";
}

function fxBoard() {
  return document.getElementById("board");
}

// 元素中心點（棋盤格子是 #board 的子元素，offsetLeft/Top 即棋盤內座標）
function fxCenter(el) {
  const w = (el && el.offsetWidth) || 40;
  const h = (el && el.offsetHeight) || 40;
  return { x: (el.offsetLeft || 0) + w / 2, y: (el.offsetTop || 0) + h / 2 };
}

// 方形的像素衝擊波（從機制卡中心往外擴散）
function shockwave(el, mech, size) {
  const host = fxBoard();
  if (!host || !host.appendChild || !el) return;
  const c = fxCenter(el);
  const rgb = fxColor(mech);
  const wave = document.createElement("div");
  wave.className = "fx-wave";
  wave.style.left = c.x + "px";
  wave.style.top = c.y + "px";
  wave.style.setProperty("--wave-color", `rgba(${rgb},.9)`);
  wave.style.setProperty("--wave-fill", `rgba(${rgb},.16)`);
  wave.style.setProperty("--wave-size", (size || 170) + "px");
  host.appendChild(wave);
  setTimeout(() => { if (wave.remove) wave.remove(); }, 520);
}

// 貫穿光束：橫向（整列）／縱向（整行）
// 位置取格子中心（+0.5 格），以前貼在格線上一整條會偏半格
function beam(r, c, dir, mech) {
  const host = fxBoard();
  if (!host || !host.appendChild) return;
  const b = document.createElement("div");
  b.className = dir === "col" ? "fx-beam-v" : "fx-beam-h";
  b.style.setProperty("--beam-color", `rgba(${fxColor(mech)},.9)`);
  if (dir === "col") {
    b.style.left = ((c + 0.5) * 100 / CONFIG.gridSize) + "%";
  } else {
    b.style.top = ((r + 0.5) * 100 / CONFIG.gridSize) + "%";
  }
  host.appendChild(b);
  setTimeout(() => { if (b.remove) b.remove(); }, 560);
}

/* ============================================================
 * 【能量球齊射】多顆球同時出發、依序落地
 *   shots: [{ el, label, large }]
 *   opts:  { duration, stagger, speed, onLand(i) }
 *   回傳 Promise：最後一顆落地後 resolve
 *   舊版是一顆一顆 await（每顆 300ms），六張卡就要 2.6 秒 → 現在並行、錯開 55ms
 * ============================================================ */
function orbBarrage(shots, targetEl, opts) {
  const o = opts || {};
  const list = (shots || []).filter(s => s && s.el && typeof s.el.getBoundingClientRect === "function");
  if (!list.length || !targetEl || typeof targetEl.getBoundingClientRect !== "function") {
    return Promise.resolve(0);
  }
  if (!document.body || !document.body.appendChild) return Promise.resolve(0);
  const tb = targetEl.getBoundingClientRect();
  if (!tb || (!tb.width && !tb.height)) return Promise.resolve(0);

  const speed = o.speed == null ? 1 : o.speed;
  const dur = Math.max(1, Math.round((o.duration || 300) * speed));
  const gap = Math.max(0, Math.round((o.stagger == null ? 55 : o.stagger) * speed));
  const ex = tb.left + tb.width / 2, ey = tb.top + tb.height / 2;

  return new Promise(resolve => {
    let pending = 0, landed = 0, done = false;
    const finish = () => { if (done) return; done = true; resolve(landed); };
    list.forEach((s, i) => {
      const a = s.el.getBoundingClientRect();
      if (!a || (!a.width && !a.height)) return;
      const sx = a.left + a.width / 2, sy = a.top + a.height / 2;
      const orb = document.createElement("div");
      orb.className = "energy-orb" + (s.large ? " large" : "");
      if (s.label != null) {
        const num = document.createElement("span");
        num.className = "orb-num";
        num.textContent = s.label;
        orb.appendChild(num);
      }
      orb.style.left = sx + "px";
      orb.style.top = sy + "px";
      orb.style.transitionDuration = dur + "ms, " + dur + "ms";
      document.body.appendChild(orb);
      pending++;
      const startAt = 8 + i * gap;
      setTimeout(() => {
        orb.style.transform = `translate(calc(-50% + ${ex - sx}px), calc(-50% + ${ey - sy}px)) scale(1.6)`;
        orb.style.opacity = "0.15";
      }, startAt);
      setTimeout(() => {
        if (orb.remove) orb.remove();
        landed++;
        pending--;
        if (o.onLand) { try { o.onLand(i); } catch (e) { /* 特效不影響結算 */ } }
        if (pending <= 0) finish();
      }, startAt + dur);
    });
    if (pending === 0) finish();
    // 保險：計時器被瀏覽器節流時也要收尾，不能卡住結算
    setTimeout(finish, 40 + list.length * gap + dur + 500);
  });
}

// 命中爆點：怪物頭像上炸開一圈像素方框（齊射只在最後一顆或大顆時觸發）
function fxImpact(el, mech) {
  if (!el || !document.body || !document.body.appendChild) return;
  if (typeof el.getBoundingClientRect !== "function") return;
  const a = el.getBoundingClientRect();
  if (!a || (!a.width && !a.height)) return;
  const ring = document.createElement("div");
  ring.className = "fx-impact";
  ring.style.left = (a.left + a.width / 2) + "px";
  ring.style.top = (a.top + a.height / 2) + "px";
  ring.style.setProperty("--hit-color", `rgba(${fxColor(mech || "berserk")},.9)`);
  document.body.appendChild(ring);
  setTimeout(() => { if (ring.remove) ring.remove(); }, 340);
}

// 白屏閃爍（雷擊那類瞬發傷害）
function screenFlash() {
  if (!document.body || !document.body.appendChild) return;
  const f = document.createElement("div");
  f.className = "fx-flash";
  document.body.appendChild(f);
  setTimeout(() => { if (f.remove) f.remove(); }, 320);
}

// 鋸齒狀閃電：從棋盤格打到怪物頭像
function lightningStrike(fromEl, toEl, mech) {
  if (!fromEl || !toEl || !document.body || !document.body.appendChild) return;
  if (!fromEl.getBoundingClientRect || !toEl.getBoundingClientRect) return;
  const a = fromEl.getBoundingClientRect();
  const b = toEl.getBoundingClientRect();
  if (!a || !b || (!a.width && !b.width)) return;
  const x1 = a.left + a.width / 2, y1 = a.top + a.height / 2;
  const x2 = b.left + b.width / 2, y2 = b.top + b.height / 2;
  const seg = 6;
  let d = `M ${x1.toFixed(1)} ${y1.toFixed(1)}`;
  for (let i = 1; i <= seg; i++) {
    const t = i / seg;
    const jx = i === seg ? 0 : (Math.random() - 0.5) * 38;
    const jy = i === seg ? 0 : (Math.random() - 0.5) * 22;
    d += ` L ${(x1 + (x2 - x1) * t + jx).toFixed(1)} ${(y1 + (y2 - y1) * t + jy).toFixed(1)}`;
  }
  const w = (typeof window !== "undefined" && window.innerWidth) || 1280;
  const h = (typeof window !== "undefined" && window.innerHeight) || 900;
  const rgb = fxColor(mech || "bolt");
  const wrap = document.createElement("div");
  wrap.className = "fx-lightning";
  wrap.innerHTML =
    `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">` +
    `<path d="${d}" stroke="rgba(${rgb},.85)" stroke-width="7" fill="none"/>` +
    `<path d="${d}" stroke="#ffffff" stroke-width="2" fill="none"/></svg>`;
  document.body.appendChild(wrap);
  screenFlash();
  setTimeout(() => { if (wrap.remove) wrap.remove(); }, 380);
}

// 吸血：怪物頭像飛回玩家頭像的血色光點
function bloodOrbs(fromEl, toEl, count) {
  if (!fromEl || !toEl || !document.body || !document.body.appendChild) return;
  if (!fromEl.getBoundingClientRect || !toEl.getBoundingClientRect) return;
  const a = fromEl.getBoundingClientRect();
  const b = toEl.getBoundingClientRect();
  if (!a || !b) return;
  const n = count || 4;
  const sx = a.left + a.width / 2, sy = a.top + a.height / 2;
  const tx = b.left + b.width / 2, ty = b.top + b.height / 2;
  for (let i = 0; i < n; i++) {
    const orb = document.createElement("div");
    orb.className = "blood-orb";
    orb.style.left = sx + "px";
    orb.style.top = sy + "px";
    orb.style.transition = "transform .46s ease-out, opacity .3s linear";
    document.body.appendChild(orb);
    const dx = tx - sx + (Math.random() - 0.5) * 46;
    const dy = ty - sy + (Math.random() - 0.5) * 34;
    setTimeout(() => {
      orb.style.transform = `translate(${(dx * 0.5).toFixed(1)}px, ${(dy * 0.3 - 28).toFixed(1)}px) scale(1.15)`;
    }, 10 + i * 20);
    setTimeout(() => {
      orb.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) scale(.65)`;
      orb.style.opacity = "0";
    }, 150 + i * 30);
    setTimeout(() => { if (orb.remove) orb.remove(); }, 760);
  }
}

// 怪物被擊破：頭像位置炸出一圈像素碎片（掛 body、fixed，不受棋盤傾角影響）
function monsterDeathPixels(el, count) {
  if (!el || !document.body || !document.body.appendChild) return;
  if (typeof el.getBoundingClientRect !== "function") return;
  const a = el.getBoundingClientRect();
  if (!a || (!a.width && !a.height)) return;   // 舞台沒顯示（出牌鏡頭）就不噴碎片
  const n = count || 18;
  const colors = ["#d6253d", "#e0364f", "#0b4375", "#2f88c4", "#7db8e0", "#8fb6d6"];
  const cx = a.left + a.width / 2, cy = a.top + a.height / 2;
  for (let i = 0; i < n; i++) {
    const p = document.createElement("div");
    p.className = "death-px";
    const sz = 4 + rand(5);
    p.style.width = sz + "px";
    p.style.height = sz + "px";
    p.style.background = colors[rand(colors.length)];
    p.style.left = cx + "px";
    p.style.top = cy + "px";
    p.style.opacity = "1";
    document.body.appendChild(p);
    const dx = (Math.random() - 0.5) * 150;
    const dy = -20 - Math.random() * 80;
    setTimeout(() => {
      p.style.transform = "translate(calc(-50% + " + dx.toFixed(0) + "px), calc(-50% + " +
        (dy + 60).toFixed(0) + "px)) rotate(" + (Math.random() * 180 - 90).toFixed(0) + "deg) scale(.6)";
      p.style.opacity = "0";
    }, 20 + Math.random() * 80);
    setTimeout(() => { if (p.remove) p.remove(); }, 900);
  }
}

// 放置失敗的紅色抖動
function errorShake(el) {
  if (!el || !el.classList) return;
  el.classList.remove("shake-error");
  void el.offsetWidth;
  el.classList.add("shake-error");
  setTimeout(() => { if (el.classList) el.classList.remove("shake-error"); }, 460);
}

// 浮動數字的量級分級（<20 普通、20~49 重擊、>=50 暴擊）
function damageTier(text) {
  const n = Math.abs(parseFloat(String(text).replace(/[^0-9.]/g, "")));
  if (!isFinite(n)) return "";
  if (n >= 50) return "big-blast";
  if (n >= 20) return "big-hit";
  return "";
}

/* ============================================================
 * 【牌組畫面特效】熔合光環、勝利彩帶（純 DOM 疊層）
 * ============================================================ */
// 熔合成功：在畫面中央炸開一圈金色光環（掛 body，fixed 置中，不受清單捲動影響）
function fxMergeBurst(host) {
  if (!document.body || !document.body.appendChild) return;
  const ring = document.createElement("div");
  ring.className = "fx-merge-ring";
  document.body.appendChild(ring);
  setTimeout(() => { if (ring.remove) ring.remove(); }, 620);
}

// 共用提示框（#tipbox）：掛 body，不受 #app 縮放影響，跟隨滑鼠
(function ensureTipbox() {
  if (typeof document === "undefined" || !document.body || !document.body.appendChild) return;
  if (document.getElementById("tipbox")) return;
  const b = document.createElement("div");
  b.id = "tipbox";
  document.body.appendChild(b);
})();

// 滑鼠移動：更新 #tipbox 內容與位置（游標貼近頂部時自動翻到下方）
if (typeof document !== "undefined" && document.addEventListener) {
  let tipTarget = null;
  document.addEventListener("mousemove", (e) => {
    const box = document.getElementById("tipbox");
    if (!box) return;
    const t = e.target && e.target.closest ? e.target.closest("[data-desc]") : null;
    if (t !== tipTarget) {
      tipTarget = t;
      box.textContent = t ? (t.getAttribute("data-desc") || "") : "";
      box.style.opacity = t ? "1" : "0";
    }
    if (t) {
      const below = e.clientY < 140;   // 游標貼近視窗頂部 → 顯示在下方
      box.style.left = e.clientX + "px";
      box.style.top = below ? (e.clientY + 18) + "px" : e.clientY + "px";
      box.style.transform = below ? "translate(-50%, 0)" : "translate(-50%, calc(-100% - 14px))";
    }
  });
}

// 勝利彩帶：獎勵畫面從天而降的像素方塊
function victoryConfetti(count) {
  if (!document.body || !document.body.appendChild) return;
  const n = count || 28;
  const colors = ["#d6253d", "#0b4375", "#2f88c4", "#7db8e0", "#e0364f", "#a9c6e2"];
  for (let i = 0; i < n; i++) {
    const p = document.createElement("div");
    p.className = "confetti";
    p.style.left = (Math.random() * 100) + "vw";
    p.style.background = colors[rand(colors.length)];
    p.style.animationDelay = (Math.random() * 0.6) + "s";
    p.style.animationDuration = (1.7 + Math.random() * 1.3) + "s";
    const sz = 6 + rand(6);
    p.style.width = sz + "px";
    p.style.height = sz + "px";
    document.body.appendChild(p);
    setTimeout(() => { if (p.remove) p.remove(); }, 4000);
  }
}

/* ============================================================
 * 【像素溶解轉場】黑方塊隨機填滿畫面 → 切換 → 隨機消失露出新畫面
 * 16×9 網格，每格延遲遞增，蓋滿約 0.8 秒、揭露約 0.8 秒
 * ============================================================ */
let pxWipeBusy = false;
function pixelTransition(midAction) {
  if (!document.body || !document.body.appendChild) { if (midAction) midAction(); return; }
  if (pxWipeBusy) { if (midAction) midAction(); return; }   // 動畫播放中：直接切換，不重播
  pxWipeBusy = true;
  const cols = 16, rows = 9;
  const overlay = document.createElement("div");
  overlay.className = "fx-px-wipe";
  overlay.style.cssText = "position:fixed;inset:0;z-index:850;pointer-events:none;display:grid;" +
    "grid-template-columns:repeat(" + cols + ",1fr);grid-template-rows:repeat(" + rows + ",1fr);";
  const squares = [];
  for (let i = 0; i < cols * rows; i++) {
    const sq = document.createElement("div");
    sq.className = "fx-px-sq";
    sq.style.opacity = "0";
    sq.style.transition = "opacity .14s ease-in-out";
    overlay.appendChild(sq);
    squares.push(sq);
  }
  document.body.appendChild(overlay);
  const FILL = 5;   // 每格延遲 ms（蓋滿約 0.8 秒）
  const order = shuffle(squares.map((_, i) => i));
  order.forEach((idx, k) => {
    setTimeout(() => { squares[idx].style.opacity = "1"; }, k * FILL);
  });
  const coverTime = order.length * FILL + 160;
  setTimeout(() => {
    if (midAction) midAction();   // 全遮住時切換畫面
    // 揭露：隨機順序讓方塊消失
    shuffle(squares.map((_, i) => i)).forEach((idx, k) => {
      setTimeout(() => { squares[idx].style.opacity = "0"; }, k * FILL);
    });
    setTimeout(() => {
      if (overlay.remove) overlay.remove();
      pxWipeBusy = false;
    }, coverTime + 120);
  }, coverTime);
}

/* ============================================================
 * 【回合彈窗】每回合開始時中央彈出「回合 N」
 *   純視覺：pointer-events: none，900ms 後自動收起，不影響出牌
 *   重複呼叫會重播動畫（連續短回合也不會卡住）
 * ============================================================ */
const ROUND_BANNER_MS = 900;   // 與 CSS 的 rbFade 長度一致
let roundBannerEl = null;
let roundBannerNumEl = null;
let roundBannerTimer = null;

function ensureRoundBanner() {
  if (roundBannerEl) return roundBannerEl;
  if (!document.body || !document.body.appendChild) return null;
  // 已有節點就沿用（重開一局也不會累積），沒有才建
  let wrap = document.getElementById ? document.getElementById("round-banner") : null;
  if (!wrap) {
    wrap = document.createElement("div");
    wrap.id = "round-banner";
  }
  wrap.className = "round-banner";
  document.body.appendChild(wrap);
  const box = document.createElement("div");
  box.className = "rb-box";
  const cap = document.createElement("p");
  cap.className = "rb-cap";
  cap.textContent = "ROUND";
  const main = document.createElement("p");
  main.className = "rb-main";
  const unit = document.createElement("span");
  unit.className = "rb-unit";
  unit.textContent = "回合";
  const num = document.createElement("span");
  num.className = "rb-num";
  num.textContent = "1";
  main.appendChild(num);
  main.appendChild(unit);
  box.appendChild(cap);
  box.appendChild(main);
  wrap.appendChild(box);
  roundBannerEl = wrap;
  roundBannerNumEl = num;
  return wrap;
}

function showRoundBanner(n) {
  const wrap = ensureRoundBanner();
  if (!wrap || !wrap.classList) return;
  const round = Math.max(1, Math.round(Number(n) || 1));
  if (roundBannerNumEl) roundBannerNumEl.textContent = String(round);
  if (wrap.setAttribute) {
    wrap.setAttribute("role", "status");
    wrap.setAttribute("aria-label", "第 " + round + " 回合");
  }
  // 重播：先收掉再強制 reflow，第二次以後才會有動畫
  wrap.classList.remove("show");
  if (typeof wrap.offsetWidth === "number") void wrap.offsetWidth;
  wrap.classList.add("show");
  if (typeof sfx !== "undefined" && sfx.play) sfx.play("round");
  if (roundBannerTimer) clearTimeout(roundBannerTimer);
  roundBannerTimer = setTimeout(() => {
    roundBannerTimer = null;
    if (wrap.classList) wrap.classList.remove("show");
  }, ROUND_BANNER_MS);
}