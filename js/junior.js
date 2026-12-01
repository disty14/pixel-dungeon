"use strict";

/* ============================================================
 * 【junior-blitz】小學 4–6 年級「45 秒極速無數字版」
 *   ─ 全程零阿拉伯數字：愛心 ❤、星級 ★、波次 ●○、時間＝像素條
 *   ─ 三元素卡（🔥💧🌿）＋⚡ 閃電光環（十字鄰域無差別升星，敵我共用）
 *   ─ 同色二合一（華容道滑動合體：★＋★ → ★★，最高 ★★★）
 *   ─ 屬性克制：🔥 火剋🌿 草、🌿 草剋💧 水、💧 水剋🔥 火
 *   ─ 敵方紫色元素卡（拿起）／怪物立繪（放下）；三波連續戰鬥、總時限 45 秒
 *   ─ 波間：像素雙門合上／展開全屏轉場
 *   本檔完全自包含：不依賴 main 分支其他 UI 模組，載入時零副作用。
 * ============================================================ */

const JR_SIZE = 5;
const JR_TIME_MS = 45000;      // 總時限 45 秒
const JR_HEARTS = 5;           // 玩家固定 ５ 顆愛心
const JR_MAX_STAR = 3;
const JR_SLIDE_MS = 280;       // 同色合體滑動時長

const JR_ELEM = {
  fire:  { icon: "🔥", name: "火", beats: "grass" },
  water: { icon: "💧", name: "水", beats: "fire" },
  grass: { icon: "🌿", name: "草", beats: "water" },
};
const JR_BOLT = "bolt";

/* 三波結構：①２隻單屬性（共２心）②３隻混合（共４心）③魔王＋護衛（共６心） */
const JR_WAVES = [
  { tag: "熱身", bytes: null, enemies: [
      { elem: "fire",  hearts: 1, r: 1, c: 1 },
      { elem: "grass", hearts: 1, r: 2, c: 3 } ] },
  { tag: "混戰", enemies: [
      { elem: "water", hearts: 1, r: 1, c: 0 },
      { elem: "fire",  hearts: 2, r: 1, c: 3 },
      { elem: "grass", hearts: 1, r: 2, c: 2 } ] },
  { tag: "魔王", enemies: [
      { elem: "grass", hearts: 3, boss: true, r: 1, c: 2 },
      { elem: "fire",  hearts: 2, r: 2, c: 1 },
      { elem: "water", hearts: 1, r: 2, c: 3 } ] },
];

const junior = {
  active: false,
  wave: 0,
  hearts: JR_HEARTS,
  board: [],
  enemies: [],
  hand: [],
  selected: -1,
  timeLeft: JR_TIME_MS,
  timerId: null,
  phase: "idle",   // idle｜plan｜resolving｜result
  busy: false,
};

/* ── 純邏輯（可直接單元測試）──────────────────────────────── */

function jrEmptyBoard() {
  return Array.from({ length: JR_SIZE }, () => Array(JR_SIZE).fill(null));
}

function jrElemBeats(a, b) {
  return !!(JR_ELEM[a] && JR_ELEM[a].beats === b);
}

// 同色合體：星級相加，上限 ★★★
function jrMergeStar(a, b) {
  return Math.min(JR_MAX_STAR, Math.max(0, a | 0) + Math.max(0, b | 0));
}

/* 屬性結算：回傳「敵方扣幾顆愛心」（０＝彈開無效）
 *   克制命中：扣我方星級數量（★→１、★★→２、★★★→３）
 *   同屬性平手：★ 互抵無效；★★ 以上壓制 ★ 扣 １
 *   被克制：完全無效 */
function jrRpsDamage(myElem, myStar, enemy) {
  const e = enemy || {};
  if (!JR_ELEM[myElem] || !JR_ELEM[e.elem]) return 0;
  const star = Math.max(1, myStar | 0);
  if (jrElemBeats(myElem, e.elem)) return star;
  if (myElem === e.elem) return star > Math.max(1, e.star | 0) ? 1 : 0;
  return 0;
}

// 敵方反擊：存活每隻扣１心；被 ⚡ 閃電光環強化到 ★★ 以上扣２心
function jrCounterHearts(enemy) {
  const e = enemy || {};
  const star = e.star != null ? (e.star | 0) : (e.hearts | 0);
  return (e.boosted && star >= 2) ? 2 : 1;
}

// 曼哈頓距離最近的敵人（同距離取列小、再行小）
function jrNearestEnemy(enemies, r, c) {
  let best = null, bestKey = null;
  for (const e of (enemies || [])) {
    if (!e || !e.alive) continue;
    const d = Math.abs(e.r - r) + Math.abs(e.c - c);
    const key = [d, e.r, e.c];
    if (!bestKey || key[0] < bestKey[0] ||
        (key[0] === bestKey[0] && (key[1] < bestKey[1] ||
        (key[1] === bestKey[1] && key[2] < bestKey[2])))) {
      best = e; bestKey = key;
    }
  }
  return best;
}

// ⚡ 閃電光環：十字相鄰的全部卡牌（含敵方紫卡）升１星
function jrBoltUpgrade(board, enemies) {
  const changed = [];
  for (let r = 0; r < JR_SIZE; r++) {
    for (let c = 0; c < JR_SIZE; c++) {
      const card = board[r] && board[r][c];
      if (!card || card.elem !== JR_BOLT) continue;
      for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const rr = r + dr, cc = c + dc;
        const tgt = board[rr] && board[rr][cc];
        if (tgt && tgt.elem !== JR_BOLT && tgt.star < JR_MAX_STAR) {
          tgt.star = jrMergeStar(tgt.star, 1);
          changed.push({ r: rr, c: cc, side: "player" });
        }
        const foe = (enemies || []).find(e => e.alive && e.r === rr && e.c === cc);
        if (foe && foe.star < JR_MAX_STAR) {
          foe.star = Math.min(JR_MAX_STAR, (foe.star | 0) + 1);
          foe.boosted = true;
          changed.push({ r: rr, c: cc, side: "enemy" });
        }
      }
    }
  }
  return changed;
}

// 找出十字相鄰的同色配對（不含 ⚡）
function jrMergePairs(board) {
  const pairs = [];
  const seen = new Set();
  for (let r = 0; r < JR_SIZE; r++) {
    for (let c = 0; c < JR_SIZE; c++) {
      const card = board[r] && board[r][c];
      if (!card || card.elem === JR_BOLT || !JR_ELEM[card.elem]) continue;
      for (const [dr, dc] of [[0, 1], [1, 0]]) {
        const rr = r + dr, cc = c + dc;
        const other = board[rr] && board[rr][cc];
        if (!other || other.elem !== card.elem) continue;
        const k1 = r + "," + c, k2 = rr + "," + cc;
        if (seen.has(k1) || seen.has(k2)) continue;
        seen.add(k1); seen.add(k2);
        pairs.push({ from: { r, c }, to: { r: rr, c: cc } });
      }
    }
  }
  return pairs;
}

/* ── 執行期（DOM）──────────────────────────────────────── */

function jrRoot() {
  return document.getElementById("junior-root");
}

function jrStars(n) {
  const k = Math.max(0, Math.min(JR_MAX_STAR, n | 0));
  return "★".repeat(k);
}

function jrHeartsHtml(n) {
  const k = Math.max(0, Math.min(JR_HEARTS, n | 0));
  return "❤".repeat(k) + "♡".repeat(JR_HEARTS - k);
}

function jrWavePips() {
  let s = "";
  for (let i = 0; i < JR_WAVES.length; i++) s += (i === junior.wave ? "●" : "○") + " ";
  return s.trim();
}

function startJunior() {
  const root = jrRoot();
  if (!root) return false;
  junior.active = true;
  junior.hearts = JR_HEARTS;
  junior.wave = 0;
  junior.timeLeft = JR_TIME_MS;
  junior.phase = "plan";
  junior.busy = false;
  root.classList.remove("jr-hidden");
  jrSetupWave();
  jrStartTimer();
  return true;
}

function jrSetupWave() {
  const cfg = JR_WAVES[junior.wave] || JR_WAVES[0];
  junior.board = jrEmptyBoard();
  junior.enemies = cfg.enemies.map((e, i) => ({
    id: "je" + i,
    elem: e.elem,
    hearts: e.hearts,
    star: e.hearts,
    maxHearts: e.hearts,
    boss: !!e.boss,
    boosted: false,
    alive: true,
    r: e.r, c: e.c,
  }));
  // 手牌：三元素＋⚡＋一張輪替元素
  const extra = ["fire", "water", "grass"][junior.wave % 3];
  junior.hand = [
    { elem: "fire", star: 1 },
    { elem: "water", star: 1 },
    { elem: "grass", star: 1 },
    { elem: JR_BOLT, star: 1 },
    { elem: extra, star: 1 },
  ];
  junior.selected = -1;
  junior.phase = "plan";
  jrRender();
}

function jrRender() {
  const root = jrRoot();
  if (!root) return;
  const heartsEl = root.querySelector(".jr-hearts");
  if (heartsEl) heartsEl.textContent = jrHeartsHtml(junior.hearts);
  const waveEl = root.querySelector(".jr-wave");
  if (waveEl) waveEl.textContent = jrWavePips();
  const fill = root.querySelector(".jr-time-fill");
  if (fill && fill.style) fill.style.width = Math.max(0, Math.min(100, junior.timeLeft / JR_TIME_MS * 100)) + "%";
  jrRenderBoard();
  jrRenderHand();
  const tip = root.querySelector(".jr-tip");
  if (tip) {
    tip.textContent = junior.phase === "resolving"
      ? "開打！看屬性剋制～"
      : (junior.selected >= 0 ? "點棋盤空格放牌" : "點手牌，再點棋盤格子");
  }
}

function jrCellHtml(r, c) {
  const card = junior.board[r] && junior.board[r][c];
  const foe = (junior.enemies || []).find(e => e.alive && e.r === r && e.c === c);
  let inner = "";
  let cls = "jr-cell";
  if (card) {
    const def = JR_ELEM[card.elem];
    cls += card.elem === JR_BOLT ? " jr-card jr-bolt" : " jr-card jr-" + card.elem;
    inner = `<span class="jr-icon">${card.elem === JR_BOLT ? "⚡" : def.icon}</span>` +
      `<span class="jr-stars">${jrStars(card.star)}</span>`;
  } else if (foe) {
    const def = JR_ELEM[foe.elem];
    cls += " jr-foe" + (foe.boss ? " jr-boss" : "");
    inner = juniorDown()
      ? `<span class="jr-fig">${foe.boss ? "🐉" : "👾"}</span><span class="jr-stars">${jrStars(foe.star)}</span>`
      : `<span class="jr-icon">${def.icon}</span><span class="jr-stars">${jrStars(foe.star)}</span>`;
  }
  return `<div class="${cls}" data-r="${r}" data-c="${c}">${inner}</div>`;
}

function juniorDown() {
  const root = jrRoot();
  return !!(root && root.classList.contains("jr-down"));
}

function jrRenderBoard() {
  const root = jrRoot();
  const boardEl = root && root.querySelector(".jr-board");
  if (!boardEl) return;
  let html = "";
  for (let r = 0; r < JR_SIZE; r++) {
    for (let c = 0; c < JR_SIZE; c++) html += jrCellHtml(r, c);
  }
  boardEl.innerHTML = html;
}

function jrRenderHand() {
  const root = jrRoot();
  const handEl = root && root.querySelector(".jr-hand");
  if (!handEl) return;
  handEl.innerHTML = junior.hand.map((card, i) => {
    const def = JR_ELEM[card.elem];
    const on = i === junior.selected ? " jr-picked" : "";
    return `<button class="jr-hand-card${on}" data-idx="${i}">` +
      `<span class="jr-icon">${card.elem === JR_BOLT ? "⚡" : def.icon}</span>` +
      `<span class="jr-stars">${jrStars(card.star)}</span></button>`;
  }).join("");
}

function jrSelectHand(idx) {
  if (junior.phase !== "plan" || junior.busy) return;
  junior.selected = (junior.selected === idx ? -1 : idx);
  jrRender();
}

function jrTapCell(r, c) {
  const root = jrRoot();
  if (junior.phase !== "plan" || junior.busy) return;
  const foe = (junior.enemies || []).find(e => e.alive && e.r === r && e.c === c);
  if (foe) return;   // 敵方格不可放
  const cur = junior.board[r] && junior.board[r][c];
  if (cur) {         // 收回手牌
    junior.board[r][c] = null;
    junior.hand.push(cur);
    jrRender();
    return;
  }
  if (junior.selected < 0) return;
  const card = junior.hand[junior.selected];
  if (!card) return;
  junior.board[r][c] = { elem: card.elem, star: card.star };
  junior.hand.splice(junior.selected, 1);
  junior.selected = -1;
  if (root && root.classList) root.classList.add("jr-snap");
  setTimeout(() => { if (root && root.classList) root.classList.remove("jr-snap"); }, 140);
  jrRender();
}

/* ⚡→同色合體→攻擊→反擊 的完整結算 */
async function jrConfirm() {
  if (junior.phase !== "plan" || junior.busy) return;
  const placed = junior.board.flat().filter(Boolean).length;
  const tip = jrRoot() && jrRoot().querySelector(".jr-tip");
  if (!placed) {
    if (tip) { tip.textContent = "先放一張卡上棋盤！"; }
    return;
  }
  junior.busy = true;
  junior.phase = "resolving";
  const root = jrRoot();
  if (root && root.classList) root.classList.add("jr-down");   // 放下棋盤：敵方紫卡→立繪
  jrRender();
  await jrSleep(260);

  // ① ⚡ 閃電光環：十字相鄰全部升星（敵我無差別）
  jrBoltUpgrade(junior.board, junior.enemies);
  jrRender();
  await jrSleep(240);

  // ② 同色滑動合體（華容道純平移）
  let guard = 0;
  while (guard++ < 12) {
    const pairs = jrMergePairs(junior.board);
    if (!pairs.length) break;
    const pair = pairs[0];
    await jrMergeSlide(pair.from, pair.to);
    const dst = junior.board[pair.to.r][pair.to.c];
    const src = junior.board[pair.from.r][pair.from.c];
    if (dst && src) {
      dst.star = jrMergeStar(src.star, dst.star);
      junior.board[pair.from.r][pair.from.c] = null;
    }
    jrRender();
    await jrSleep(120);
  }

  // ③ 玩家卡發射元素光球（曼哈頓最近目標）
  const cards = [];
  for (let r = 0; r < JR_SIZE; r++) {
    for (let c = 0; c < JR_SIZE; c++) {
      const card = junior.board[r][c];
      if (card && card.elem !== JR_BOLT) cards.push({ r, c, card });
    }
  }
  for (const { r, c, card } of cards) {
    const foe = jrNearestEnemy(junior.enemies, r, c);
    if (!foe) break;
    const dmg = jrRpsDamage(card.elem, card.star, foe);
    if (dmg > 0) {
      foe.hearts = Math.max(0, foe.hearts - dmg);
      foe.star = Math.max(0, foe.hearts);
      if (foe.hearts <= 0) foe.alive = false;
      jrHitFx(foe, "hit");
      if (typeof sfx !== "undefined" && sfx.play) sfx.play("fuse");
    } else {
      jrHitFx(foe, "bounce");
      if (typeof sfx !== "undefined" && sfx.play) sfx.play("block");
    }
    jrRender();
    await jrSleep(240);
  }

  // ④ 存活敵方反擊：每隻扣１心（被 ⚡ 強化到 ★★ 以上扣２心）
  const alive = (junior.enemies || []).filter(e => e.alive);
  for (const foe of alive) {
    junior.hearts = Math.max(0, junior.hearts - jrCounterHearts(foe));
    jrHitFx(foe, "counter");
    if (typeof sfx !== "undefined" && sfx.play) sfx.play("hurt");
    jrRender();
    await jrSleep(200);
  }

  // ⑤ 判定
  const remain = (junior.enemies || []).some(e => e.alive);
  if (!remain) {
    await jrWaveClear();
    return;
  }
  if (junior.hearts <= 0) {
    jrEnd(false);
    return;
  }
  junior.busy = false;
  junior.phase = "plan";
  if (root && root.classList) root.classList.remove("jr-down");
  jrRender();
}

async function jrWaveClear() {
  if (junior.wave >= JR_WAVES.length - 1) {
    jrEnd(true);
    return;
  }
  await jrDoors(async () => {
    junior.wave += 1;
    jrSetupWave();
    const root = jrRoot();
    if (root && root.classList) root.classList.remove("jr-down");
  });
  junior.busy = false;
  junior.phase = "plan";
  jrRender();
}

/* 同色合體滑動：fixed 替身卡牌從材料格滑到目標格（240~280ms 純平移） */
async function jrMergeSlide(from, to) {
  const root = jrRoot();
  const boardEl = root && root.querySelector(".jr-board");
  if (!boardEl) return;
  const fromEl = boardEl.querySelector(`[data-r="${from.r}"][data-c="${from.c}"]`);
  const toEl = boardEl.querySelector(`[data-r="${to.r}"][data-c="${to.c}"]`);
  const card = junior.board[from.r][from.c];
  if (!fromEl || !toEl || !card || !fromEl.getBoundingClientRect || !toEl.getBoundingClientRect) return;
  const a = fromEl.getBoundingClientRect();
  const b = toEl.getBoundingClientRect();
  const def = JR_ELEM[card.elem];
  const ghost = document.createElement("div");
  ghost.className = "jr-ghost jr-card jr-" + card.elem;
  ghost.innerHTML = `<span class="jr-icon">${def.icon}</span><span class="jr-stars">${jrStars(card.star)}</span>`;
  ghost.style.left = a.left + "px";
  ghost.style.top = a.top + "px";
  ghost.style.width = a.width + "px";
  ghost.style.height = a.height + "px";
  document.body.appendChild(ghost);
  const dx = b.left + b.width / 2 - (a.left + a.width / 2);
  const dy = b.top + b.height / 2 - (a.top + a.height / 2);
  void ghost.offsetWidth;   // 強制 reflow：起始位置生效
  ghost.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
  if (typeof sfx !== "undefined" && sfx.play) sfx.play("place");
  await jrSleep(JR_SLIDE_MS);
  if (ghost.remove) ghost.remove();
}

function jrHitFx(foe, kind) {
  const root = jrRoot();
  const boardEl = root && root.querySelector(".jr-board");
  if (!boardEl) return;
  const el = boardEl.querySelector(`[data-r="${foe.r}"][data-c="${foe.c}"]`);
  if (!el || !el.classList) return;
  el.classList.add(kind === "bounce" ? "jr-bounce" : (kind === "counter" ? "jr-hurt" : "jr-hit"));
  setTimeout(() => { if (el.classList) el.classList.remove("jr-bounce", "jr-hurt", "jr-hit"); }, 340);
}

/* 像素雙門轉場（合上 → 中點 → 展開） */
async function jrDoors(onMid) {
  const root = jrRoot();
  const doors = root && root.querySelector(".jr-doors");
  if (!doors) { if (onMid) await onMid(); return; }
  doors.classList.remove("jr-hidden");
  doors.classList.add("jr-closing");
  await jrSleep(240);
  if (onMid) await onMid();
  doors.classList.remove("jr-closing");
  doors.classList.add("jr-opening");
  await jrSleep(260);
  doors.classList.remove("jr-opening");
  doors.classList.add("jr-hidden");
}

function jrStartTimer() {
  if (junior.timerId) clearInterval(junior.timerId);
  junior.timerId = setInterval(() => {
    if (!junior.active || junior.phase === "result") return;
    if (junior.phase === "resolving") return;   // 結算演出期間不倒扣
    junior.timeLeft = Math.max(0, junior.timeLeft - 100);
    const root = jrRoot();
    const fill = root && root.querySelector(".jr-time-fill");
    if (fill && fill.style) fill.style.width = (junior.timeLeft / JR_TIME_MS * 100) + "%";
    if (junior.timeLeft <= 0) {
      if (junior.timerId) clearInterval(junior.timerId);
      junior.timerId = null;
      jrEnd(false);
    }
  }, 100);
}

function jrEnd(win) {
  junior.phase = "result";
  junior.win = !!win;
  if (junior.timerId) clearInterval(junior.timerId);
  junior.timerId = null;
  const root = jrRoot();
  const box = root && root.querySelector(".jr-result");
  if (box) {
    box.classList.remove("jr-hidden");
    box.innerHTML =
      `<div class="jr-result-icon">${win ? "🏆" : "💨"}</div>` +
      `<div class="jr-result-hearts">${jrHeartsHtml(junior.hearts)}</div>` +
      `<div class="jr-result-pips">${jrWavePips()}</div>` +
      `<button class="jr-again">再玩一次</button>`;
    const again = box.querySelector(".jr-again");
    if (again && again.addEventListener) {
      again.addEventListener("click", () => {
        box.classList.add("jr-hidden");
        startJunior();
      });
    }
  }
  if (typeof sfx !== "undefined" && sfx.play) sfx.play(win ? "victory" : "defeat");
}

function jrSleep(ms) {
  return new Promise(res => setTimeout(res, ms));
}

/* 事件綁定（DOM 就緒才綁；載入時零副作用） */
function jrBindEvents() {
  const root = jrRoot();
  if (!root || !root.addEventListener) return;
  root.addEventListener("click", (e) => {
    const t = e.target;
    if (!t || !t.closest) return;
    const handCard = t.closest(".jr-hand-card");
    if (handCard) {
      jrSelectHand(Number(handCard.getAttribute("data-idx")));
      return;
    }
    const cell = t.closest(".jr-cell");
    if (cell) {
      jrTapCell(Number(cell.getAttribute("data-r")), Number(cell.getAttribute("data-c")));
      return;
    }
    if (t.closest(".jr-confirm")) { jrConfirm(); return; }
  });
}

if (typeof document !== "undefined") {
  if (document.readyState && document.readyState !== "loading") jrBindEvents();
  else if (document.addEventListener) document.addEventListener("DOMContentLoaded", jrBindEvents);
}
