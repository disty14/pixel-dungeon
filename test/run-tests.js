/* ============================================================
 * run-tests.js — 無瀏覽器環境下的整合測試
 * 用法：node test/run-tests.js
 * 做法：以 vm 建立一個共享 context，依 index.html 順序載入所有遊戲腳本，
 *      搭配最小假 DOM（document/window），然後對遊戲邏輯做斷言。
 * ============================================================ */
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "..");

/* ---------- 最小假 DOM ---------- */
function makeEl(tag) {
  const el = {
    tagName: tag || "div",
    children: [],
    attributes: {},
    listeners: {},
    className: "",
    disabled: false,
    onclick: null,
    parent: null,
    offsetWidth: 100,
    offsetHeight: 100,
    offsetLeft: 0,
    offsetTop: 0,
    scrollTop: 0,
    scrollHeight: 0,
    _html: "",
    _text: "",
  };
  el.classList = {
    _s: new Set(),
    add(...cs) { cs.forEach(c => this._s.add(c)); },
    remove(...cs) { cs.forEach(c => this._s.delete(c)); },
    toggle(c, force) {
      const want = force === undefined ? !this._s.has(c) : !!force;
      if (want) this._s.add(c); else this._s.delete(c);
      return want;
    },
    contains(c) { return this._s.has(c); },
  };
  el.style = { setProperty() {} };
  Object.defineProperty(el, "innerHTML", {
    get() { return this._html; },
    set(v) {
      this._html = String(v);
      // 模擬瀏覽器：設為非空字串時至少有一個子元素（cardHtml 等回傳單一根 div）
      this.children = this._html === "" ? [] : [makeEl("div")];
    },
  });
  Object.defineProperty(el, "textContent", {
    get() { return this._text; },
    set(v) { this._text = String(v); },
  });
  Object.defineProperty(el, "firstChild", {
    get() { return this.children[0] || null; },
  });
  el.appendChild = (c) => { el.children.push(c); c.parent = el; return c; };
  el.remove = () => {
    if (el.parent) {
      const i = el.parent.children.indexOf(el);
      if (i >= 0) el.parent.children.splice(i, 1);
    }
  };
  el.setAttribute = (k, v) => { el.attributes[k] = String(v); };
  el.getAttribute = (k) => el.attributes[k];
  el.addEventListener = (t, f) => { (el.listeners[t] = el.listeners[t] || []).push(f); };
  el.dispatch = (t, e) => {
    (el.listeners[t] || []).forEach(f => f(e || { preventDefault() {} }));
    if (t === "click" && typeof el.onclick === "function") el.onclick(e || { preventDefault() {} });
  };
  el.closest = () => null;
  el.querySelector = () => null;
  el.querySelectorAll = () => [];
  el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 10, height: 10 });
  el.setPointerCapture = () => {};
  return el;
}

const byId = {};
const documentStub = {
  documentElement: makeEl("html"),   // applyFontScale() 會把 data-font-size／--font-scale 寫在這裡
  getElementById(id) { return byId[id] || (byId[id] = makeEl("div#" + id)); },
  createElement(tag) { return makeEl(tag); },
  addEventListener() {},
  querySelector() { return makeEl("div.q"); },
  querySelectorAll() { return []; },
  elementFromPoint() { return null; },
  body: makeEl("body"),
};
const windowStub = { innerWidth: 1280, innerHeight: 900, addEventListener() {} };

/* ---------- 建立 context 並依序載入腳本 ---------- */
const ctx = vm.createContext({
  console,
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  document: documentStub,
  window: windowStub,
  __test: { byId, makeEl },
});

const FILES = [
  "js/icons.js", "js/config.js", "js/state.js", "js/audio.js", "js/options.js",
  "js/lang-en.js", "js/i18n.js", "js/cards.js", "js/map.js",
  "js/battle.js", "js/drag.js", "js/fx.js", "js/battle-ui.js",
  "js/battle-flow.js", "js/tutorial.js", "js/screens.js", "js/main.js",
];
for (const f of FILES) {
  const code = fs.readFileSync(path.join(ROOT, f), "utf8");
  vm.runInContext(code, ctx, { filename: f });
}

/* ---------- 測試本體（在遊戲 context 內執行） ---------- */
const TEST_CODE = `
(async () => {
  const T = __test;
  const results = [];
  const ok = (name, cond) => { results.push([!!cond, name]); };
  const eq = (name, a, b) => ok(name + "（實際 " + JSON.stringify(a) + "）", JSON.stringify(a) === JSON.stringify(b));
  const sleepMs = (ms) => new Promise(r => setTimeout(r, ms));
  // 等背景結算動畫跑完（前一區段的攻擊流程可能還在跑，會改動棋盤／手牌）
  const settleAll = async (ms = 3000) => {
    const t0 = Date.now();
    while (battle.animating && Date.now() - t0 < ms) await sleepMs(40);
    await sleepMs(20);
  };
  // 擊破演出在測試裡不需要真的等 720ms
  CONFIG.animDeathMs = 1;

  /* ===== 1. 開局（主畫面 → 點開始 → 教學關卡 → 地圖） ===== */
  ok("啟動時主畫面 active", document.getElementById("screen-title").classList.contains("active"));
  ok("啟動時地圖不 active", !document.getElementById("screen-map").classList.contains("active"));
  const deckBefore = run.deck.length;
  T.byId["title-start-btn"].dispatch("click");
  await sleepMs(200);
  ok("點開始後進入教學戰鬥", document.getElementById("screen-battle").classList.contains("active"));
  ok("教學狀態開啟", tutorial.active === true && battle.tutorial === true);
  finishTutorial();
  await sleepMs(200);
  ok("跳過／完成教學後地圖 active", document.getElementById("screen-map").classList.contains("active"));
  ok("點開始後主畫面不 active", !document.getElementById("screen-title").classList.contains("active"));
  eq("教學結束後還原正式牌組", run.deck.length, deckBefore);
  eq("教學不影響金幣", run.gold, 0);
  eq("地圖 5 層", run.map.length, CONFIG.mapLayout.length);
  eq("初始可走節點數 = 第 0 層數", run.reachable.length, run.map[0].length);
  eq("初始行動值滿", run.act, run.maxAct);

  /* ===== 2. 新圖示 ===== */
  ok("pxSvg(remove) 有 svg", pxSvg("remove").indexOf("<svg") === 0);
  ok("pxSvg(merge) 有 svg", pxSvg("merge").indexOf("<svg") === 0);
  ok("吉祥物燈燈有像素圖", pxSvg("mascot").indexOf("<svg") === 0 && pxSvg("mascot").indexOf("<rect") > 0);

  /* ===== 3. 升級 ===== */
  {
    const c = run.deck[0];
    const min0 = c.min, max0 = c.max, lv0 = c.level || 0;
    upgradeCard(c);
    eq("升級：等級 +1", c.level, lv0 + 1);
    eq("升級：數字卡 min +2", c.min, min0 + 2);
    eq("升級：數字卡 max +2", c.max, max0 + 2);
  }

  /* ===== 4. 融合規則：同卡 ★+1 與配方 ===== */
  {
    // 同卡（同名同類）→ ★+1
    const a = makeCard({ type: "number", min: 1, max: 6 });
    const b = makeCard({ type: "number", min: 1, max: 6 });
    const up = findMerge(a, b);
    ok("同卡融合成功", up.ok && up.kind === "upgrade");
    eq("同卡融合等級 +1", up.card.level, 1);
    eq("同卡融合 min +2", up.card.min, 3);
    eq("同卡融合 max +2", up.card.max, 8);

    // 同種機制卡／道具卡 → ★+1（以較高等級 +1）
    const me1 = makeCard({ type: "mech", mech: "berserk", level: 1 });
    const me2 = makeCard({ type: "mech", mech: "berserk" });
    eq("同種機制卡 ★+1", findMerge(me1, me2).card.level, 2);
    eq("同種道具卡 ★+1", findMerge(
      makeCard({ type: "func", func: "heal", level: 2 }),
      makeCard({ type: "func", func: "heal" })).card.level, 3);

    // 配方：1~6 ＋ 2~8 → 精準骰 4~8
    const p = findMerge(a, makeCard({ type: "number", min: 2, max: 8 }));
    ok("數字骰配方命中", p.ok && p.kind === "recipe");
    eq("配方產物特性 precise", p.card.dice, "precise");
    eq("配方產物 min", p.card.min, 4);
    eq("配方產物 max", p.card.max, 8);

    // 配方：狂暴 ＋ 增幅 → 戰列強化
    const q = findMerge(
      makeCard({ type: "mech", mech: "berserk" }),
      makeCard({ type: "mech", mech: "boost" }));
    eq("機制卡配方產物 rowboost", q.card.mech, "rowboost");

    // 奇蹟配方：雙子 ＋ 連鎖 → 永動機核心（20 金）
    const w = findMerge(
      makeCard({ type: "number", min: 1, max: 4, dice: "twin" }),
      makeCard({ type: "mech", mech: "chain" }));
    ok("奇蹟配方命中", w.ok);
    eq("奇蹟產物 perpetual_core", w.card.mech, "perpetual_core");
    eq("奇蹟代價 20 金", w.cost.gold, 20);

    // 雙向配方：破防 ＋ 格擋 → 絕對反擊
    const f = findMerge(
      makeCard({ type: "func", func: "expose" }),
      makeCard({ type: "func", func: "block" }));
    eq("功能卡雙向配方", f.card.func, "absolute_counter");

    // 非法融合：不同類型且無配方
    ok("跨類型不可融合", mergeCardPair(a, me1) === null);

    // 通用融合：同類型無配方 → 取較強的一張升 ★1
    const genN = findMerge(
      makeCard({ type: "number", min: 1, max: 6 }),
      makeCard({ type: "number", min: 7, max: 9 }));
    ok("同類型數字卡一定有融合結果", genN.ok && genN.kind === "generic");
    eq("通用融合取較強骰的上限", genN.card.max, 11);     // 7~9 升 ★1 → 9~11
    eq("通用融合取較強骰的下限", genN.card.min, 9);
    eq("通用融合等級 +1", genN.card.level, 1);

    const genM = findMerge(
      makeCard({ type: "mech", mech: "peak" }),
      makeCard({ type: "mech", mech: "crosshair", level: 2 }));
    ok("同類型機制卡一定有融合結果", genM.ok && genM.kind === "generic");
    eq("通用融合保留較高等級的機制卡", genM.card.mech, "crosshair");
    eq("通用融合機制卡等級 +1", genM.card.level, 3);

    const genF = findMerge(
      makeCard({ type: "func", func: "heal" }),
      makeCard({ type: "func", func: "block" }));
    ok("同類型功能卡一定有融合結果", genF.ok && genF.kind === "generic");
    eq("通用融合同等級時保留先選的卡", genF.card.func, "heal");

    // 性質測試：全部卡片（卡池＋定義表＋融合產物）的同類型組合都能融合（不會有死路）
    {
      const cards = CARD_POOL.map(tpl => makeCard({ ...tpl }));
      Object.keys(MECHANISMS).forEach(k => cards.push(makeCard({ type: "mech", mech: k })));
      Object.keys(FUNC_CARDS).forEach(k => cards.push(makeCard({ type: "func", func: k })));
      FUSION_RECIPES.forEach(r => {
        if (r.out.type === "number") cards.push(makeCard({ ...r.out }));
      });
      const dead = [];
      for (let i = 0; i < cards.length; i++) {
        for (let j = i + 1; j < cards.length; j++) {
          if (cards[i].type !== cards[j].type) continue;
          if (!findMerge(cards[i], cards[j]).ok) {
            dead.push(cardName(cards[i]) + "＋" + cardName(cards[j]));
          }
        }
      }
      ok("全部同類型組合都可融合（" + dead.slice(0, 3).join("、") + "）", dead.length === 0);
    }

    // 配方表完整性：所有材料與產物都必須存在於對應定義表
    const bad = [];
    const check = (m, where) => {
      if (!m) { bad.push(where + ": 空材料"); return; }
      if (m.type === "mech" && !MECHANISMS[m.mech]) bad.push(where + ": 機制卡 " + m.mech);
      if (m.type === "func" && !FUNC_CARDS[m.func]) bad.push(where + ": 功能卡 " + m.func);
      if (m.type === "number" && m.dice && !DICE_TRAITS[m.dice]) bad.push(where + ": 骰特性 " + m.dice);
    };
    FUSION_RECIPES.forEach((r, i) => {
      check(r.a, "配方" + i + " 材料A");
      check(r.b, "配方" + i + " 材料B");
      check(r.out, "配方" + i + " 產物");
    });
    ok("配方表無不存在的卡（" + bad.join("；") + "）", bad.length === 0);

    // 無限迴圈：雙生連結 ＋ 雙子骰（跨界材料）
    const inf = findMerge(
      makeCard({ type: "mech", mech: "synergy_bridge" }),
      makeCard({ type: "number", min: 1, max: 4, dice: "twin" }));
    ok("無限迴圈配方可合成", inf.ok && inf.card.mech === "infinite_loop");
  }

  /* ===== 4b. 融合產物卡效果（calculateDamage） ===== */
  {
    const num = (v, dice) => makeCard({ type: "number", min: v, max: v, value: v, dice });
    const mech = (m, level) => makeCard({ type: "mech", mech: m, level: level || 0 });
    const putMech = (bd, m, r, c) => {
      const card = mech(m);
      shapeCells(card, r, c).forEach(p => { bd[p.r][p.c] = card; });
      return card;
    };
    const val = (r, rr, cc) => r.numbers.find(n => n.r === rr && n.c === cc).value;

    // 全域增幅塔：十字鄰格 +8、斜角 +4
    {
      const bd = newBoard();
      putMech(bd, "amp_tower", 1, 1);
      bd[1][2] = num(10);
      bd[0][0] = num(10);
      const r = calculateDamage(bd);
      eq("全域增幅塔：十字 +8", val(r, 1, 2), 18);
      eq("全域增幅塔：斜角 +4", val(r, 0, 0), 14);
    }
    // 雷暴矩陣：周圍每張數字 +8
    {
      const bd = newBoard();
      putMech(bd, "storm_matrix", 0, 0);
      bd[1][1] = num(5);
      eq("雷暴矩陣：額外 +8", calculateDamage(bd).bonus, 8);
    }
    // 完美同步：左右相加 → 周圍全部同步
    {
      const bd = newBoard();
      putMech(bd, "perfect_sync", 1, 1);   // 佔 (1,1)(1,2)
      bd[1][0] = num(5);
      bd[1][3] = num(7);
      bd[0][0] = num(2);
      const r = calculateDamage(bd);
      eq("完美同步：左卡同步為總和", val(r, 1, 0), 12);
      eq("完美同步：右卡同步為總和", val(r, 1, 3), 12);
      eq("完美同步：周圍同步", val(r, 0, 0), 12);
    }
    // 虛空裂隙：×2.5 並產生臨時卡
    {
      const bd = newBoard();
      putMech(bd, "void_rift", 1, 1);
      bd[1][2] = num(4);
      const r = calculateDamage(bd);
      eq("虛空裂隙：×2.5", val(r, 1, 2), 10);
      eq("虛空裂隙：產生臨時卡", r.tempCards.length, 1);
    }
    // 殲星艦砲：橫列／直行 +8，交點 ×2
    {
      const bd = newBoard();
      putMech(bd, "star_cannon", 1, 1);    // 佔 2×2 (1,1)-(2,2)
      bd[1][3] = num(10);                  // 交點（同列、緊鄰）→ (10+8)*2 = 36
      bd[0][0] = num(10);                  // 不在橫列／直行 → 不受影響
      const r = calculateDamage(bd);
      eq("殲星艦砲：交點 → (10+8)×2", val(r, 1, 3), 36);
      eq("殲星艦砲：範圍外不受影響", val(r, 0, 0), 10);
    }
    // 泰坦神像：×3.5 並獲得等量護盾
    {
      const bd = newBoard();
      putMech(bd, "titan", 0, 0);          // 佔 2×2
      bd[2][2] = num(4);
      const r = calculateDamage(bd);
      eq("泰坦神像：×3.5", val(r, 2, 2), 14);
      eq("泰坦神像：等量護盾", r.shield, 14);
    }
    // 天罰落雷：25 + 場上機制卡數 ×5
    {
      const bd = newBoard();
      putMech(bd, "heaven_bolt", 0, 0);
      putMech(bd, "boost", 3, 3);
      bd[2][2] = num(1);
      const r = calculateDamage(bd);
      eq("天罰落雷：25 + 2 機制卡 ×5", r.bonus, 35);
    }
    // 絕對秩序：奇數歸正再 ×2.8
    {
      const bd = newBoard();
      putMech(bd, "absolute_order", 1, 1);
      bd[1][2] = num(5);                   // 5 → 6 → 16.8 → 17
      const r = calculateDamage(bd);
      eq("絕對秩序：奇數歸正後乘算", val(r, 1, 2), Math.round(6 * 2.8));
    }
    // 暗殺星：正十字僅 1 張時 +10 再 ×3
    {
      const bd = newBoard();
      putMech(bd, "assassin_star", 1, 1);
      bd[1][2] = num(4);
      eq("暗殺星：單核 +10 再 ×3", val(calculateDamage(bd), 1, 2), 42);
      const bd2 = newBoard();
      putMech(bd2, "assassin_star", 1, 1);
      bd2[1][2] = num(4);
      bd2[1][0] = num(4);
      eq("暗殺星：多核無效", val(calculateDamage(bd2), 1, 2), 4);
    }
    // 深淵魔口：吞噬上下雙倍基礎傷害
    {
      const bd = newBoard();
      putMech(bd, "abyss_maw", 1, 1);
      bd[0][1] = num(3);
      bd[2][1] = num(5);
      const r = calculateDamage(bd);
      eq("深淵魔口：吞噬兩張", r.devour.length, 2);
      ok("深淵魔口：雙倍標記", r.devour.every(d => d.double === true));
    }
    // 超頻核心：×2.8 且不產生冷卻
    {
      const bd = newBoard();
      putMech(bd, "overclock_core", 1, 1);
      bd[1][2] = num(5);
      const r = calculateDamage(bd);
      eq("超頻核心：×2.8", val(r, 1, 2), 14);
      eq("超頻核心：無冷卻副作用", r.chill.length, 0);
    }
    // 神聖壁壘：100% 轉護盾、不限位置
    {
      const bd = newBoard();
      const card = putMech(bd, "holy_bastion", 0, 1);
      bd[2][0] = num(10);
      bd[2][3] = num(6);
      const r = calculateDamage(bd);
      eq("神聖壁壘：100% 護盾", r.shield, 16);
      ok("神聖壁壘：無中心限制", !MECHANISMS.holy_bastion.req);
    }
    // 電磁軌道陣：直行滿 ×2.5
    {
      const bd = newBoard();
      putMech(bd, "rail_array", 0, 0);     // 1×3 直行
      bd[3][0] = num(1);
      const r = calculateDamage(bd);
      ok("電磁軌道陣：直行未滿 +10", r.bonus >= 10);
    }
    // 無限迴圈：左右合併並複製總和臨時卡
    {
      const bd = newBoard();
      putMech(bd, "infinite_loop", 1, 1);
      bd[1][0] = num(3);
      bd[1][3] = num(4);
      const r = calculateDamage(bd);
      eq("無限迴圈：左右合併", val(r, 1, 0), 7);
      eq("無限迴圈：複製總和臨時卡", r.tempCards.length, 1);
      eq("無限迴圈：臨時卡數值", r.tempCards[0].value, 7);
    }
    // 永動連鎖核心：周圍每張 +6
    {
      const bd = newBoard();
      putMech(bd, "perpetual_core", 1, 1);
      bd[1][2] = num(2);
      bd[0][0] = num(2);
      eq("永動連鎖核心：每張 +6", calculateDamage(bd).bonus, 12);
    }
    // 黃金聖像：80% 護盾
    {
      const bd = newBoard();
      putMech(bd, "golden_idol", 0, 0);
      bd[2][2] = num(10);
      eq("黃金聖像：80% 護盾", calculateDamage(bd).shield, 8);
    }
    // 噬魂死神：吞噬 + 標記永久生命比例
    {
      const bd = newBoard();
      putMech(bd, "soul_scythe", 1, 1);
      bd[2][1] = num(4);
      const r = calculateDamage(bd);
      eq("噬魂死神：吞噬下卡", r.devour.length, 1);
      eq("噬魂死神：生命比例標記", r.soulStealMax, 0.25);
    }
    // 新骰被動
    eq("混沌巨骰：奇數減半", calculateDamage((() => { const b = newBoard(); b[0][0] = num(7, "chaos_giant"); return b; })()).numbers[0].value, 3);
    eq("混沌巨骰：偶數 ×1.5", calculateDamage((() => { const b = newBoard(); b[0][0] = num(8, "chaos_giant"); return b; })()).numbers[0].value, 12);
    eq("幸運雙數骰：必定 ×1.5", calculateDamage((() => { const b = newBoard(); b[0][0] = num(6, "lucky_even"); return b; })()).numbers[0].value, 9);
    {
      const bd = newBoard();
      bd[1][1] = num(5, "supernova");
      bd[1][2] = num(4);
      eq("超新星骰：濺射周圍", val(calculateDamage(bd), 1, 2), 9);
    }
  }

  /* ===== 4c. 奇蹟配方代價檢查（金幣） ===== */
  {
    newRun();
    run.deck = [
      makeCard({ type: "number", min: 1, max: 4, dice: "twin" }),
      makeCard({ type: "mech", mech: "chain" }),
    ];
    run.deckScreenMode = "rest-merge";
    run.gold = 5;
    deckPickIndex = -1;
    deckCardClick(0);
    deckCardClick(1);
    ok("熔合預覽面板出現（金幣不足）", mergePreviewEl != null);
    const note0 = mergePreviewEl.children.find(c => c.className === "mp-note");
    ok("預覽面板列出 20 金幣代價", note0 != null && note0.textContent.indexOf("20 金幣") >= 0);
    const btns0 = mergePreviewEl.children.find(c => c.className === "mp-btns");
    const ok0 = btns0.children.find(c => c.id === "merge-ok-btn");
    ok("金幣不足確認鈕禁用", ok0 != null && ok0.disabled === true);
    if (ok0 && ok0.onclick) ok0.onclick();   // 禁用狀態按了也不該熔
    eq("金幣不足牌組不變", run.deck.length, 2);
    // 金幣足夠 → 扣款並融合
    run.gold = 50;
    deckPickIndex = -1;
    deckCardClick(0);
    deckCardClick(1);
    const btns2 = mergePreviewEl.children.find(c => c.className === "mp-btns");
    const okBtn2 = btns2.children.find(c => c.id === "merge-ok-btn");
    ok("代價配方確認鈕可按", okBtn2 != null && !okBtn2.disabled);
    if (okBtn2 && okBtn2.onclick) okBtn2.onclick();
    eq("奇蹟配方扣 20 金幣", run.gold, 30);
    eq("融合成功牌組剩 1 張", run.deck.length, 1);
    eq("產物為永動連鎖核心", run.deck[0].mech, "perpetual_core");
    await sleepMs(800);
    newRun();   // 還原 9 張起始牌組，供後續商店測試使用
  }

  /* ===== 4d. 超級道具效果（useItem） ===== */
  {
    battle.items = [
      makeCard({ type: "func", func: "absolute_counter" }),
      makeCard({ type: "func", func: "life_drain" }),
      makeCard({ type: "func", func: "orbital_beacon" }),
      makeCard({ type: "func", func: "time_rewind" }),
      makeCard({ type: "func", func: "alchemy_compass" }),
      makeCard({ type: "func", func: "midas_touch" }),
    ];
    battle.itemUsesLeft = 99;
    battle.animating = false;
    battle.gameOver = false;
    battle.board = newBoard();
    battle.board[0][0] = makeCard({ type: "number", min: 1, max: 6, value: 3 });
    battle.hand = [];
    battle.discardPile = [];
    run.act = 10;

    useItem(0);   // 絕對反擊
    ok("絕對反擊：抵擋＋反彈", battle.roundBlock === true && battle.roundReflect === true);
    useItem(0);   // 生命汲取
    eq("生命汲取：回復 15 行動值", run.act, 25);
    ok("生命汲取：吸血＋溢出護盾", battle.roundLifesteal === true && battle.roundShieldOverflow === true);
    useItem(0);   // 軌道打擊信標
    eq("軌道信標：全場數字 +8", battle.board[0][0].value, 11);
    ok("軌道信標：機制全棋盤判定", battle.warpActive === true);

    // 時間回溯：重抽全部手牌並抽滿
    battle.hand = [makeCard({ type: "number", min: 1, max: 6, value: 2 })];
    battle.drawPile = Array.from({ length: 8 }, () => makeCard({ type: "number", min: 1, max: 6, value: 1 }));
    useItem(0);
    eq("時間回溯：手牌抽滿", battle.hand.length, currentHandSize());
    ok("時間回溯：道具次數無上限", battle.itemUsesLeft >= 5);

    // 煉金羅盤：手牌重擲為最大值並換金幣
    battle.hand = [
      makeCard({ type: "number", min: 1, max: 6, value: 2 }),
      makeCard({ type: "number", min: 2, max: 8, value: 3 }),
    ];
    const gold0 = run.gold;
    useItem(0);
    eq("煉金羅盤：手牌變最大值", battle.hand[0].value, 6);
    eq("煉金羅盤：金幣 = 總點數 ×2", run.gold, gold0 + (6 + 8) * 2);

    // 點石成金：移除最低點數字卡 + 40 金 + 10 HP
    battle.hand = [
      makeCard({ type: "number", min: 1, max: 6, value: 2 }),
      makeCard({ type: "number", min: 1, max: 6, value: 5 }),
    ];
    const gold1 = run.gold, hp1 = run.act;
    useItem(0);
    eq("點石成金：移除最低點卡", battle.hand.length, 1);
    eq("點石成金：金幣 +40", run.gold, gold1 + 40);
    eq("點石成金：回復 10 行動值", run.act, Math.min(run.maxAct, hp1 + 10));
    newRun();
  }

  /* ===== 5. 商店上架 ===== */
  run.gold = 500;
  openShop();
  {
    const kinds = shopStock.map(i => i.kind);
    eq("商店卡牌 3 張", kinds.filter(k => k === "card").length, 3);
    ok("商店有 upgrade", kinds.indexOf("upgrade") >= 0);
    ok("商店有 heal", kinds.indexOf("heal") >= 0);
    ok("商店有 remove", kinds.indexOf("remove") >= 0);
    ok("商店有 merge", kinds.indexOf("merge") >= 0);
    eq("刪牌價格 = CONFIG", shopStock.find(i => i.kind === "remove").price, CONFIG.shopRemovePrice);
    eq("熔合價格 = CONFIG", shopStock.find(i => i.kind === "merge").price, CONFIG.shopMergePrice);
    ok("商店畫面已渲染 8 個商品（3 卡 + 5 服務，含 ★+2 直升）", T.byId["shop-items"].children.length === 8);
  }

  /* ===== 6. 購買刪牌服務 → 取消退款 ===== */
  {
    const ri = shopStock.findIndex(i => i.kind === "remove");
    const price = shopStock[ri].price;
    const goldBefore = run.gold;
    const deckLen = run.deck.length;
    buyShopItem(ri, null);
    eq("買刪牌服務扣款", run.gold, goldBefore - price);
    eq("進入 shop-remove 模式", run.deckScreenMode, "shop-remove");
    eq("選卡前牌組不變", run.deck.length, deckLen);
    eq("記下 pendingShopItem", run.pendingShopItem, ri);
    // 按取消 → 退款回商店
    T.byId["deck-cancel-btn"].dispatch("click");
    eq("取消後退款", run.gold, goldBefore);
    eq("取消後模式清空", run.deckScreenMode, null);
    ok("取消後刪牌商品仍在", shopStock.some(i => i.kind === "remove"));
  }

  /* ===== 7. 商店刪牌流程（雙擊確認） ===== */
  {
    const ri = shopStock.findIndex(i => i.kind === "remove");
    buyShopItem(ri, null);
    const deckLen = run.deck.length;
    deckCardClick(0);
    eq("第一次點擊不刪牌", run.deck.length, deckLen);
    eq("第一次點擊記下選取", deckPickIndex, 0);
    ok("第一次點擊有提示訊息", T.byId["deck-msg"].textContent.length > 0);
    deckCardClick(0);
    eq("第二次點擊刪除該卡", run.deck.length, deckLen - 1);
    await sleepMs(600);
    // 刪牌彈出「失去卡牌」全屏彈窗：確認後才完成牌組動作
    ok("刪牌後彈出失去卡牌彈窗",
      !document.getElementById("card-popup").classList.contains("hidden"));
    T.byId["card-popup-btn"].dispatch("click");
    eq("刪牌完成後模式清空", run.deckScreenMode, null);
    ok("刪牌完成後商品移出商店", !shopStock.some(i => i.kind === "remove"));
  }

  /* ===== 8. 商店熔合流程 + 非法熔合 ===== */
  {
    run.gold = 500;
    run.deck = [
      makeCard({ type: "number", min: 1, max: 6 }),
      makeCard({ type: "number", min: 2, max: 8 }),
      makeCard({ type: "mech", mech: "berserk" }),
      makeCard({ type: "func", func: "block" }),
    ];
    openShopRefresh();
    const mi = shopStock.findIndex(i => i.kind === "merge");
    buyShopItem(mi, null);
    eq("進入 shop-merge 模式", run.deckScreenMode, "shop-merge");
    // 先試非法：數字卡 + 機制卡
    deckCardClick(0);
    deckCardClick(2);
    ok("非法熔合有錯誤訊息", T.byId["deck-msg"].textContent.indexOf("無法熔合") >= 0);
    eq("非法熔合牌組不變", run.deck.length, 4);
    // 合法配方：1~6 + 2~8 → 精準骰 4~8（v1.3.2 起先開熔合預覽面板）
    deckPickIndex = -1;
    deckCardClick(0);
    deckCardClick(1);
    ok("熔合預覽面板出現", mergePreviewEl != null);
    const btns = mergePreviewEl.children.find(c => c.className === "mp-btns");
    const okBtn = btns.children.find(c => c.id === "merge-ok-btn");
    ok("熔合確認按鈕存在", okBtn != null);
    if (okBtn && okBtn.onclick) okBtn.onclick();
    eq("熔合後少一張", run.deck.length, 3);
    const merged = run.deck[run.deck.length - 1];
    eq("熔合產物精準骰", merged.dice, "precise");
    eq("熔合產物 min", merged.min, 4);
    eq("熔合產物 max", merged.max, 8);
    await sleepMs(800);
    eq("熔合完成後模式清空", run.deckScreenMode, null);
    ok("熔合完成後商品移出商店", !shopStock.some(i => i.kind === "merge"));
  }

  /* ===== 9. 休息點行動點 ===== */
  {
    newRun();
    run.gold = 100;
    run.layer = 0; run.nodeIndex = 0;   // 模擬站在某個節點上
    openRest();
    eq("進入休息點行動點 = 2", run.restActionsLeft, 2);
    ok("休息點畫面顯示行動點資訊", T.byId["rest-ap"] != null);
    ok("休息點已移除治療按鈕", T.byId["rest-heal-btn"] == null);
    ok("休息點有升級按鈕 handler", typeof T.byId["rest-upgrade-btn"].onclick === "function");
    ok("休息點有刪牌按鈕 handler", typeof T.byId["rest-remove-btn"].onclick === "function");
    ok("休息點有熔合按鈕 handler", typeof T.byId["rest-merge-btn"].onclick === "function");
    ok("休息點有出發按鈕 handler", typeof T.byId["rest-depart-btn"].onclick === "function");
    eq("牌組 8 張時刪牌可用", T.byId["rest-remove-btn"].disabled, false);

    // 熔合：點兩張卡後，透過動態確認列執行
    T.byId["rest-merge-btn"].onclick();
    eq("熔合前進入 rest-merge", run.deckScreenMode, "rest-merge");
    const nums = run.deck.map((c, i) => ({ c, i })).filter(x => x.c.type === "number");
    const lenBefore = run.deck.length;
    deckCardClick(nums[0].i);
    deckCardClick(nums[1].i);
    // v1.3.2 起熔合走預覽面板：按「確定熔合」執行
    ok("熔合預覽面板出現", mergePreviewEl != null);
    const rbtns = mergePreviewEl.children.find(c => c.className === "mp-btns");
    const okBtn = rbtns.children.find(c => c.id === "merge-ok-btn");
    ok("熔合確認按鈕存在", okBtn != null);
    if (okBtn && okBtn.onclick) okBtn.onclick();
    eq("熔合成功後牌組少一張", run.deck.length, lenBefore - 1);
    await sleepMs(800);
    eq("熔合消耗 1 行動點", run.restActionsLeft, 1);
    await sleepMs(1600);
    eq("熔合完成模式清空", run.deckScreenMode, null);
    ok("熔合完成後回到休息點畫面", document.getElementById("screen-rest").classList.contains("active"));

    // 行動點用完：所有行動按鈕禁用
    run.restActionsLeft = 0;
    renderRest();
    ok("行動點用完升級禁用", T.byId["rest-upgrade-btn"].disabled === true);
    ok("行動點用完刪牌禁用", T.byId["rest-remove-btn"].disabled === true);
    ok("行動點用完熔合禁用", T.byId["rest-merge-btn"].disabled === true);

    // 出發按鈕：結束節點回地圖（等像素溶解轉場蓋幕完成）
    T.byId["rest-depart-btn"].onclick();
    await sleepMs(1200);
    ok("出發後回到地圖畫面", T.byId["screen-map"].classList.contains("active"));
    ok("出發後有新的可走路線", run.reachable.length > 0);

    // 休息點刪牌（免費）
    openRest();
    T.byId["rest-remove-btn"].onclick();
    eq("休息點刪牌進入 rest-remove", run.deckScreenMode, "rest-remove");
    const len2 = run.deck.length;
    deckCardClick(0);
    eq("休息點刪牌第一次不刪", run.deck.length, len2);
    deckCardClick(0);
    eq("休息點刪牌第二次刪除", run.deck.length, len2 - 1);
    await sleepMs(600);
    eq("休息點刪牌完成模式清空", run.deckScreenMode, null);

    // 牌組太小時休息點刪牌禁用
    run.deck = run.deck.slice(0, CONFIG.minDeckSize);
    openRest();
    eq("牌組只剩保底張數時刪牌禁用", T.byId["rest-remove-btn"].disabled, true);
  }

  /* ===== 10. 服務可用性 ===== */
  eq("serviceAvailable: 刪牌在保底張數不可用", serviceAvailable("remove"), false);
  run.deck.push(makeCard({ type: "number", min: 1, max: 6 }));
  eq("serviceAvailable: 刪牌在保底+1可用", serviceAvailable("remove"), true);
  eq("serviceAvailable: 熔合至少 2 張", serviceAvailable("merge"), true);
  run.deck = run.deck.slice(0, 1);
  eq("serviceAvailable: 只剩 1 張時熔合不可用", serviceAvailable("merge"), false);
  newRun();

  /* ===== 11. 放置規則 canPlaceAt ===== */
  {
    battle.board = newBoard();
    // 清掉前面戰鬥留下的怪物機制（時鐘守衛上限／凍結格都會影響放置判定）
    battle.monsterType = "slime";
    battle.placedThisRound = 0;
    battle.frozenCells = new Set();
    const col = makeCard({ type: "mech", mech: "colossus" });
    ok("巨像旁邊無數字卡不可放", !canPlaceAt(col, 0, 0).ok);
    battle.board[2][2] = { type: "number", value: 3, uid: 9001 };
    ok("巨像旁邊有數字卡可放", canPlaceAt(col, 0, 0).ok);
    ok("巨像超出邊界不可放", !canPlaceAt(col, 3, 3).ok);
    const bolt = makeCard({ type: "mech", mech: "bolt" });
    battle.board = newBoard();
    battle.board[0][0] = bolt;
    // v1.3.2 雷擊改「機制卡共鳴」：不再每場限 1 次，第二張也能放
    ok("雷擊不再每場限 1 次（可再放一張）", canPlaceAt(makeCard({ type: "mech", mech: "bolt" }), 1, 1).ok);
  }

  /* ===== 12. 傷害結算 ===== */
  {
    battle.board = newBoard();
    const nc = makeCard({ type: "number", min: 5, max: 5 });
    nc.value = 5;
    battle.board[0][0] = nc;
    eq("單張數字卡傷害 = 數值", calculateDamage(battle.board, {}).total, 5);
    battle.board[0][1] = makeCard({ type: "mech", mech: "berserk" });
    eq("狂暴使相鄰數字翻倍", calculateDamage(battle.board, {}).total, 10);
  }

  /* ===== 13. 完整戰鬥冒煙測試 ===== */
  {
    CONFIG.animStepMs = 1; CONFIG.animHitMs = 1;
    await settleAll();
    startBattle("normal");
    battle.frozenCells = new Set();   // 隨機到冰霜法師時 (0,0) 可能被凍結，這裡只想驗流程
    ok("戰鬥啟動", battle.active === true);
    eq("抽手牌 6 張", battle.hand.filter(c => c.type !== "curse").length, CONFIG.handSize);
    ok("怪物有血量", battle.monsterHp > 0);
    // 放一張數字卡到棋盤再攻擊
    const ni = battle.hand.findIndex(c => c.type === "number");
    if (ni >= 0) {
      battle.selectedHandIndex = ni;
      placeOnCell(0, 0);
      eq("放上棋盤", battle.board[0][0] != null, true);
    }
    let threw = null;
    try { await confirmAttack(); } catch (e) { threw = e; }
    ok("確認攻擊流程無例外" + (threw ? "：" + threw.message : ""), !threw);
    eq("回合數前進", battle.round >= 1, true);
  }

  /* ===== 14. HUD / 重開 ===== */
  {
    updateHud();
    ok("HUD HP 已更新", T.byId["hud-hp"].textContent.indexOf("/") >= 0);
    newRun();
    eq("newRun 重置牌組", run.deck.length, 9);   // v1.3.0 開局加雙子骰 → 9 張
    eq("newRun 重置金幣", run.gold, 0);
  }

  /* ===== 15. 結算動畫：不設總時長上限 ===== */
  {
    // 動畫參數壓到最小：這一段只驗「沒有時長上限、整段都會演完」，不驗真實秒數
    CONFIG.animStepMs = 1;
    CONFIG.animHitMs = 1;
    startBattle("normal");
    battle.monsterHp = 99999; battle.monsterMaxHp = 99999;
    run.act = 9999; run.maxAct = 9999;
    // 重棋盤：6 張數字卡 + 6 張機制卡
    battle.board = newBoard();
    const nums = [
      makeCard({ type: "number", min: 5, max: 14 }), makeCard({ type: "number", min: 4, max: 10 }),
      makeCard({ type: "number", min: 3, max: 12 }), makeCard({ type: "number", min: 2, max: 8 }),
      makeCard({ type: "number", min: 1, max: 6 }), makeCard({ type: "number", min: 3, max: 9 }),
    ];
    nums.forEach((c, i) => {
      c.value = c.min + 1;
      battle.board[Math.floor(i / 4)][i % 4] = c;
    });
    const mechs = ["berserk", "chain", "boost", "peak", "corrode", "parity"];
    mechs.forEach((mk, i) => {
      const cell = [2, i % 4];
      if (!battle.board[cell[0]][cell[1]]) battle.board[cell[0]][cell[1]] = makeCard({ type: "mech", mech: mk });
    });
    const result = calculateDamage(battle.board, { warp: false, warpAdd: 0 });
    const hpBefore = battle.monsterHp;
    ok("結算時長上限已移除（沒有預算／截止時間／壓縮倍率）",
      typeof estimateSettleMs === "undefined" && typeof animDeadline === "undefined" &&
      typeof animSpeed === "undefined" && typeof ANIM_BUDGET_MS === "undefined");
    battle.animating = false;
    await playAttackAnimation(result);
    ok("重棋盤結算完整演完（傷害全部落地，沒有被截斷）", battle.monsterHp < hpBefore);
    ok("結算結束後解除動畫鎖", battle.animating === false);
  }

  /* ===== 16. 過場動畫開關 ===== */
  {
    eq("預設關閉過場動畫", CONFIG.screenTransition, false);
    activateScreen("map");
    showScreen("shop");
    ok("關閉轉場：立即切到商店", document.getElementById("screen-shop").classList.contains("active"));
    ok("關閉轉場：地圖不再 active", !document.getElementById("screen-map").classList.contains("active"));
    // 開回轉場：切換要等像素溶解蓋幕完成
    CONFIG.screenTransition = true;
    showScreen("map");
    ok("開啟轉場：蓋幕期間畫面尚未切換", !document.getElementById("screen-map").classList.contains("active"));
    await sleepMs(1200);
    ok("開啟轉場：蓋幕完成後切換", document.getElementById("screen-map").classList.contains("active"));
    CONFIG.screenTransition = false;
    activateScreen("map");
  }

  /* ===== 17. 怪物種類機制 ===== */
  {
    const TRAITS = ["none", "frost", "curse", "gargoyle", "warden", "swarm", "poison", "void"];
    const keys = Object.keys(MONSTER_TYPES);
    ok("怪物種類 >= 8", keys.length >= 8);
    ok("每個怪物都有合法機制", keys.every(k => TRAITS.indexOf(MONSTER_TYPES[k].trait) >= 0));
    ok("每個怪物都有 hpMul", keys.every(k => typeof MONSTER_TYPES[k].hpMul === "number"));
    ok("normal 池非空", MONSTER_POOLS.normal.length > 0);
    ok("elite 池非空", MONSTER_POOLS.elite.length > 0);
    ok("boss 池非空", MONSTER_POOLS.boss.length > 0);
    ok("池內的種類都有定義", ["normal", "elite", "boss"].every(p =>
      MONSTER_POOLS[p].every(k => !!MONSTER_TYPES[k])));

    newRun();
    startBattle("normal");
    const probe = makeCard({ type: "number", min: 1, max: 6 });
    probe.value = 3;
    battle.board = newBoard();   // 清空棋盤：避免前一場殘留的結算動畫改動格子，造成誤判
    battle.frozenCells = new Set();

    // 冰霜法師：凍結格不能放卡
    battle.monsterType = "frost";
    battle.frozenCells = new Set(["1,2"]);
    ok("冰霜：凍結格不能放卡", !canPlaceAt(probe, 1, 2).ok);
    ok("冰霜：其他格可以放卡", canPlaceAt(probe, 0, 0).ok);
    battle.frozenCells = new Set();
    applyMonsterRoundStart();
    eq("冰霜：回合開始凍結 1 格", battle.frozenCells.size, 1);

    // 時鐘守衛：每回合最多 3 張
    await settleAll();
    battle.board = newBoard();
    battle.monsterType = "warden";
    battle.frozenCells = new Set();   // 冰霜法師剛凍結的格子會讓這裡隨機失敗
    battle.placedThisRound = 3;
    ok("時鐘守衛：第 4 張放不下", !canPlaceAt(probe, 0, 0).ok);
    eq("時鐘守衛上限 3 張", monsterCardLimit(), 3);
    battle.placedThisRound = 2;
    const probe2 = canPlaceAt(probe, 0, 0);
    ok("時鐘守衛：第 3 張可以放（" + probe2.msg + "）", probe2.ok);
    applyMonsterRoundStart();
    eq("時鐘守衛：回合開始重置放置計數", battle.placedThisRound, 0);

    // 時鐘守衛：放滿 3 張後收回手牌 → 退還放置次數 → 可以重新打出去
    battle.board = newBoard();
    battle.frozenCells = new Set();
    battle.placedThisRound = 0;
    battle.placedThisRoundUids = new Set();
    const wCards = [0, 1, 2].map(() => {
      const c = makeCard({ type: "number", min: 1, max: 6 });
      c.value = 3;
      return c;
    });
    wCards.forEach((c, i) => placeCardAt(c, 0, i));
    eq("時鐘守衛：放滿 3 張", battle.placedThisRound, 3);
    ok("時鐘守衛：滿 3 張後第 4 張放不下", !canPlaceAt(probe, 1, 0).ok);
    onDropHand({ from: "board", r: 0, c: 1 });   // 拖回手牌
    eq("時鐘守衛：收回手牌退還放置次數", battle.placedThisRound, 2);
    ok("時鐘守衛：收回後可以重新打出", canPlaceAt(wCards[1], 1, 1).ok);
    placeCardAt(wCards[1], 1, 1);
    eq("時鐘守衛：重新放回後計數恢復", battle.placedThisRound, 3);
    removeFromCell(0, 2);   // 點擊收回 wCards[2]（另一條收回路徑）
    eq("時鐘守衛：點擊收回同樣退還次數", battle.placedThisRound, 2);
    ok("時鐘守衛：點擊收回的卡也可以重打", canPlaceAt(wCards[2], 2, 2).ok);
    placeCardAt(wCards[2], 2, 2);
    eq("時鐘守衛：計數回到 3", battle.placedThisRound, 3);
    // 跨回合：前回合放的卡收回「不」退還次數（否則撿舊卡重放可無限刷新上限）
    applyMonsterRoundStart();
    eq("時鐘守衛：新回合計數歸零", battle.placedThisRound, 0);
    placeCardAt(probe, 3, 0);
    eq("時鐘守衛：本回合放第 1 張", battle.placedThisRound, 1);
    onDropHand({ from: "board", r: 0, c: 0 });   // wCards[0] 是前回合放的
    eq("時鐘守衛：收回前回合的卡不退還次數", battle.placedThisRound, 1);
    ok("時鐘守衛：收回的舊卡重放一樣占用次數", canPlaceAt(wCards[0], 3, 3).ok);

    // 石像鬼 / 蜂群：trait 對應
    battle.monsterType = "gargoyle";
    eq("石像鬼 trait", monsterTrait(), "gargoyle");
    battle.monsterType = "swarm";
    eq("蜂群 trait", monsterTrait(), "swarm");

    // 劇毒：回合開始扣 3 HP（無視格擋與護盾）
    battle.monsterType = "poison";
    run.act = 20; battle.shield = 50; battle.roundBlock = true;
    battle.hand = []; battle.discardPile = []; battle.drawPile = [];
    applyMonsterRoundStart();
    eq("劇毒：每回合 -3 行動值", run.act, 17);
    eq("劇毒：護盾不吸收毒傷", battle.shield, 50);

    // 詛咒巫師：塞 1 張詛咒卡到手牌
    battle.monsterType = "curse";
    battle.hand = [];
    applyMonsterRoundStart();
    ok("詛咒：手牌出現詛咒卡", battle.hand.some(c => c.type === "curse"));
    eq("詛咒卡名稱", cardName(battle.hand[0]), "詛咒卡");
    ok("詛咒卡可以放上棋盤（佔位）", canPlaceAt(battle.hand[0], 3, 3).ok);

    // 虛空凝視：手牌數字卡數值減半
    battle.monsterType = "void";
    const victim = makeCard({ type: "number", min: 1, max: 12 });
    victim.value = 10;
    battle.hand = [victim];
    applyMonsterRoundStart();
    eq("虛空：手牌數值減半", battle.hand[0].value, 5);

    // 收尾：回到基礎狀態
    battle.monsterType = "slime";
    battle.frozenCells = new Set();
    battle.placedThisRound = 0;
    battle.placedThisRoundUids = new Set();
    battle.shield = 0;
    battle.roundBlock = false;
    run.act = run.maxAct;
  }

  /* ===== 17.5 行動值制：歸零可打完該回合、戰後恢復隨擊殺數成長 ===== */
  {
    CONFIG.animStepMs = 1; CONFIG.animHitMs = 1;
    newRun();
    await settleAll();

    // 劇毒把行動值扣到 0：不立即倒下，仍可把該回合打完
    startBattle("normal");
    battle.monsterType = "poison";
    battle.frozenCells = new Set();
    run.act = 3;
    ok("行動值：劇毒歸零不立即倒下",
      applyMonsterRoundStart() === false && run.act === 0 && battle.active === true);

    // 歸零後這次攻擊沒打死怪物 → 失敗（結束畫面）
    battle.monsterType = "slime";
    battle.monsterHp = battle.monsterMaxHp = 50;
    battle.monsterDmg = 3;
    battle.board = newBoard();
    const failCard = makeCard({ type: "number", min: 1, max: 1 });
    failCard.value = 1;
    battle.hand = [failCard];
    battle.selectedHandIndex = 0;
    placeOnCell(0, 0);
    await confirmAttack();
    await settleAll();
    ok("行動值：歸零後打不死怪物 → 失敗",
      battle.active === false &&
      document.getElementById("screen-end").classList.contains("active"));

    // 歸零後打死怪物 → 逆轉勝利，戰後恢復行動值（10 + 2×之前擊殺數）
    newRun();
    await settleAll();
    startBattle("normal");
    battle.monsterType = "slime";
    battle.frozenCells = new Set();
    battle.monsterHp = battle.monsterMaxHp = 3;
    battle.monsterDmg = 3;
    battle.board = newBoard();
    const winCard = makeCard({ type: "number", min: 5, max: 5 });
    winCard.value = 5;
    battle.hand = [winCard];
    battle.selectedHandIndex = 0;
    run.act = 0;
    run.slain = 2;
    placeOnCell(0, 0);
    await confirmAttack();
    await settleAll();
    ok("行動值：歸零後打死怪物 → 逆轉勝利",
      battle.active === false && battle.gameOver === true &&
      !document.getElementById("screen-end").classList.contains("active"));
    eq("行動值：戰後恢復＝10＋2×擊殺數", run.act, 14);
    eq("行動值：擊殺數 +1", run.slain, 3);
    run.slain = 0;   // 還原，避免影響後續測試
  }

  /* ===== 17.6 平衡再調：經濟回收站／雙特性／不屈／恢復軟上限 ===== */
  {
    CONFIG.animStepMs = 1; CONFIG.animHitMs = 1;

    // 經濟：掉落下調 + 輪次成長放緩
    eq("經濟：normal 掉落下調 7-14", MONSTER_CONFIGS.normal.goldMin + "-" + MONSTER_CONFIGS.normal.goldMax, "7-14");
    eq("經濟：elite 掉落下調 18-28", MONSTER_CONFIGS.elite.goldMin + "-" + MONSTER_CONFIGS.elite.goldMax, "18-28");
    eq("經濟：boss 掉落下調 40-50", MONSTER_CONFIGS.boss.goldMin + "-" + MONSTER_CONFIGS.boss.goldMax, "40-50");
    eq("經濟：輪次金幣成長放緩 8%", CONFIG.endlessGoldGrowth, 0.08);

    // 商店：重新進貨遞增價（本店每次 +10）
    newRun();
    run.gold = 100;
    openShop();
    eq("回收站：刷新首價 15", shopRefreshPrice(), 15);
    buyShopRefresh();
    eq("回收站：第一次刷新花 15", run.gold, 85);
    eq("回收站：刷新價遞增到 25", shopRefreshPrice(), 25);
    buyShopRefresh();
    eq("回收站：第二次刷新花 25", run.gold, 60);
    eq("回收站：刷新價遞增到 35", shopRefreshPrice(), 35);
    ok("回收站：刷新後仍是 8 個商品", T.byId["shop-items"].children.length === 8);
    ok("回收站：★+2 直升有上架", shopStock.some(it => it.kind === "star" && it.price === CONFIG.starUpgradePrice));

    // 商店：★+2 直升服務（選卡一次跳兩級，買完下架，可回購）
    const starIdx = shopStock.findIndex(it => it.kind === "star");
    run.gold = 200;
    const lv0 = run.deck[0].level || 0;
    buyShopItem(starIdx, null);
    eq("回收站：買直升進選卡模式", run.deckScreenMode, "shop-star");
    starUpgradeDeckCard(0);
    eq("回收站：直升一次 +2 級", run.deck[0].level, lv0 + 2);
    ok("回收站：選完回商店", document.getElementById("screen-shop").classList.contains("active"));
    ok("回收站：直升商品買完下架", !shopStock.some(it => it.kind === "star"));

    // 商店：永久被動（每次回購漲價）
    run.gold = 200;
    buyShopPassive("hand");
    eq("回收站：手牌被動 +1", run.passives.hand, 1);
    eq("回收站：手牌被動回購漲到 70", shopPassivePrice(PASSIVE_GOODS[0]), 70);
    ok("回收站：手牌上限反映在 currentHandSize", currentHandSize() === CONFIG.handSize + 1);
    buyShopPassive("shield");
    buyShopPassive("shield");
    eq("回收站：護盾被動買 2 次", run.passives.shield, 2);

    // 開局護盾被動生效（5×購買次數）
    newRun();
    run.passives.shield = 2;
    await settleAll();
    startBattle("normal");
    eq("被動：開局護盾 = 5×次數", battle.shield, 10);
    battle.active = false;

    // 雙特性：第 3 輪起附加第二特性，效果疊加
    newRun();
    run.cycle = 3;
    await settleAll();
    startBattle("normal");
    ok("雙特性：第 3 輪有附加特性", battle.monsterExtraTrait !== null);
    ok("雙特性：附加特性不等於主特性", battle.monsterExtraTrait !== monsterTrait());
    ok("雙特性：hasMonsterTrait 同時看到兩個",
      hasMonsterTrait(monsterTrait()) && hasMonsterTrait(battle.monsterExtraTrait));
    battle.monsterExtraTrait = "warden";
    battle.monsterType = "slime";   // 主特性 none：時鐘守衛當副特性也要限放
    battle.frozenCells = new Set();
    eq("雙特性：時鐘守衛當副特性 → 限放 3 張", monsterCardLimit(), 3);
    battle.monsterExtraTrait = "frost";
    battle.frozenCells = new Set();
    applyMonsterRoundStart();
    eq("雙特性：回合開始效果疊加（副特性凍結 1 格）", battle.frozenCells.size, 1);
    battle.monsterExtraTrait = null;
    run.cycle = 1;

    // 不屈：第一次歸零發動最後一搏；同場第二次歸零直接倒下
    newRun();
    await settleAll();
    startBattle("normal");
    battle.monsterType = "poison";
    battle.monsterExtraTrait = null;
    battle.frozenCells = new Set();
    battle.placedThisRound = 0;
    run.act = 3;
    ok("不屈：第一次歸零發動最後一搏",
      applyMonsterRoundStart() === false && run.act === 0 &&
      battle.lastStandUsed === true && battle.active === true);
    run.act = 3;   // 模擬吸血補回行動值，又被毒到歸零
    ok("不屈：第二次歸零直接倒下",
      applyMonsterRoundStart() === true && battle.active === false &&
      document.getElementById("screen-end").classList.contains("active"));

    // 戰後恢復軟上限：最大行動值的 30%
    newRun();
    await settleAll();
    startBattle("normal");
    battle.monsterType = "slime";
    battle.monsterExtraTrait = null;
    battle.frozenCells = new Set();
    battle.monsterHp = battle.monsterMaxHp = 3;
    battle.board = newBoard();
    const capCard = makeCard({ type: "number", min: 5, max: 5 });
    capCard.value = 5;
    battle.hand = [capCard];
    battle.selectedHandIndex = 0;
    run.act = 5;
    run.maxAct = 50;
    run.slain = 10;   // 原本可恢復 10+2×10=30 → 封頂 15
    placeOnCell(0, 0);
    await confirmAttack();
    await settleAll();
    eq("恢復上限：恢復量封在最大行動值 30%（5+15）", run.act, 20);
    run.slain = 0;
  }

  /* ===== 18. 音效 ===== */
  {
    const keys = Object.keys(SFX_SYNTH).sort().join(",");
    eq("音效：12 個合成音效", keys, "block,crit,defeat,hit,hurt,pickup,place,putdown,round,slay,thump,victory");
    ok("音效：SFX_FILES 已接上音源包（14 個 key）",
      Object.keys(SFX_FILES).length === 14 &&
      Object.keys(SFX_FILES).every(k => SFX_FILES[k] === "assets/audio/" + k + ".wav"));

    let threw = null;
    try { sfx.play("hit"); sfx.play("不存在"); sfx.unlock(); } catch (e) { threw = e; }
    ok("音效：無 AudioContext 時 play/unlock 不拋錯", threw === null);

    // 靜音切換 + 按鈕顯示
    sfx.muted = false;
    sfx.toggle();
    ok("音效：toggle 後靜音", sfx.muted === true);
    ok("音效：靜音按鈕顯示 🔇", document.getElementById("sfx-btn").textContent === "🔇");
    let threw2 = null;
    try { sfx.play("hit"); } catch (e) { threw2 = e; }
    ok("音效：靜音時 play 直接返回不拋錯", threw2 === null);
    sfx.toggle();
    ok("音效：再 toggle 恢復播放", sfx.muted === false);
    ok("音效：播放按鈕顯示 🔊", document.getElementById("sfx-btn").textContent === "🔊");

    // HUD 按鈕已綁定點擊
    T.byId["sfx-btn"].dispatch("click");
    ok("音效：HUD 按鈕點擊可靜音", sfx.muted === true);
    T.byId["sfx-btn"].dispatch("click");
    ok("音效：HUD 按鈕再點恢復", sfx.muted === false);

    // 音效不會拖慢結算（play 同 key 30ms 內去重）
    sfx._last = {};
    let ex = null;
    try { for (let i = 0; i < 50; i++) sfx.play("hit"); } catch (e) { ex = e; }
    ok("音效：連續 50 次 play 不拋錯", ex === null);
  }

  /* ===== 19. 縮放穩定（畫面比例不再抖動） ===== */
  {
    const app = document.getElementById("app");
    // 同一尺寸量兩次 → transform 相同、不會重複套用
    fitScale();
    const t1 = app.style.transform;
    fitScale();
    const t2 = app.style.transform;
    ok("縮放：同尺寸重複量測不改變 transform", t1 === t2 && typeof t1 === "string" && t1.indexOf("scale(") === 0);
    ok("縮放：比例量化為兩位小數", t1 === "scale(" + lastScale + ")" && Math.abs(lastScale * 100 - Math.round(lastScale * 100)) < 1e-9);
    ok("縮放：lastScale 是有限數字", Number.isFinite(lastScale));

    // scheduleFitScale 會延後到下一幀，且同一輪只量一次
    await sleepMs(60);   // 先清掉先前排定的量測
    const orig = fitScale;
    let calls = 0;
    fitScale = () => { calls++; };
    scheduleFitScale();
    scheduleFitScale();
    scheduleFitScale();
    await sleepMs(80);
    fitScale = orig;
    eq("縮放：scheduleFitScale 同一輪只觸發一次", calls, 1);
    ok("縮放：觸發後解鎖（可再排下一次）", fitScheduled === false);
  }

  /* ===== 20. 教學關卡（吉祥物燈燈） ===== */
  {
    CONFIG.animStepMs = 40; CONFIG.animHitMs = 40;
    newRun();
    await settleAll();
    const deckBefore = run.deck.length;
    const goldBefore = run.gold;

    startTutorial();
    battle.frozenCells = new Set();   // 隨機到冰霜法師時 (0,0)/(0,1) 可能被凍結，這裡只想驗教學流程
    battle.placedThisRound = 0;
    ok("教學：進入教學戰鬥", battle.tutorial === true && battle.active === true);
    ok("教學：顯示在戰鬥畫面", document.getElementById("screen-battle").classList.contains("active"));
    eq("教學：固定 5 張牌組", run.deck.length, 5);   // v1.3.2 加入超新星骰（名場面演出）
    ok("教學：牌組含機制卡（狂暴）", run.deck.some(c => c.type === "mech" && c.mech === "berserk"));
    ok("教學：牌組含道具卡（狙擊）", run.deck.some(c => c.type === "func" && c.func === "pierce"));
    eq("教學：道具卡進道具欄", battle.items.length, 1);
    eq("教學：機制卡留在手牌", battle.hand.filter(c => c.type === "mech").length, 1);
    eq("教學：怪物弱化 12 HP", battle.monsterMaxHp, 12);
    eq("教學：怪物每回合只打 2", battle.monsterDmg, 2);
    eq("教學：從第一步開始", tutorial.step, 0);
    ok("教學：提示框可見", !document.getElementById("guide").classList.contains("hidden"));
    ok("教學：開場高亮藍色手牌排", document.getElementById("hand-blue").classList.contains("guide-focus"));
    ok("教學：箭頭跟著目標顯示", !document.getElementById("guide-arrow").classList.contains("hidden"));
    ok("教學：第一步說明藍色數字卡", document.getElementById("guide-text").textContent.indexOf("藍色") >= 0);

    // 1) 藍色數字卡：選 → 放
    battle.selectedHandIndex = -1;
    // 固定挑 5 點那張：教學「一擊帶走」的劇本才不會因手牌順序而搖擺
    const numIdx = battle.hand.findIndex(c => c.type === "number" && c.value === 5);
    selectHandCard(numIdx);
    eq("教學：選牌後進到第二步", tutorial.step, 1);
    ok("教學：改為高亮棋盤", document.getElementById("board").classList.contains("guide-focus"));
    battle.selectedHandIndex = numIdx;
    placeOnCell(0, 0);
    eq("教學：放完數字卡改教機制卡", tutorial.step, 2);
    ok("教學：機制卡步驟文字有「紅色」", document.getElementById("guide-text").textContent.indexOf("紅色") >= 0);
    ok("教學：機制卡步驟高亮紅色那排", document.getElementById("hand-red").classList.contains("guide-focus"));

    // 2) 紅色機制卡：放到數字卡旁邊
    const mechIdx = battle.hand.findIndex(c => c.type === "mech");
    battle.selectedHandIndex = mechIdx;
    placeOnCell(0, 1);
    eq("教學：放完機制卡改教道具卡", tutorial.step, 3);
    ok("教學：道具卡步驟文字有「白色」", document.getElementById("guide-text").textContent.indexOf("白色") >= 0);
    ok("教學：道具卡步驟高亮道具欄", document.getElementById("items").classList.contains("guide-focus"));

    // 3) 白色道具卡：道具欄點擊使用（每回合限 1 個）
    useItem(0);
    eq("教學：用完道具改為提示確認攻擊", tutorial.step, 4);
    eq("教學：道具用完次數歸零", battle.itemUsesLeft, 0);
    ok("教學：到確認步驟自動收起道具抽屜",
      document.getElementById("items").classList.contains("hidden"));
    ok("教學：確認步驟高亮按鈕", document.getElementById("confirm-btn").classList.contains("guide-focus"));
    ok("教學：狙擊倍率生效", battle.roundPierceMult > 1);

    // 4) 確認攻擊：紫卡強化＋道具加成，一擊帶走
    await confirmAttack();
    await sleepMs(120);
    ok("教學：打完即勝利", tutorial.done === true && battle.gameOver === true);
    eq("教學：不發金幣", run.gold, goldBefore);
    ok("教學：總結第 1 頁按鈕為「下一步」", document.getElementById("guide-btn").textContent.indexOf("下一步") === 0);
    ok("教學：第 1 頁複習三種牌", document.getElementById("guide-text").textContent.indexOf("紅色") >= 0 &&
      document.getElementById("guide-text").textContent.indexOf("白色") >= 0);
    ok("教學：第 1 頁講拖曳與預覽", document.getElementById("guide-text").textContent.indexOf("拖曳") >= 0 &&
      document.getElementById("guide-text").textContent.indexOf("綠框") >= 0);

    // 勝利後總結翻頁：第 2 頁行動值（箭頭指向 AP 條）→ 第 3 頁地圖節點 → 完成教學
    T.byId["guide-btn"].dispatch("click");
    ok("教學：第 2 頁講行動值", document.getElementById("guide-text").textContent.indexOf("行動值") >= 0);
    ok("教學：第 2 頁高亮行動值條", document.getElementById("player-hp-wrap").classList.contains("guide-focus"));
    eq("教學：總結頁碼前進", tutorial.summaryIndex, 1);
    T.byId["guide-btn"].dispatch("click");
    ok("教學：第 3 頁講地圖節點", document.getElementById("guide-text").textContent.indexOf("聖泉") >= 0 &&
      document.getElementById("guide-text").textContent.indexOf("精英") >= 0);
    ok("教學：最後一頁按鈕為完成", document.getElementById("guide-btn").textContent.indexOf("完成教學") === 0);
    T.byId["guide-btn"].dispatch("click");
    ok("教學：翻完頁自動結束教學", tutorial.active === false);

    finishTutorial();
    eq("教學：還原正式牌組", run.deck.length, deckBefore);
    eq("教學：金幣不變", run.gold, goldBefore);
    ok("教學：回到地圖畫面", document.getElementById("screen-map").classList.contains("active"));
    ok("教學：提示框隱藏", document.getElementById("guide").classList.contains("hidden"));
    ok("教學：狀態完全關閉", tutorial.active === false && battle.tutorial === false);
    ok("教學：不再有任何高亮", !document.getElementById("hand").classList.contains("guide-focus") &&
      !document.getElementById("confirm-btn").classList.contains("guide-focus"));
  }

  /* ===== 20b. 教學修復：結算後停在觀戰鏡頭 → 提示點棋盤回出牌鏡頭 ===== */
  {
    CONFIG.animStepMs = 40; CONFIG.animHitMs = 40;
    newRun();
    await settleAll();
    startTutorial();
    battle.frozenCells = new Set();
    battle.placedThisRound = 0;

    // 教完三張但打不死的真實情境：數字卡(0,0)、狂暴放遠處(2,2)不相鄰不強化、
    // 用狙擊 → 傷害 5+5=10 < 12，confirm 結算後停在觀戰鏡頭
    const numIdx2 = battle.hand.findIndex(c => c.type === "number");
    battle.selectedHandIndex = numIdx2;
    placeOnCell(0, 0);
    const mechIdx2 = battle.hand.findIndex(c => c.type === "mech");
    battle.selectedHandIndex = mechIdx2;
    placeOnCell(2, 2);
    useItem(0);
    await confirmAttack();
    await settleAll();
    await sleepMs(260);   // 等 waitSettlementDone 的 120ms 輪詢提示
    ok("教學repeat：結算後停在觀戰鏡頭", battle.view === "stage");
    ok("教學repeat：還沒勝利", tutorial.done === false && battle.gameOver === false);
    ok("教學repeat：怪物還活著", battle.monsterHp > 0);
    ok("教學repeat：第一次結算導覽高亮傷害面板",
      document.getElementById("damage-panel").classList.contains("guide-focus"));
    ok("教學repeat：導覽講怪物陣型",
      document.getElementById("guide-text").textContent.indexOf("攻擊陣型") >= 0);
    ok("教學repeat：導覽講 DAMAGE 面板與日誌",
      document.getElementById("guide-text").textContent.indexOf("DAMAGE") >= 0 &&
      document.getElementById("guide-text").textContent.indexOf("日誌") >= 0);
    ok("教學repeat：導覽只播一次", tutorial.stageTourDone === true);

    // 玩家點棋盤 → 回出牌鏡頭 → repeat 文字引導再放卡
    setBattleView("play");
    ok("教學repeat：回出牌鏡頭高亮手牌",
      document.getElementById("hand").classList.contains("guide-focus"));
    ok("教學repeat：顯示再放卡文字",
      document.getElementById("guide-text").textContent.indexOf("連鎖引爆") >= 0);

    // 道具步驟：教學自動開抽屜，切鏡頭後不能被 closeItemDrawer 蓋掉
    tutorial.flags.item = false;   // 回到道具教學步驟（number／mech 已完成）
    setBattleView("stage");   // 觀戰鏡頭：提示撿棋盤
    setBattleView("play");    // 回出牌鏡頭：refreshGuide 應重新打開道具抽屜
    ok("教學道具：切鏡頭後抽屜保持開啟",
      !document.getElementById("items").classList.contains("hidden"));
    ok("教學道具：提示高亮道具欄",
      document.getElementById("items").classList.contains("guide-focus"));

    finishTutorial();
    ok("教學repeat：狀態還原關閉", tutorial.active === false && battle.tutorial === false);
  }

  /* ===== 20b2. 直式行動值條：玩家用水位（高度）、怪物維持橫式（寬度） ===== */
  {
    newRun();
    await settleAll();
    startBattle("normal");
    battle.monsterType = "slime";
    battle.frozenCells = new Set();
    battle.placedThisRound = 0;
    battle.monsterHp = 30; battle.monsterMaxHp = 100;
    run.act = 12; run.maxAct = 48;
    updateBattleBars();
    eq("直式條：行動值以高度呈現（12/48 → 25%）",
      document.getElementById("player-hp").style.height, "25%");
    eq("直式條：殘影同樣用高度", document.getElementById("player-hp-ghost").style.height, "25%");
    ok("直式條：玩家條不再用寬度", !document.getElementById("player-hp").style.width);
    eq("怪物血條維持橫式寬度（30%）", document.getElementById("monster-hp").style.width, "30%");
    run.act = 0;
    updateBattleBars();
    eq("直式條：歸零 → 高度 0%", document.getElementById("player-hp").style.height, "0%");
    ok("直式條：歸零亮低量脈衝", document.getElementById("player-hp").classList.contains("low"));
  }

  /* ===== 20c. 意圖高危脈衝（攻擊 ≥ 玩家血量 → 亮紅脈衝） ===== */
  {
    newRun();
    await settleAll();
    startBattle("normal");
    battle.monsterType = "slime";
    battle.frozenCells = new Set();
    battle.placedThisRound = 0;
    battle.monsterIntent = { icon: "🗡️", name: "攻擊", value: 2 };
    run.act = 30;
    updateBattleBars();
    ok("意圖：攻擊 2 < 玩家 30 不警示",
      !document.getElementById("monster-hp-text").classList.contains("intent-danger"));
    run.act = 2;
    updateBattleBars();
    ok("意圖：攻擊 2 ≥ 玩家 2 觸發高危警示",
      document.getElementById("monster-hp-text").classList.contains("intent-danger"));
    run.act = 0;
    updateBattleBars();
    ok("意圖：行動值 0 不警示",
      !document.getElementById("monster-hp-text").classList.contains("intent-danger"));
  }

  /* ===== 20d. 生命跨場保留＋生命之泉回復 ===== */
  {
    CONFIG.animStepMs = 40; CONFIG.animHitMs = 40;
    newRun();
    await settleAll();
    // 1) 進戰鬥不再回滿血：HP 跨場保留
    run.act = 10;
    startBattle("normal");
    battle.monsterType = "slime";
    battle.frozenCells = new Set();
    battle.placedThisRound = 0;
    eq("戰鬥開場不重置行動值（跨場保留）", run.act, 10);

    // 2) 生命之泉：周圍數字總和 30% 轉為回復生命
    battle.board = newBoard();
    battle.hand = [];
    battle.items = [];
    battle.selectedHandIndex = -1;
    battle.roundPierceMult = 1;
    battle.warpActive = false;
    battle.monsterMaxHp = 999;
    battle.monsterHp = 999;   // 別打死，避免進入勝利流程
    battle.monsterConfig = { cardsMin: 0, cardsMax: 0, diceMax: 1, mechChance: 0 };   // 下回合反擊 0
    const n10 = makeCard({ type: "number", min: 10, max: 10 });
    n10.value = 10;
    battle.hand.push(n10);
    battle.selectedHandIndex = 0;
    placeOnCell(0, 0);
    const springCard = makeCard({ type: "mech", mech: "spring" });
    battle.hand.push(springCard);
    battle.selectedHandIndex = battle.hand.length - 1;
    placeOnCell(0, 1);
    eq("生命之泉結算回復（10×30%→3）", calculateDamage(battle.board).heal, 3);
    // 升級：每級 +10%（confirm 前驗證，結算後棋盤會清空重抽）
    battle.board[0][1].level = 1;
    eq("生命之泉每級 +10%（10×40%→4）", calculateDamage(battle.board).heal, 4);
    battle.roundBlock = true;   // 擋掉反擊，單純驗證回復量
    await confirmAttack();
    await settleAll();
    eq("生命之泉實際回復到行動值", run.act, 14);   // 10 + 4
  }

  /* ===== 20e. Boss 全流程（勝利 → 獎勵 → 輪次成長 → 下一輪地圖） ===== */
  {
    CONFIG.animStepMs = 40; CONFIG.animHitMs = 40;
    newRun();
    await settleAll();
    // 直接進 Boss 節點（mapLayout 最後一層 = boss）
    const bossLayer = run.map.length - 1;
    enterNode(bossLayer, 0);
    ok("boss：進入 boss 戰鬥", battle.nodeType === "boss" && battle.active);
    battle.monsterType = "slime";
    battle.frozenCells = new Set();
    battle.placedThisRound = 0;
    battle.monsterHp = 1;
    battle.monsterMaxHp = 1;
    battle.hand = [makeCard({ type: "number", min: 99, max: 99 })];
    battle.hand[0].value = 99;
    battle.selectedHandIndex = 0;
    placeOnCell(0, 0);
    await confirmAttack();
    await settleAll();
    ok("boss：勝利後進獎勵畫面",
      document.getElementById("screen-reward").classList.contains("active"));
    // 選一張獎勵卡 → 全屏彈窗展示 → 確認後進輪次畫面
    pickRewardCard(CARD_POOL[0]);
    ok("boss：獎勵卡彈出獲得卡牌彈窗",
      !document.getElementById("card-popup").classList.contains("hidden"));
    T.byId["card-popup-btn"].dispatch("click");
    ok("boss：選完獎勵進輪次畫面",
      document.getElementById("screen-cycle").classList.contains("active"));
    // 選永久成長 → 下一輪
    applyCycleGrowth("hp");
    ok("boss：成長後回地圖",
      document.getElementById("screen-map").classList.contains("active"));
    eq("boss：輪次 +1", run.cycle, 2);
    eq("boss：樓層重置", run.layer, -1);
    ok("boss：新地圖第 0 層可走", run.reachable.length === run.map[0].length);
    eq("boss：上一輪足跡已清空", (run.path || []).length, 0);
    renderMap();
    ok("boss：新地圖不殘留「走過」樣式",
      ![...document.getElementById("map").children].some(
        c => String(c.className).indexOf("done") >= 0 || String(c.className).indexOf("passed") >= 0));
  }

  /* ===== 20f. 新功能回歸：指數血量／手牌分行／綠色卡／地圖節點／戰後商店 ===== */
  {
    // 1) 指數血量：第 1 輪 = 基準；每輪 ×隨機 1.5~3（Boss ×3~5）
    eq("指數血量：第 1 輪小怪為基準值", scaledMonsterConfig("normal", 1).hp, 60);
    let hpOk = true;
    for (let i = 0; i < 60; i++) {
      const c = scaledMonsterConfig("normal", 3);
      if (c.hp < 135 || c.hp > 540) hpOk = false;   // 60 × (1.5~3)^2
    }
    ok("指數血量：第 3 輪小怪 135~540（每輪 ×1.5~3 隨機）", hpOk);
    // v1.3.3 BOSS 改溫和指數 ×1.6/輪：150/240/384/614（第 2 輪不再 450~750）
    eq("BOSS 溫和指數：第 1 輪 150", scaledMonsterConfig("boss", 1).hp, 150);
    eq("BOSS 溫和指數：第 2 輪 240", scaledMonsterConfig("boss", 2).hp, 240);
    eq("BOSS 溫和指數：第 3 輪 384", scaledMonsterConfig("boss", 3).hp, 384);
    eq("BOSS 溫和指數：第 4 輪 614", scaledMonsterConfig("boss", 4).hp, 614);
    // 怪物傷害改「線性」成長：powerMul = (1 + 0.8×輪差) × ±30% 浮動（血量維持指數）
    let pow1Ok = true;
    for (let i = 0; i < 60; i++) {
      const c1 = scaledMonsterConfig("normal", 1);
      if (c1.powerMul < 0.7 || c1.powerMul > 1.3) pow1Ok = false;   // (1+0)×(0.7~1.3)
    }
    ok("怪物傷害：第 1 輪 powerMul 0.7~1.3（±30% 浮動）", pow1Ok);
    let powOk = true;
    for (let i = 0; i < 60; i++) {
      const c = scaledMonsterConfig("normal", 3);
      if (c.powerMul < 1.82 || c.powerMul > 3.38) powOk = false;   // (1+0.8×2)×(0.7~1.3)
    }
    ok("怪物傷害：第 3 輪 powerMul 1.82~3.38（線性 2.6±30%，不再指數）", powOk);
    buildMonsterFormation({ cardsMin: 2, cardsMax: 2, diceMax: 5, mechChance: 0, powerMul: 10 });
    ok("怪物傷害：陣型卡值確實乘上 powerMul",
      battle.monsterBoard.flat().filter(Boolean).every(c => c.value >= 10));

    // 2) 手牌分行：上行＝藍色數字卡、下行＝機制卡＋詛咒卡
    newRun();
    await settleAll();
    startBattle("normal");
    battle.monsterType = "slime";
    battle.frozenCells = new Set();
    battle.placedThisRound = 0;
    battle.hand = [];
    battle.hand.push(makeCard({ type: "number", min: 1, max: 6 }));
    battle.hand.push(makeCard({ type: "mech", mech: "berserk" }));
    battle.hand.push({ uid: uidSeq++, type: "curse", value: 0, level: 0, temp: true });
    battle.selectedHandIndex = -1;
    renderBattle();
    const blueRow = document.getElementById("hand-blue");
    const redRow = document.getElementById("hand-red");
    eq("手牌分行：上行 1 張數字卡", blueRow.children.length, 1);
    eq("手牌分行：下行機制卡＋詛咒卡共 2 張", redRow.children.length, 2);
    ok("手牌分行：上行是藍色數字卡", String(blueRow.children[0].innerHTML).indexOf("card number") >= 0);
    ok("手牌分行：下行有機制卡與詛咒卡",
      String(redRow.children[0].innerHTML).indexOf("card mech") >= 0 &&
      String(redRow.children[1].innerHTML).indexOf("card curse") >= 0);

    // 3) 綠色特殊卡：商店獨家、不進一般池、結算效果正確
    ok("綠卡：定義 3 張", GREEN_MECHS.length === 3 && GREEN_MECHS.every(m => !!MECHANISMS[m]));
    ok("綠卡：不進一般獎勵池", !CARD_POOL.some(t => t.type === "mech" && GREEN_MECHS.includes(t.mech)));
    const gb = newBoard();
    const gn5 = makeCard({ type: "number", min: 5, max: 5 });
    gn5.value = 5;
    gb[0][0] = gn5;
    gb[0][1] = makeCard({ type: "mech", mech: "verdant" });
    const gres = calculateDamage(gb);
    eq("綠卡：翡翠藤蔓傷害 +4", gres.total, 9);
    eq("綠卡：翡翠藤蔓回復 4 行動值", gres.heal, 4);
    const gb2 = newBoard();
    const gn10 = makeCard({ type: "number", min: 10, max: 10 });
    gn10.value = 10;
    gb2[0][0] = gn10;
    gb2[0][1] = makeCard({ type: "mech", mech: "thorn" });
    const gres2 = calculateDamage(gb2);
    eq("綠卡：荊棘之心 ×2.2", gres2.total, 22);
    eq("綠卡：荊棘之心 25% 轉護盾", gres2.shield, 6);
    // 綠卡放上棋盤：格子也要染綠
    battle.board = gb2;
    battle.selectedHandIndex = -1;
    renderBattle();
    const greenCell = document.getElementById("board").children[1];   // (0,1)
    ok("綠卡：放上棋盤格子染綠",
      String(greenCell.className).indexOf("mech") >= 0 && String(greenCell.className).indexOf("green") >= 0);

    // 4) 地圖：商店絕跡，三個特殊節點都會出現
    const seen = new Set();
    for (let i = 0; i < 500; i++) {
      for (let l = 1; l < 4; l++) seen.add(pickNodeType(l, 5));
    }
    ok("地圖：不再出現商店節點", !seen.has("shop"));
    ok("地圖：鍛造爐會出現", seen.has("forge"));
    ok("地圖：聖泉會出現", seen.has("shrine"));
    ok("地圖：競技場會出現", seen.has("arena"));

    // 5) 戰後商店：普通戰鬥勝利彈出、買包開卡、金幣不足擋下、關閉完成節點
    enterNode(0, 0);   // 第一層固定普通戰鬥
    battle.monsterType = "slime";
    battle.frozenCells = new Set();
    battle.placedThisRound = 0;
    battle.monsterHp = battle.monsterMaxHp = 1;
    battle.hand = [makeCard({ type: "number", min: 99, max: 99 })];
    battle.hand[0].value = 99;
    battle.selectedHandIndex = 0;
    placeOnCell(0, 0);
    await confirmAttack();
    await settleAll();
    ok("戰後商店：勝利後面板彈出",
      !document.getElementById("post-shop").classList.contains("hidden"));
    const deckBefore = run.deck.length;
    run.gold = 500;
    buyPostPack(POST_PACKS[0]);   // 藍包 15 金（首次戰鬥約 15 金幣即入手）
    eq("戰後商店：扣 15 金幣", run.gold, 485);
    eq("戰後商店：開出 1 張卡加入牌組", run.deck.length, deckBefore + 1);
    ok("戰後商店：藍包必出特殊骰", !!run.deck[run.deck.length - 1].dice);
    // 開包彈出獲得卡牌全屏彈窗 → 確認後回商店面板
    ok("戰後商店：開包彈出獲得卡牌彈窗",
      !document.getElementById("card-popup").classList.contains("hidden"));
    T.byId["card-popup-btn"].dispatch("click");

    // 機關包改三選一：先看 3 張紅卡再結帳（點卡才扣款，關店不虧錢）
    run.gold = 100;
    const deckR = run.deck.length;
    buyPostPack(POST_PACKS[1]);
    eq("紅包：三選一預覽不先扣款", run.gold, 100);
    eq("紅包：預覽階段不加牌", run.deck.length, deckR);
    const packsRow = document.getElementById("post-packs");
    const choiceEl = packsRow.children[packsRow.children.length - 1];
    ok("紅包：三選一選擇列出現", choiceEl.className.indexOf("post-pack-choice") >= 0);
    eq("紅包：開出 3 張供挑選（標籤＋3 卡）", choiceEl.children.length, 4);
    choiceEl.children[1].dispatch("pointerdown");   // 挑第一張 → 結帳
    eq("紅包：結帳扣 25 金", run.gold, 75);
    eq("紅包：選中卡加入牌組", run.deck.length, deckR + 1);
    T.byId["card-popup-btn"].dispatch("click");

    // 秘術包：第 1 層（layer 0）維持機率上架（v1.4.x：第 2 層起改為必定上架，見 21d）
    run.layer = 0;
    CONFIG.greenPackChance = 100;
    openPostShop(0);
    ok("綠包：機率 100% 必上架", postShopStock.some(p => p.kind === "green"));
    CONFIG.greenPackChance = 0;
    openPostShop(0);
    ok("綠包：機率 0% 不上架", !postShopStock.some(p => p.kind === "green"));
    CONFIG.greenPackChance = 50;   // 還原預設
    postShopStock = POST_PACKS.map(p => p);   // 手動補貨（模擬本店有綠包）
    postShopBought = new Set();
    run.gold = 200;
    const deckG = run.deck.length;
    const greenPrice = POST_PACKS[2].price;   // 價格只存在 POST_PACKS，測試不寫死數字
    buyPostPack(POST_PACKS[2]);
    eq("綠包：首購扣款（" + greenPrice + " 金）", run.gold, 200 - greenPrice);
    eq("綠包：綠卡加入牌組", run.deck.length, deckG + 1);
    ok("綠包：買完自動下架", !postShopStock.some(p => p.kind === "green"));
    T.byId["card-popup-btn"].dispatch("click");
    buyPostPack(POST_PACKS[2]);   // 同店再買 → 限購擋下
    eq("綠包：同店限購 1（不扣款）", run.gold, 200 - greenPrice);
    eq("綠包：限購後牌組不變", run.deck.length, deckG + 1);

    // v1.3.7 戰後商店 UI：秘術卡包標籤＋價格單一來源
    postShopStock = POST_PACKS.map(p => p);
    postShopBought = new Set();
    run.gold = 999;
    renderPostPacks();
    const packsRow2 = document.getElementById("post-packs");
    const greenPackEl = packsRow2.children[2];
    ok("秘術卡包：有「稀有綠卡」標籤",
      greenPackEl._html.indexOf("pack-tag") >= 0 && greenPackEl._html.indexOf("稀有綠卡") >= 0);
    ok("秘術卡包：價格取 POST_PACKS（" + greenPrice + "）",
      greenPackEl._html.indexOf("🪙 " + greenPrice) >= 0);
    ok("其他卡包沒有綠卡標籤", packsRow2.children[0]._html.indexOf("pack-tag") < 0);

    // v1.3.7 配方一覽：3 張綠色秘術卡的融合配方要在圖鑑以綠框列出
    // （資料驅動：只要 FUSION_RECIPES 的產物屬於 GREEN_MECHS 就會自動標綠）
    showRecipeList();
    // 彈窗是 createElement 出來的，stub 的 getElementById 不會自動登記 → 直接用模組變數
    const recipeModal = recipeModalEl;
    const legendEl = recipeModal.children.filter(c => (c.className || "") === "rm-legend")[0];
    ok("配方一覽：有綠卡配方圖例", !!legendEl && legendEl.textContent.indexOf("秘術卡") >= 0);
    const listEl = recipeModal.children.filter(c => (c.className || "") === "rm-list")[0];
    const greenLines = listEl.children.filter(c => (c.className || "").indexOf("green") >= 0);
    const listText = listEl.children.map(c => c.textContent).join(" | ");
    ["翡翠藤蔓", "荊棘之心", "幸運草"].forEach(n => {
      ok("配方一覽：含「" + n + "」融合配方", listText.indexOf(n) >= 0);
    });
    eq("配方一覽：綠卡配方全數以綠框標示", greenLines.length,
      FUSION_RECIPES.filter(recipeIsGreen).length);
    ok("配方一覽：綠卡配方都排在最後", greenLines.length > 0 &&
      listEl.children.slice(-greenLines.length).every(c => (c.className || "").indexOf("green") >= 0));
    ok("配方一覽：綠卡配方帶 🌿 前綴", greenLines.every(c => c.textContent.indexOf("🌿") >= 0));
    if (recipeModal.remove) recipeModal.remove();
    recipeModalEl = null;

    const deckBefore2 = run.deck.length;
    run.gold = 10;
    buyPostPack(POST_PACKS[3]);   // 奇蹟包 60 金，買不起
    eq("戰後商店：金幣不足不扣款", run.gold, 10);
    eq("戰後商店：金幣不足不加卡", run.deck.length, deckBefore2);
    closePostShop();
    ok("戰後商店：關閉後回地圖",
      document.getElementById("screen-map").classList.contains("active"));
    ok("戰後商店：關閉時收起未結帳的三選一", postPackChoiceEl === null);
  }

  /* ===== 20g. 卡牌強化回歸：吞噬者／過載／孤狼／巨像／戰列／奇偶／聖壇／軌道陣 ===== */
  {
    const num = (v) => { const c = makeCard({ type: "number", min: v, max: v }); c.value = v; return c; };
    const mech = (k) => makeCard({ type: "mech", mech: k });
    const putMech = (bd, k, r, c) => {
      const card = mech(k);
      shapeCells(card, r, c).forEach(p => { bd[p.r][p.c] = card; });
      return card;
    };

    // 孤狼：1 張 ×4、2 張 ×2、3 張以上無效
    const wb = newBoard();
    wb[1][1] = num(6);
    wb[1][2] = mech("lone_wolf");
    eq("孤狼：1 張數字卡 ×4", calculateDamage(wb).total, 24);
    wb[2][2] = num(3);
    eq("孤狼：2 張數字卡 ×2", calculateDamage(wb).total, 18);   // (6+3)×2
    wb[0][1] = num(4);
    eq("孤狼：3 張以上無效（原值合计）", calculateDamage(wb).total, 13);   // 6+3+4

    // 奇偶共鳴：混雜 ×1.5（6×1.5=9、5×1.5≈8）
    const pb = newBoard();
    pb[1][0] = num(6);
    pb[1][1] = num(5);
    pb[0][0] = mech("parity");
    eq("奇偶：混雜 ×1.5", calculateDamage(pb).total, 17);   // round(6*1.5)+round(5*1.5)=9+8

    // 戰列強化：+6
    const rb = newBoard();
    rb[0][0] = num(4);
    rb[0][1] = mech("rowboost");
    eq("戰列：橫列 +6", calculateDamage(rb).total, 10);

    // 過載：×2.4
    const ob = newBoard();
    ob[0][0] = num(5);
    ob[0][1] = mech("overclock");
    eq("過載：×2.4", calculateDamage(ob).total, 12);

    // 吞噬者：≤10 吃得下、>10 吃不下；放置防呆擋大卡
    const db = newBoard();
    db[1][0] = num(9);
    db[0][0] = mech("devourer");
    eq("吞噬者：≤10 點吃得下", calculateDamage(db).devour.length, 1);
    const db2 = newBoard();
    db2[1][0] = num(15);
    db2[0][0] = mech("devourer");
    eq("吞噬者：>10 點吃不下", calculateDamage(db2).devour.length, 0);
    battle.board = db2;
    ok("吞噬者：大卡上方放不上（防呆）", canPlaceAt(makeCard({ type: "mech", mech: "devourer" }), 0, 0).ok === false);

    // 巨像：移除每場 1 次限制
    ok("巨像：無每場次數限制", !(MECHANISMS.colossus.req || {}).oncePerBattle);

    // 聖光祭壇：不再限正中央，旁邊有數字卡即可
    ok("聖壇：不再限中央", !(MECHANISMS.altar.req || {}).center);
    battle.board = newBoard();
    battle.board[0][0] = num(5);
    ok("聖壇：非中央可放置",
      canPlaceAt(makeCard({ type: "mech", mech: "altar" }), 0, 1).ok === true);

    // 電磁軌道陣：+12 穿透；滿行 ×2.5
    const rab = newBoard();
    putMech(rab, "rail_array", 0, 1);   // 佔 (0,1)(1,1)(2,1)
    rab[3][1] = num(5);
    eq("軌道陣：+12 穿透（滿行 ×2.5）", calculateDamage(rab).total, 35);   // 5 + 12*2.5

    // 過載：斬殺成功免冷卻
    newRun();
    await settleAll();
    startBattle("normal");
    battle.monsterType = "slime";
    battle.frozenCells = new Set();
    battle.placedThisRound = 0;
    battle.monsterHp = battle.monsterMaxHp = 5;
    battle.hand = [num(20)];
    battle.selectedHandIndex = 0;
    placeOnCell(0, 0);
    battle.hand.push(mech("overclock"));
    battle.selectedHandIndex = battle.hand.length - 1;
    placeOnCell(0, 1);
    battle.chilledUids = new Set();
    await confirmAttack();
    await settleAll();
    ok("過載：斬殺成功不冷卻", battle.monsterHp <= 0 && battle.chilledUids.size === 0);
  }

  /* ===== 21. 即時傷害預覽（放紫卡／用綠卡立刻看到數字變化） ===== */
  {
    CONFIG.animStepMs = 1; CONFIG.animHitMs = 1;
    newRun();
    await settleAll();
    startBattle("normal");
    battle.monsterType = "slime";   // 避免怪物機制干擾數值
    battle.frozenCells = new Set(); // 隨機到冰霜法師時 (0,1) 可能被凍結，這裡只想驗預覽
    battle.placedThisRound = 0;
    battle.board = newBoard();
    battle.hand = [];
    battle.items = [];
    battle.selectedHandIndex = -1;
    battle.roundPierceMult = 1;
    battle.warpActive = false;
    renderBattle();

    const n5 = makeCard({ type: "number", min: 5, max: 5 });
    n5.value = 5;
    battle.hand.push(n5);
    battle.selectedHandIndex = 0;
    placeOnCell(0, 0);
    const cell00 = document.getElementById("board").children[0];
    ok("預覽：一般數字卡不標記強化", !cell00.classList.contains("buffed"));

    // 放紅色狂暴到旁邊 → 數字立刻變 10
    const bers = makeCard({ type: "mech", mech: "berserk" });
    battle.hand.push(bers);
    battle.selectedHandIndex = battle.hand.length - 1;
    placeOnCell(0, 1);
    const cell00b = document.getElementById("board").children[0];
    ok("預覽：被強化的格子標記 buffed", cell00b.classList.contains("buffed"));
    ok("預覽：格子顯示強化後數值 10", cell00b._html.indexOf("val-eff") >= 0 && cell00b._html.indexOf("10") >= 0);
    ok("預覽：格子保留原始值劃線顯示", cell00b._html.indexOf("val-raw") >= 0);
    eq("預覽：預估總傷害立刻變 10", previewDamage().total, 10);
    eq("預覽：計算不會改動棋盤原值", battle.board[0][0].value, 5);

    // 使用白色狙擊道具 → 預估傷害立刻 ×1.5（10 → 15，加成以額外一擊呈現）
    battle.items = [{ ...makeCard({ type: "func", func: "pierce" }) }];
    battle.itemUsesLeft = 1;
    renderBattle();
    useItem(0);
    eq("預覽：狙擊 ×1.5 的額外一擊", previewDamage().itemBonus, 5);
    eq("預覽：狙擊後總傷害 15", previewDamage().total, 15);

    // 拿掉紫卡 → 數字回復原值（預覽是即時計算，不是把加成寫進卡片）
    const removed = clearCardAt(0, 1);
    if (removed) battle.hand.push(removed);
    renderBattle();
    ok("預覽：格子取消 buffed 標記", !document.getElementById("board").children[0].classList.contains("buffed"));

    battle.roundPierceMult = 1;
    battle.items = [];
    renderBattle();

    // 石像鬼：預覽要跟實際結算一樣每張 -3（至少 1）
    battle.monsterType = "gargoyle";
    renderBattle();
    eq("預覽：石像鬼每張卡 -3", previewDamage().total, 2);
    ok("預覽：石像鬼的數字卡片也標記強化", document.getElementById("board").children[0].classList.contains("buffed"));

    battle.monsterType = "slime";
    renderBattle();
  }

  /* ===== 21b. 道具改版：狙擊乘算破甲／疾風免費道具／破防易傷／治療急救 ===== */
  {
    CONFIG.animStepMs = 1; CONFIG.animHitMs = 1;
    const prevSettle = OPTIONS.settlement;
    const numCard = (v) => {
      const c = makeCard({ type: "number", min: v, max: v });
      c.value = v;
      return c;
    };
    const resetField = (monsterType, monsterDmg) => {
      battle.monsterType = monsterType;
      battle.monsterDmg = monsterDmg;
      battle.frozenCells = new Set();
      battle.placedThisRound = 0;
      battle.placedThisRoundUids = new Set();
      battle.board = newBoard();
      battle.hand = [];
      battle.drawPile = [];
      battle.discardPile = [];
      battle.items = [];
      battle.itemUsesLeft = 1;
      battle.roundPierceMult = 1;
      battle.hasteFreePending = false;
      battle.roundExpose = false;
      battle.roundBlock = false;
      battle.roundReflect = false;
      battle.roundLifesteal = false;
      battle.roundShieldOverflow = false;
      battle.roundBerserkStack = false;
      battle.warpActive = false;
      battle.warpAdd = 0;
      battle.shield = 0;
      battle.lastStandUsed = false;
      battle.lastStand = false;
      battle.animating = false;
      battle.gameOver = false;
      battle.active = true;
      run.deck = [];
      run.maxAct = 50;
      run.act = 50;
      renderBattle();
    };

    newRun();
    await settleAll();
    startBattle("normal");

    // 狙擊：總傷害 ×1.5，且無視石像鬼每張 -3 的減傷
    // 兩張卡刻意放對角：相鄰同值卡會被「戰地熔合」自動併成一張
    resetField("gargoyle", 0);
    battle.board[0][0] = numCard(8);
    battle.board[3][3] = numCard(8);
    eq("狙擊前：石像鬼減傷計入預覽（8-3 ×2）", previewDamage().total, 10);
    battle.items = [{ ...makeCard({ type: "func", func: "pierce" }) }];
    useItem(0);
    eq("狙擊：★0 倍率 1.5", battle.roundPierceMult, 1.5);
    eq("狙擊：無視減傷並 ×1.5（16 → 24）", previewDamage().total, 24);
    battle.monsterHp = battle.monsterMaxHp = 200;
    setOption("settlement", "single");
    await confirmAttack();
    await sleepMs(40);
    eq("狙擊：實際結算吃到倍率與無視減傷", 200 - battle.monsterHp, 24);
    resetField("slime", 0);
    battle.items = [{ ...makeCard({ type: "func", func: "pierce", level: 3 }) }];
    useItem(0);
    eq("狙擊：★3 倍率 2.1（每級 +0.2）", battle.roundPierceMult, 2.1);

    // 破防：怪物攻擊 -50%，且怪物受到的傷害 +30%
    resetField("slime", 20);
    battle.board[0][0] = numCard(10);
    eq("破防前：預覽 10", previewDamage().total, 10);
    battle.items = [{ ...makeCard({ type: "func", func: "expose" }) }];
    useItem(0);
    ok("破防：標記本回合破防", battle.roundExpose === true);
    eq("破防：受到傷害 +30%（10 → 13）", previewDamage().total, 13);
    battle.monsterHp = battle.monsterMaxHp = 200;
    setOption("settlement", "single");
    await confirmAttack();
    await sleepMs(40);
    eq("破防：實際結算 +30% 易傷", 200 - battle.monsterHp, 13);
    eq("破防：怪物攻擊 -50%（20 → 10）", run.act, 40);

    // 疾風：道具上限 +1、抽 2 張、下一個道具 50% 不消耗
    resetField("slime", 0);
    battle.items = [
      { ...makeCard({ type: "func", func: "haste" }) },
      { ...makeCard({ type: "func", func: "pierce" }) },
    ];
    battle.hand = [];
    battle.drawPile = Array.from({ length: 6 }, () => numCard(1));
    battle.itemUsesLeft = 1;
    useItem(0);
    eq("疾風：道具上限 +1（用掉 1 個再補回）", battle.itemUsesLeft, 1);
    eq("疾風：立刻抽 2 張牌", battle.hand.length, 2);
    ok("疾風：標記下一個道具 50% 不消耗", battle.hasteFreePending === true);
    // 把骰子釘在 50% 必中 → 下一個道具留在道具欄
    const realRandom = Math.random;
    Math.random = () => 0;
    useItem(0);
    Math.random = realRandom;
    eq("疾風餘勢：命中時卡片留在道具欄", battle.items.length, 1);
    eq("疾風餘勢：道具效果照常生效", battle.roundPierceMult, 1.5);
    eq("疾風餘勢：使用次數退還", battle.itemUsesLeft, 1);
    ok("疾風餘勢：旗標用完即消（只保護下一個）", battle.hasteFreePending === false);
    // 沒命中 → 正常消耗
    battle.hasteFreePending = true;
    Math.random = () => 0.99;
    useItem(0);
    Math.random = realRandom;
    eq("疾風餘勢：沒命中就正常消耗", battle.items.length, 0);

    // 治療：回復 15（每級 +8）；行動值 ≤30% 時翻倍並獲得 10 護盾
    resetField("slime", 0);
    run.maxAct = 100;
    run.act = 50;
    battle.items = [{ ...makeCard({ type: "func", func: "heal" }) }];
    useItem(0);
    eq("治療：回復 15 行動值", run.act, 65);
    battle.items = [{ ...makeCard({ type: "func", func: "heal" }) }];
    battle.itemUsesLeft = 1;
    run.act = 20;   // 20% ≤ 30% → 急救
    battle.shield = 0;
    useItem(0);
    eq("治療：殘血急救回復翻倍（15×2）", run.act, 50);
    eq("治療：殘血急救附帶 10 護盾", battle.shield, 10);
    battle.items = [{ ...makeCard({ type: "func", func: "heal", level: 2 }) }];
    battle.itemUsesLeft = 1;
    run.act = 50;   // 50% → 一般治療
    useItem(0);
    eq("治療：★2 回復 31（15 + 8×2）", run.act, 81);

    setOption("settlement", prevSettle);
    newRun();
    await settleAll();
  }

  /* ===== 21c. v1.3.x UI 整修＋Juice 回歸（測試檔事故重建） ===== */
  {
    // 出牌鏡頭怪物縮圖條：renderBattle 後有迷你 3×3 陣型＋怪物名
    newRun();
    await settleAll();
    startBattle("normal");
    battle.monsterType = "slime";
    battle.monsterExtraTrait = null;
    battle.frozenCells = new Set();
    battle.placedThisRound = 0;
    renderBattle();
    const strip = T.byId["monster-strip"];
    ok("縮圖條：元素存在", strip != null);
    ok("縮圖條：渲染迷你 3×3 陣型", strip.innerHTML.indexOf("mmini") >= 0);
    ok("縮圖條：顯示怪物名（史萊姆）", strip.innerHTML.indexOf("史萊姆") >= 0);

    // 戰情側欄：聖物欄隨購買更新
    run.passives = { hand: 1, recover: 0, shield: 0 };
    renderBattleSide();
    ok("側欄：顯示已購聖物", T.byId["side-relic-body"].innerHTML.indexOf("手牌上限 +1") >= 0);
    run.passives = { hand: 0, recover: 0, shield: 0 };
    renderBattleSide();
    ok("側欄：無聖物顯示提示", T.byId["side-relic-body"].innerHTML.indexOf("尚無聖物") >= 0);

    // 戰鬥日誌收折：點按鈕切換開合（mock 的 classList 不吃 HTML 初始屬性，
    // 「預設 collapsed」改由靜態檢查 index.html 原文驗證）
    T.byId["log-btn"].dispatch("click");
    ok("日誌：點按鈕展開", T.byId["log-wrap"].classList.contains("open"));
    T.byId["log-btn"].dispatch("click");
    ok("日誌：再點收起", !T.byId["log-wrap"].classList.contains("open"));

    // 機制卡效果徽章（v1.3.5）：數值一眼看清
    eq("徽章：狂暴 ★0 → ×2", mechBadgeText(makeCard({ type: "mech", mech: "berserk" })), "×2");
    eq("徽章：狂暴 ★1 → ×3", mechBadgeText(makeCard({ type: "mech", mech: "berserk", level: 1 })), "×3");
    eq("徽章：增幅 → +3", mechBadgeText(makeCard({ type: "mech", mech: "boost" })), "+3");
    eq("徽章：聖光祭壇 → 盾60%", mechBadgeText(makeCard({ type: "mech", mech: "altar" })), "盾60%");

    // 跳字分層（v1.3.4）：<15 白字／15~49 big-hit／≥50 big-blast＋!!
    floatNumber("monster-avatar", "-5", "damage");
    floatNumber("monster-avatar", "-20", "damage");
    floatNumber("monster-avatar", "-60", "damage");
    const floats = T.byId["monster-avatar"].children.filter(c => (c.className || "").indexOf("float-num") >= 0);
    ok("跳字：普通傷害白字分層", floats.some(c => c.className.indexOf("big-") < 0));
    ok("跳字：15~49 傷害 big-hit", floats.some(c => c.className.indexOf("big-hit") >= 0));
    ok("跳字：≥50 傷害 big-blast", floats.some(c => c.className.indexOf("big-blast") >= 0));
    ok("跳字：核爆字尾 !!", floats.some(c => c.textContent === "-60!!"));

    // 連鎖滿 4 張 → 引爆波（v1.3.2）：四張數字互不相鄰（避開戰地熔合的同值相鄰規則）
    battle.board = newBoard();
    battle.roundPierceMult = 1;
    battle.roundExpose = false;
    battle.warpActive = false;
    battle.board[1][1] = makeCard({ type: "mech", mech: "chain" });
    [[0, 1, 5], [2, 1, 6], [1, 0, 7], [1, 2, 8]].forEach(([r, c, v]) => {
      const n = makeCard({ type: "number", min: v, max: v });
      n.value = v;
      battle.board[r][c] = n;
    });
    const rd = calculateDamage(battle.board, { warp: false, warpAdd: 0 });
    ok("連鎖：滿 4 張產生引爆波", (rd.detonations || []).length >= 1);
    ok("連鎖：引爆波帶餘震傷害", (rd.detonationDamage || 0) >= 1);

    newRun();
    await settleAll();
  }

  /* ===== 21d. 綠卡前期管道（v1.4.x）：25G／層2必上架／三配方／戰地熔合／精英35%／彩虹保底／預告 ===== */
  {
    const origRandom = Math.random;

    // 1) 秘術包 25G＋新文案
    const greenPack = POST_PACKS.find(p => p.kind === "green");
    eq("綠包：價格 25G", greenPack.price, 25);
    ok("綠包：描述標明第 2 層起必定上架", greenPack.desc.indexOf("必定上架") >= 0);

    // 2) 第 2 層（layer 1）起 10 連開必定上架；第 1 層維持 50% 機率
    newRun();
    await settleAll();
    run.layer = 1;
    let alwaysStocked = true;
    for (let i = 0; i < 10; i++) {
      openPostShop(0);
      if (!postShopStock.some(p => p.kind === "green")) { alwaysStocked = false; break; }
    }
    ok("綠包：第 2 層商店 10 連開必定上架", alwaysStocked);
    run.layer = 0;
    Math.random = () => 0.01;    // rand(100)=1 < 50 → 上架
    openPostShop(0);
    ok("綠包：第 1 層低骰隨機上架", postShopStock.some(p => p.kind === "green"));
    Math.random = () => 0.99;     // rand(100)=99 ≥ 50 → 不上架
    openPostShop(0);
    ok("綠包：第 1 層高骰不上架", !postShopStock.some(p => p.kind === "green"));
    Math.random = origRandom;

    // 3) 三條綠色配方（findMerge 雙向匹配：反序也合得出同一張）
    const boostC = makeCard({ type: "mech", mech: "boost" });
    const springC = makeCard({ type: "mech", mech: "spring" });
    const berserkC = makeCard({ type: "mech", mech: "berserk" });
    const altarC = makeCard({ type: "mech", mech: "altar" });
    const chainC = makeCard({ type: "mech", mech: "chain" });
    const rv = findMerge(boostC, springC);
    ok("配方：增幅＋生命之泉 → 翡翠藤蔓", rv.ok && rv.card.mech === "verdant");
    eq("配方：反序也合得出翡翠藤蔓", findMerge(springC, boostC).card.mech, "verdant");
    eq("配方：狂暴＋聖光祭壇 → 荊棘之心", findMerge(berserkC, altarC).card.mech, "thorn");
    const rc = findMerge(chainC, boostC);
    eq("配方：連鎖＋增幅 → 幸運草", rc.card.mech, "clover");
    ok("配方：幸運草屬配方級（戰地熔合可自動觸發）", rc.kind === "recipe");

    // 4) 戰地熔合實際觸發：增幅＋生命之泉相鄰 → 自動合出翡翠藤蔓，材料永久移除
    battle.board = newBoard();
    battle.fieldMergeUsed = false;
    battle.animating = false;
    battle.hand = [];
    const mB = makeCard({ type: "mech", mech: "boost" });
    const mS = makeCard({ type: "mech", mech: "spring" });
    run.deck = [mB, mS];
    battle.board[0][0] = mB;
    battle.board[0][1] = mS;
    const beforeF = run.deck.length;
    const outF = tryFieldMerge();
    ok("戰地熔合：自動合出翡翠藤蔓", !!outF && outF.mech === "verdant");
    eq("戰地熔合：兩張材料換一張產物", run.deck.length, beforeF - 1);
    ok("戰地熔合：產物放回原格", battle.board[0][0] && battle.board[0][0].mech === "verdant");

    // 5) 熔合預告：相鄰放上可熔合組合 → 日誌即時預告；同組合不重複預告
    battle.board = newBoard();
    battle.fieldMergeUsed = false;
    battle.animating = false;
    battle.hand = [];
    announcedFusionPairs = new Set();
    document.getElementById("log").innerHTML = "";
    const pChain = makeCard({ type: "mech", mech: "chain" });
    const pBoost = makeCard({ type: "mech", mech: "boost" });
    placeCardAt(pChain, 0, 0);
    placeCardAt(pBoost, 0, 1);   // 相鄰 → 預告
    const logTxt = document.getElementById("log").innerHTML;
    ok("預告：偵測到可熔合即時預告", logTxt.indexOf("偵測到可熔合") >= 0);
    ok("預告：講明材料會永久消失", logTxt.indexOf("永久消失") >= 0);
    previewFieldMerge();
    eq("預告：同一組合只預告一次",
      document.getElementById("log").innerHTML.split("偵測到可熔合").length - 1, 1);

    // 6) 精英獎勵整組 35%（buildRewardPool：第 2 層起精英注入 1 張綠卡）
    run.layer = 1;
    battle.nodeType = "elite";
    Math.random = () => 0.001;   // rand(100)=0 < 35 → 注入（綠卡池首＝翡翠藤蔓）
    let rPool = buildRewardPool();
    ok("精英獎勵：35% 命中整組含綠卡",
      rPool.some(t => t.type === "mech" && GREEN_MECHS.includes(t.mech)));
    Math.random = () => 0.9;     // rand(100)=90 ≥ 35 → 純卡池（無綠）
    rPool = buildRewardPool();
    ok("精英獎勵：未命中純卡池", !rPool.some(t => t.type === "mech" && GREEN_MECHS.includes(t.mech)));
    battle.nodeType = "boss";    // Boss 不注入
    Math.random = () => 0.001;
    rPool = buildRewardPool();
    ok("精英獎勵：Boss 維持純卡池", !rPool.some(t => t.type === "mech" && GREEN_MECHS.includes(t.mech)));
    battle.nodeType = "elite";
    run.layer = 0;               // 第 1 層精英不注入
    rPool = buildRewardPool();
    ok("精英獎勵：第 1 層精英不注入", !rPool.some(t => t.type === "mech" && GREEN_MECHS.includes(t.mech)));
    Math.random = origRandom;

    // 7) 彩虹包 50% 保底：命中 → 直接從「綠卡＋融合產物」開出（池首＝翡翠藤蔓）
    run.layer = 1;
    postShopStock = POST_PACKS.map(p => p);
    postShopBought = new Set();
    run.gold = 100;
    Math.random = () => 0.001;   // 保底命中
    buyPostPack(POST_PACKS.find(p => p.kind === "rainbow"));
    const gotRain = run.deck[run.deck.length - 1];
    ok("彩虹包：保底命中開出綠卡或融合產物",
      gotRain.type === "mech" &&
      (GREEN_MECHS.includes(gotRain.mech) || FUSION_RECIPES.some(r => r.out.mech === gotRain.mech)));
    eq("彩虹包：保底命中開池首翡翠藤蔓", gotRain.mech, "verdant");
    // 未命中（rand=99 ≥ 50）→ 走全池（全池最後一項＝最後融合產物，非保底池首）
    postShopStock = POST_PACKS.map(p => p);
    postShopBought = new Set();
    run.gold = 100;
    Math.random = () => 0.999;
    buyPostPack(POST_PACKS.find(p => p.kind === "rainbow"));
    const gotRain2 = run.deck[run.deck.length - 1];
    ok("彩虹包：未命中走全池（非保底池首）", gotRain2.mech !== "verdant");
    Math.random = origRandom;

    newRun();
    await settleAll();
  }

  /* ===== 21e. 結算 DOM 修復（v1.4.3）：鎖定／局部重繪／特效清場 ===== */
  {
    // 1) 結算鎖：setResolving 切換 #battle-view 的 .is-resolving
    const bvEl = document.getElementById("battle-view");
    setResolving(true);
    ok("結算鎖：開啟後 #battle-view 帶 .is-resolving", bvEl.classList.contains("is-resolving"));
    setResolving(false);
    ok("結算鎖：關閉後 .is-resolving 移除", !bvEl.classList.contains("is-resolving"));
    setResolving(true); setResolving(false);   // 重複開關不報錯
    ok("結算鎖：重複開關不炸", !bvEl.classList.contains("is-resolving"));

    // 2) 戰地熔合局部重繪：髒區（熔合格＋八鄰域）外的格子 DOM 節點必須原樣存活
    battle.board = newBoard();
    battle.fieldMergeUsed = false;
    battle.animating = false;
    battle.hand = [];
    battle.selectedHandIndex = -1;
    const fB = makeCard({ type: "mech", mech: "boost" });
    const fS = makeCard({ type: "mech", mech: "spring" });
    run.deck = [fB, fS];
    battle.board[0][0] = fB;
    battle.board[0][1] = fS;
    renderBattle();
    const bEl = document.getElementById("board");
    eq("局部重繪：重繪前棋盤 16 格", bEl.children.length, 16);
    const sentinel = bEl.children[15];   // (3,3)：熔合髒區（列 0~1 × 行 0~2）之外的遠格
    sentinel.setAttribute("data-qa", "keep");
    const outM = tryFieldMerge();
    ok("局部重繪：熔合照常合出翡翠藤蔓", !!outM && outM.mech === "verdant");
    ok("局部重繪：遠格哨兵 DOM 未被銷毀（同一節點）", bEl.children[15] === sentinel);
    eq("局部重繪：遠格哨兵標記保留", bEl.children[15].getAttribute("data-qa"), "keep");
    eq("局部重繪：棋盤總格數仍 16", bEl.children.length, 16);
    const prodCell = bEl.children[0];   // (0,0)＝產物錨點
    ok("局部重繪：產物格重建為綠色機制卡",
      String(prodCell.className).indexOf("green") >= 0 && String(prodCell.className).indexOf("mech") >= 0);
    ok("局部重繪：產物格描述含卡名",
      String(prodCell.getAttribute("data-desc")).indexOf(cardName(outM)) >= 0);
    ok("局部重繪：材料格 (0,1) 重建為空格",
      String(bEl.children[1].className).indexOf("filled") < 0);

    // 3) 特效清場：殘留光球／跳字／衝擊波／火花 → clearBattleFx 全清
    const fakeOrb = document.createElement("div");
    fakeOrb.className = "energy-orb";
    document.body.appendChild(fakeOrb);
    const fakeNum = document.createElement("span");
    fakeNum.className = "float-num damage";
    document.getElementById("monster-avatar").appendChild(fakeNum);
    const fakeWave = document.createElement("div");
    fakeWave.className = "fx-wave";
    bEl.appendChild(fakeWave);   // 掛在棋盤尾：真實路徑 fx-wave 也是 board 的子節點
    const fakeSpark = document.createElement("span");
    fakeSpark.className = "hit-spark";
    document.getElementById("player-avatar").appendChild(fakeSpark);
    const fakeGhost = document.createElement("div");
    fakeGhost.className = "drag-ghost";
    document.body.appendChild(fakeGhost);
    clearBattleFx();
    ok("特效清場：能量光球已移除",
      !document.body.children.some(k => String(k.className).indexOf("energy-orb") >= 0));
    ok("特效清場：拖曳殘影已移除",
      !document.body.children.some(k => String(k.className).indexOf("drag-ghost") >= 0));
    ok("特效清場：傷害跳字已移除",
      !document.getElementById("monster-avatar").children.some(k => String(k.className).indexOf("float-num") >= 0));
    ok("特效清場：火花已移除",
      !document.getElementById("player-avatar").children.some(k => String(k.className).indexOf("hit-spark") >= 0));
    ok("特效清場：棋盤衝擊波已移除",
      !bEl.children.some(k => String(k.className).indexOf("fx-wave") >= 0));
    eq("特效清場：棋盤清完後回到 16 格", bEl.children.length, 16);

    // 4) 還原全新一局，不污染後續區段
    newRun();
    await settleAll();
  }

  /* ===== 22. 選項：傷害呈現／結算方式 ===== */
  {
    CONFIG.animStepMs = 40; CONFIG.animHitMs = 40;
    // 預設值
    eq("選項：預設傷害呈現為大字＋劃線", OPTIONS.display, "buffed");
    eq("選項：預設逐張結算", OPTIONS.settlement, "perCard");
    ok("選項：非法值會被拒絕", optionValid("display", "nope") === false && optionValid("settlement", "perCard"));
    let threw = null;
    try { saveOptions(); } catch (e) { threw = e; }
    ok("選項：沒有 localStorage 也能存檔", threw === null);
    setOption("display", "亂填");
    eq("選項：亂填的值不會套用", OPTIONS.display, "buffed");

    // 面板：4 + 3 個按鈕、可開關
    loadOptions();
    const host = document.getElementById("opt-groups");
    eq("選項面板：四個分類", host.children.length, 4);
    eq("選項面板：字體大小 3 個選項", host.children[0].children[1].children.length, 3);
    eq("選項面板：傷害呈現 4 個選項", host.children[1].children[1].children.length, 4);
    eq("選項面板：結算方式 3 個選項", host.children[2].children[1].children.length, 3);
    ok("字體：預設為中", OPTIONS.fontScale === "md" &&
      FONT_SCALE_FACTORS[OPTIONS.fontScale] === 1.25);
    openOptions();
    ok("選項面板：可以開啟", !document.getElementById("options-modal").classList.contains("hidden"));
    closeOptions();
    ok("選項面板：可以關閉", document.getElementById("options-modal").classList.contains("hidden"));
    // 字體大小 → fitScale 的放大上限（#app stub 100×100、視窗 1280×900 → 上限會生效）
    host.children[0].children[1].children[2].dispatch("click");   // 切到「大」
    fitScale();
    eq("字體：切到大 → 放大上限 2.4 倍", lastScale, 2.4);
    host.children[0].children[1].children[0].dispatch("click");   // 切回「小」
    fitScale();
    eq("字體：切回小 → 放大上限 1.6 倍", lastScale, 1.6);
    setOption("fontScale", "md");   // 還原預設
    fitScale();
    eq("字體：還原中 → 放大上限 2 倍", lastScale, 2);

    // 字體大小 → <html data-font-size>（--font-scale 的數值由 CSS 的屬性表提供）
    {
      const root = document.documentElement;
      setOption("fontScale", "lg");
      eq("字體：<html data-font-size> 同步為 lg", root.getAttribute("data-font-size"), "lg");
      setOption("fontScale", "sm");
      eq("字體：切小 → data-font-size=sm", root.getAttribute("data-font-size"), "sm");
      setOption("fontScale", "md");
      eq("字體：切回中 → data-font-size=md", root.getAttribute("data-font-size"), "md");
      ok("字體：數值不重複定義在 JS（--font-scale 交給 CSS 屬性表）",
        typeof FONT_TEXT_FACTORS === "undefined");
    }

    // 字體大小持久化：寫入 localStorage，重新載入後沿用並重新套用到 <html>
    {
      const store = {};
      globalThis.localStorage = {
        getItem: (k) => (k in store ? store[k] : null),
        setItem: (k, v) => { store[k] = String(v); },
        removeItem: (k) => { delete store[k]; },
      };
      setOption("fontScale", "lg");
      ok("字體：設定寫進 localStorage",
        JSON.parse(store[OPTIONS_KEY] || "{}").fontScale === "lg");
      // 模擬重新整理：記憶體裡的偏好被清掉，loadOptions() 從存檔讀回來
      OPTIONS.fontScale = "sm";
      loadOptions();
      eq("字體：重新載入後沿用存檔（大）", OPTIONS.fontScale, "lg");
      eq("字體：載入後立刻套用到 <html>", document.documentElement.getAttribute("data-font-size"), "lg");
      delete globalThis.localStorage;
      setOption("fontScale", "md");   // 還原預設
    }
    // 視窗塞不下時：以塞得進視窗為準，介面絕不超出視窗（完整顯示）
    {
      const appEl = document.getElementById("app");
      const ow = appEl.offsetWidth, oh = appEl.offsetHeight;
      const iw = window.innerWidth, ih = window.innerHeight;
      appEl.offsetWidth = 1000; appEl.offsetHeight = 640;   // 實際設計尺寸
      window.innerWidth = 1100; window.innerHeight = 780;    // 桌面版預設視窗
      setOption("fontScale", "lg");
      fitScale();
      ok("字體：視窗塞不下時縮到塞得下（不超出視窗）",
        1000 * lastScale <= 1100 - 16 + 0.01 && 640 * lastScale <= 780 - 16 + 0.01);
      appEl.offsetWidth = ow; appEl.offsetHeight = oh;
      window.innerWidth = iw; window.innerHeight = ih;
      setOption("fontScale", "md");   // 還原預設與量測環境
    }
    // 點傷害呈現第二個選項（箭頭）→ 生效
    host.children[1].children[1].children[1].dispatch("click");
    eq("選項面板：點按鈕就切換", OPTIONS.display, "arrow");

    // 棋盤呈現：三種模式
    newRun();
    await settleAll();
    startBattle("normal");
    battle.monsterType = "slime";
    battle.frozenCells = new Set(); // 隨機到冰霜法師時 (0,0) 可能被凍結，這裡只想驗呈現
    battle.placedThisRound = 0;
    battle.board = newBoard();
    battle.hand = [];
    battle.items = [];
    battle.roundPierceMult = 1;
    const n5 = makeCard({ type: "number", min: 5, max: 5 });
    n5.value = 5;
    battle.hand.push(n5);
    battle.selectedHandIndex = 0;
    placeOnCell(0, 0);
    const bers = makeCard({ type: "mech", mech: "berserk" });
    battle.hand.push(bers);
    battle.selectedHandIndex = battle.hand.length - 1;
    placeOnCell(0, 1);
    const cellOf = () => document.getElementById("board").children[0];

    setOption("display", "arrow");
    ok("呈現：箭頭模式顯示 5→10", cellOf()._html.indexOf("val-arrow") >= 0 && cellOf()._html.indexOf("5→10") >= 0);
    setOption("display", "plain");
    eq("呈現：只顯示數字模式", cellOf().textContent, "10");
    setOption("display", "off");
    eq("呈現：不預覽模式保持原值", cellOf().textContent, "5");
    setOption("display", "buffed");
    ok("呈現：回到大字模式", cellOf()._html.indexOf("val-eff") >= 0);

    // 結算方式：一次總結算 —— 所有數字卡合成一擊
    eq("結算：單擊時速度倍率為 1", settleSpeedFactor(), 1);
    battle.board = newBoard();
    const a = makeCard({ type: "number", min: 5, max: 5 }); a.value = 5;
    const b = makeCard({ type: "number", min: 6, max: 6 }); b.value = 6;
    battle.board[0][0] = a;
    battle.board[0][1] = b;
    battle.hand = [];
    battle.roundPierceMult = 1;
    const hpBefore = battle.monsterHp = battle.monsterMaxHp;
    setOption("settlement", "single");
    await confirmAttack();
    eq("結算：一次總結算只扣一次總傷害", battle.monsterHp, Math.max(0, hpBefore - 11));

    // 結算方式：快速 —— 速度倍率下降、傷害照算
    battle.board = newBoard();
    const c5 = makeCard({ type: "number", min: 4, max: 4 }); c5.value = 4;
    battle.board[1][1] = c5;
    battle.monsterHp = battle.monsterMaxHp = 30;
    battle.round = 5;
    battle.placedThisRound = 0;
    battle.gameOver = false;
    battle.active = true;
    setOption("settlement", "quick");
    eq("結算：快速模式速度倍率 0.25", settleSpeedFactor(), 0.25);
    const t0 = Date.now();
    await confirmAttack();
    const elapsed = Date.now() - t0;
    eq("結算：快速模式傷害正確", battle.monsterHp, 26);
    ok("結算：快速模式明顯比預設逐張快（" + elapsed + "ms）", elapsed < 1200);

    // 收尾：回到預設
    setOption("settlement", "perCard");
    setOption("display", "buffed");
    battle.gameOver = true;
    battle.active = false;
    renderBattle();
  }

  /* ===== 23. 介面修正：怪物特性卡／道具空狀態／地圖路徑 ===== */
  {
    CONFIG.animStepMs = 1; CONFIG.animHitMs = 1;
    newRun();
    await settleAll();
    eq("地圖：新的一局路徑清空", run.path.length, 0);

    // 怪物特性說明卡
    startBattle("normal");
    const def = MONSTER_TYPES[battle.monsterType];
    eq("怪物特性卡：顯示目前怪物的說明", document.getElementById("monster-trait").textContent, def.desc);
    battle.active = false;
    battle.gameOver = true;

    // 道具欄空狀態
    battle.items = [];
    renderItems();
    const itemsEl = document.getElementById("items");
    eq("道具欄：沒有道具時只有一行提示", itemsEl.children.length, 1);
    ok("道具欄：空狀態文字正確", itemsEl.children[0].textContent.indexOf("無可用道具") >= 0);
    ok("道具欄：空狀態樣式套用", String(itemsEl.children[0].className).indexOf("items-empty") >= 0);

    // 地圖路徑：走過的節點與連線
    newRun();
    enterNode(0, 0);
    eq("地圖：進入節點會記錄路徑", run.path.length, 1);
    finishNode();
    const next = run.reachable[0];
    ok("地圖：完成節點後有下一層可走", !!next && next.layer === 1);
    enterNode(next.layer, next.index);
    eq("地圖：路徑累積成兩步", run.path.length, 2);
    ok("地圖：isNodeDone 認得走過的節點", isNodeDone(0, 0) === true && isNodeDone(0, 1) === false);
    ok("地圖：isLinkPassed 認得走過的連線", isLinkPassed(0, 0, next.index) === true);
    renderMap();
    const mapKids = document.getElementById("map").children;
    ok("地圖：走過的節點有 done 樣式", mapKids.some(c => String(c.className) === "node done"));
    ok("地圖：走過的連線有 passed 樣式", mapKids.some(c => String(c.className).indexOf("passed") >= 0));
    ok("地圖：目前所在節點有 current 樣式",
      mapKids.some(c => String(c.className).indexOf("node") === 0 && String(c.className).indexOf("current") >= 0));

    battle.active = false;
    battle.gameOver = true;
    battle.items = [];
    newRun();
    await settleAll();
  }

  /* ===== 24. 戰鬥雙鏡頭（觀戰／出牌） ===== */
  {
    CONFIG.animStepMs = 1; CONFIG.animHitMs = 1;
    newRun();
    await settleAll();
    startBattle("normal");
    const viewEl = document.getElementById("battle-view");

    ok("鏡頭：進戰鬥預設觀戰鏡頭", battle.view === "stage");
    ok("鏡頭：容器帶 view-stage 樣式", viewEl.classList.contains("view-stage") && !viewEl.classList.contains("view-play"));

    // 點棋盤（撿起來）→ 出牌鏡頭
    T.byId["board-catcher"].dispatch("click");
    ok("鏡頭：點棋盤切到出牌鏡頭", battle.view === "play");
    ok("鏡頭：容器切換成 view-play", viewEl.classList.contains("view-play") && !viewEl.classList.contains("view-stage"));

    // 眼睛 → 回觀戰
    T.byId["eye-btn"].dispatch("click");
    ok("鏡頭：眼睛回到觀戰", battle.view === "stage");

    // 道具抽屜
    battle.items = [{ ...makeCard({ type: "func", func: "heal" }) }];
    battle.itemUsesLeft = 1;
    renderBattle();
    document.getElementById("items").classList.add("hidden");
    toggleItemDrawer();
    ok("道具抽屜：點一下打開", !document.getElementById("items").classList.contains("hidden"));
    ok("道具抽屜：按鈕標記開啟", document.getElementById("item-drawer-btn").classList.contains("open"));
    toggleItemDrawer();
    ok("道具抽屜：再點關閉", document.getElementById("items").classList.contains("hidden"));

    // 結算：自動切回觀戰、傷害面板逐擊累加
    resetDamageShown();
    eq("傷害面板：開始時歸零", document.getElementById("damage-total").textContent, "0");
    setBattleView("play");
    battle.board = newBoard();
    battle.hand = [];
    const d1 = makeCard({ type: "number", min: 5, max: 5 }); d1.value = 5;
    const d2 = makeCard({ type: "number", min: 7, max: 7 }); d2.value = 7;
    battle.board[0][0] = d1;
    battle.board[0][1] = d2;
    battle.monsterType = "slime";
    battle.monsterHp = battle.monsterMaxHp = 60;
    battle.roundPierceMult = 1;
    battle.gameOver = false;
    battle.active = true;
    setOption("settlement", "perCard");
    await confirmAttack();
    await sleepMs(60);
    ok("結算：按下攻擊自動切到觀戰鏡頭", battle.view === "stage");
    eq("傷害面板：顯示本次結算總傷害", document.getElementById("damage-total").textContent, "12");
    eq("傷害面板：累計數字與實際扣血一致", battle.monsterMaxHp - battle.monsterHp, 12);
    eq("傷害面板：小字標成回合合計", document.getElementById("damage-note").textContent, "本回合合計");

    // 換鏡頭不會清掉已顯示的傷害
    setBattleView("play");
    setBattleView("stage");
    eq("傷害面板：切換鏡頭後數字保留", document.getElementById("damage-total").textContent, "12");

    battle.active = false;
    battle.gameOver = true;
    battle.items = [];
    setOption("settlement", "perCard");
    newRun();
    await settleAll();
  }

  /* ===== 25. 怪物死亡演出 ===== */
  {
    CONFIG.animStepMs = 1; CONFIG.animHitMs = 1;
    newRun();
    await settleAll();
    startBattle("normal");
    battle.tutorial = false;   // 走正式勝利分支（獎勵畫面），不是教學勝利

    ok("死亡：有 playMonsterDeath", typeof playMonsterDeath === "function");
    ok("死亡：有 clearMonsterDeathMarks", typeof clearMonsterDeathMarks === "function");
    ok("死亡：擊破音效 slay 存在", !!SFX_SYNTH.slay);
    eq("死亡：演出時間可由 CONFIG 調整", typeof CONFIG.animDeathMs, "number");

    const avatar = document.getElementById("monster-avatar");
    const mBoard = document.getElementById("monster-board");
    const scene = document.getElementById("stage-scene");

    // 一張 50 點的卡直接打死 20 HP 的怪
    const realConfetti = victoryConfetti;
    victoryConfetti = () => {};   // 測試不發彩帶，省下 28 個 4 秒 timer
    battle.board = newBoard();
    battle.hand = [];
    battle.monsterHp = battle.monsterMaxHp = 20;
    battle.gameOver = false;
    battle.active = true;
    const killer = makeCard({ type: "number", min: 50, max: 50 });
    killer.value = 50;
    battle.board[1][1] = killer;
    setOption("settlement", "perCard");
    await confirmAttack();
    await sleepMs(50);

    ok("死亡：頭像加上 monster-death", avatar.classList.contains("monster-death"));
    ok("死亡：陣型加上 monster-board-dead", mBoard.classList.contains("monster-board-dead"));
    ok("死亡：聚光燈熄滅 stage-dark", scene.classList.contains("stage-dark"));
    eq("死亡：傷害面板標成擊破", document.getElementById("damage-note").textContent, "擊破！");
    eq("死亡：怪物血歸零", battle.monsterHp, 0);
    ok("死亡：普通戰鬥擊破後彈出戰後商店（卡包抽卡）",
      !document.getElementById("post-shop").classList.contains("hidden"));
    // 此戰鬥未經地圖節點（直接 startBattle），不呼叫 closePostShop（會走 finishNode）
    document.getElementById("post-shop").classList.add("hidden");
    ok("死亡：演出結束才進勝利（animating 已關）", battle.animating === false);
    victoryConfetti = realConfetti;

    // 下一場戰鬥要把演出痕跡清掉（怪物復活、燈亮回來）
    startBattle("normal");
    ok("死亡：下一場清掉 monster-death", !avatar.classList.contains("monster-death"));
    ok("死亡：下一場清掉 board-dead", !mBoard.classList.contains("monster-board-dead"));
    ok("死亡：下一場舞台燈亮回來", !scene.classList.contains("stage-dark"));

    battle.active = false;
    battle.gameOver = true;
    newRun();
    await settleAll();
  }

  /* ===== 26. 回合彈窗（每回合開始彈出「回合 N」） ===== */
  {
    CONFIG.animStepMs = 1; CONFIG.animHitMs = 1;
    newRun();
    await settleAll();
    startBattle("normal");

    ok("回合彈窗：有 showRoundBanner", typeof showRoundBanner === "function");
    const banner = document.getElementById("round-banner");
    ok("回合彈窗：進戰鬥就彈出", banner.classList.contains("show"));
    eq("回合彈窗：第一回合標記", banner.getAttribute("aria-label"), "第 1 回合");
    ok("回合彈窗：掛在 body 上（不影響畫面結構）", banner.parent === document.body);

    // 打完一回合 → 下一個回合的彈窗要遞增
    battle.board = newBoard();
    battle.hand = [];
    battle.monsterHp = battle.monsterMaxHp = 999;
    battle.active = true;
    battle.gameOver = false;
    const shot = makeCard({ type: "number", min: 5, max: 5 });
    shot.value = 5;
    battle.board[0][0] = shot;
    await confirmAttack();
    eq("回合彈窗：新回合遞增", banner.getAttribute("aria-label"), "第 2 回合");

    showRoundBanner(7);
    eq("回合彈窗：指定回合數", banner.getAttribute("aria-label"), "第 7 回合");

    battle.active = false;
    battle.gameOver = true;
    newRun();
    await settleAll();
  }

  /* ===== 30. 英文語言包（i18n）：獨立檔案、可切換、可刪除 ===== */
  {
    ok("i18n：語言包已載入（js/lang-en.js）", typeof LANG_EN === "object" && !!LANG_EN.ui && !!LANG_EN.data);
    ok("i18n：預設語言＝中文", OPTIONS.lang === "zh" && I18N.lang === "zh");

    // 字典完整性：所有遊戲元素都有英文
    eq("i18n：機制卡英文全到齊", Object.keys(MECHANISMS).filter(k => !(LANG_EN.data.cards[k] && LANG_EN.data.cards[k].name)).length, 0);
    eq("i18n：功能卡英文全到齊", Object.keys(FUNC_CARDS).filter(k => !(LANG_EN.data.funcs[k] && LANG_EN.data.funcs[k].name)).length, 0);
    eq("i18n：特殊骰英文全到齊", Object.keys(DICE_TRAITS).filter(k => !(LANG_EN.data.dice[k] && LANG_EN.data.dice[k].name)).length, 0);
    eq("i18n：怪物英文全到齊", Object.keys(MONSTER_TYPES).filter(k => !(LANG_EN.data.monsters[k] && LANG_EN.data.monsters[k].name)).length, 0);
    eq("i18n：節點英文全到齊", Object.keys(NODE_NAMES).filter(k => !LANG_EN.data.nodes[k]).length, 0);
    eq("i18n：卡包英文全到齊", POST_PACKS.filter(p => !(LANG_EN.data.packs[p.kind] && LANG_EN.data.packs[p.kind].name)).length, 0);

    // 切到英文：資料層立即生效、DOM 文字跟著翻
    setOption("lang", "en");
    eq("i18n：切到英文（OPTIONS.lang）", OPTIONS.lang, "en");
    // 字串與模板翻譯（英文模式下才啟用）
    eq("i18n：靜態字串翻譯", I18N.t("確認攻擊"), "Confirm Attack");
    eq("i18n：動態模板：回合", I18N.t("第 3 回合"), "Turn 3");
    eq("i18n：動態模板：怪物意圖", I18N.t("下回合: 攻擊 2"), "Next turn: Attack 2");
    eq("i18n：動態模板：行動點", I18N.t("行動點：2 / 2"), "Action Points: 2 / 2");
    eq("i18n：查無字串時維持原文", I18N.t("不存在的句子"), "不存在的句子");
    eq("i18n：機制卡名稱變英文", MECHANISMS.berserk.name, "Berserk");
    ok("i18n：機制卡描述變英文", MECHANISMS.overclock.desc.indexOf("×2.4") >= 0 && MECHANISMS.overclock.desc.indexOf("Adjacent") >= 0);
    eq("i18n：功能卡名稱變英文", FUNC_CARDS.heal.name, "Heal");
    eq("i18n：骰子名稱變英文", DICE_TRAITS.twin.name, "Twin Die");
    eq("i18n：怪物名稱變英文", MONSTER_TYPES.frost.name, "Frost Mage");
    eq("i18n：節點名稱變英文", NODE_NAMES.battle, "Battle");
    const spanEl = __test.makeEl("span");
    spanEl.textContent = "開始遊戲";
    const titleScreen = document.getElementById("screen-title");
    titleScreen.appendChild(spanEl);
    I18N.apply(titleScreen);
    eq("i18n：DOM 文字節點翻譯", spanEl.textContent, "Start Game");
    spanEl.remove();

    // 切回中文：資料層完整還原
    setOption("lang", "zh");
    eq("i18n：切回中文（OPTIONS.lang）", OPTIONS.lang, "zh");
    eq("i18n：機制卡名稱還原", MECHANISMS.berserk.name, "狂暴");
    eq("i18n：功能卡名稱還原", FUNC_CARDS.heal.name, "治療");
    eq("i18n：骰子名稱還原", DICE_TRAITS.twin.name, "雙子骰");
    eq("i18n：怪物名稱還原", MONSTER_TYPES.frost.name, "冰霜法師");
    eq("i18n：節點名稱還原", NODE_NAMES.battle, "戰鬥");
  }

  /* ===== v1.4.0 局內聖物／平衡調整／熔合即時預覽 ===== */
  {
    // 聖物表結構與上限
    eq("聖物：首批 6 個", Object.keys(RELICS).length, 6);
    eq("聖物：單局上限 5 個", MAX_RELICS, 5);
    run.relics = [];
    ok("聖物：給予成功", grantRelic("adrenaline") === true);
    ok("聖物：不重複給予", grantRelic("adrenaline") === false);
    ["vampire_clock", "crucible", "supercoil", "fuse"].forEach(id => grantRelic(id));
    eq("聖物：上限內可持有 5 個", run.relics.length, 5);
    ok("聖物：超過上限不再給予", grantRelic("ice_hammer") === false);
    ok("聖物：全持有時不掉落", randomRelicDrop() === null);

    // 不穩定骰：奇數變 1 並補償抽 1 張；偶數 ×1.5 不變
    const chaosOdd = newBoard();
    chaosOdd[0][0] = { type: "number", min: 1, max: 6, value: 3, dice: "chaos", level: 0 };
    const oddRes = calculateDamage(chaosOdd);
    eq("不穩定骰：奇數變 1（不再歸零）", oddRes.numbers[0].value, 1);
    eq("不穩定骰：奇數補償抽 1 張", oddRes.chaosLucky, 1);
    const chaosEven = newBoard();
    chaosEven[0][0] = { type: "number", min: 1, max: 6, value: 4, dice: "chaos", level: 0 };
    const evenRes = calculateDamage(chaosEven);
    eq("不穩定骰：偶數 ×1.5", evenRes.numbers[0].value, 6);
    eq("不穩定骰：偶數不補償", evenRes.chaosLucky, 0);

    // 吸血鬼懷錶：結算後回復總傷害 10% 行動值
    run.relics = ["vampire_clock"];
    run.act = 10; run.maxAct = 50;
    relicsOnDamagePhase({ total: 30, mechs: [] });
    eq("吸血鬼懷錶：回復總傷害 10% 行動值", run.act, 13);

    // 超導線圈：場上每張機制卡追加 2 傷害
    run.relics = ["supercoil"];
    const coilRes = { total: 10, mechs: [{}, {}] };
    relicsOnDamagePhase(coilRes);
    eq("超導線圈：每張機制卡追加 2 傷害", coilRes.total, 14);
    eq("超導線圈：標記本次追加量", coilRes.relicSupercoil, 4);

    // 破冰重錘：回合開始清空凍結格
    run.relics = ["ice_hammer"];
    battle.board = newBoard();
    battle.hand = [];
    battle.frozenCells = new Set(["1,1", "2,2"]);
    relicsOnTurnStart();
    eq("破冰重錘：凍結格全清", battle.frozenCells.size, 0);

    // 腎上腺素注射器：被打中抽 1 張（每回合限 1 次）
    run.relics = ["adrenaline"];
    battle.relicAdrenalineUsed = false;
    battle.hand = [];
    battle.discardPile = [];
    battle.drawPile = [
      makeCard({ type: "number", min: 1, max: 6 }),
      makeCard({ type: "number", min: 2, max: 8 }),
    ];
    relicsOnTakeDamage({ amount: 5 });
    eq("腎上腺素：被打中抽 1 張", battle.hand.length, 1);
    relicsOnTakeDamage({ amount: 5 });
    eq("腎上腺素：每回合限 1 次", battle.hand.length, 1);

    // 煉金術士坩堝：融合成功 +8 金幣
    run.relics = ["crucible"];
    run.gold = 0;
    relicsOnFusionSuccess();
    eq("煉金坩堝：融合成功 +8 金幣", run.gold, 8);

    // 過載保險絲：結算不收集冷卻；抽牌也不減半（無保險絲時照常）
    run.relics = ["fuse"];
    const fuseBoard = newBoard();
    fuseBoard[1][1] = { type: "mech", mech: "overclock", level: 0 };
    fuseBoard[0][0] = { type: "number", min: 4, max: 8, value: 6, level: 0, uid: 999 };
    eq("過載保險絲：結算不收集冷卻", calculateDamage(fuseBoard).chill.length, 0);
    battle.chilledUids = new Set([999]);
    battle.hand = []; battle.discardPile = [];
    battle.drawPile = [{ type: "number", min: 4, max: 8, value: 6, level: 0, uid: 999 }];
    drawCards(1);
    ok("過載保險絲：抽牌不受冷卻影響", battle.chilledUids.has(999) === true);
    run.relics = [];
    eq("過載（無保險絲）：收集冷卻", calculateDamage(fuseBoard).chill.length, 1);
    battle.chilledUids = new Set([998]);
    battle.hand = []; battle.discardPile = [];
    battle.drawPile = [{ type: "number", min: 6, max: 6, value: 6, level: 0, uid: 998 }];
    drawCards(1);
    eq("過載（無保險絲）：抽牌減半", battle.hand[0].value, 3);
    ok("過載（無保險絲）：冷卻被消耗", battle.chilledUids.has(998) === false);

    // 不穩定骰補償：落空計入 pending，回合結束重抽後補抽（結算當下抽會被立刻丟棄）
    battle.chaosDrawPending = 2;
    battle.hand = []; battle.discardPile = [];
    battle.drawPile = [
      makeCard({ type: "number", min: 1, max: 6 }),
      makeCard({ type: "number", min: 2, max: 8 }),
    ];
    consumeChaosDrawPending();
    eq("不穩定骰：補償多抽 2 張", battle.hand.length, 2);
    eq("不穩定骰：補償後 pending 歸零", battle.chaosDrawPending, 0);

    // 蓄力骰：被打中蓄能層數 -1（最低 0），數值保留
    run.relics = [];
    battle.hand = [makeCard({ type: "number", min: 4, max: 8, dice: "charge" })];
    battle.hand[0].chargeRounds = 2;
    battle.hand[0].primed = true;
    battle.hand[0].value = 15;
    resetChargedDiceOnHurt();
    eq("蓄力骰：被打中蓄能 2→1", battle.hand[0].chargeRounds, 1);
    ok("蓄力骰：數值保留不歸零", battle.hand[0].value === 15);
    ok("蓄力骰：過載解除（2 層才過載）", battle.hand[0].primed === false);
    battle.hand[0].chargeRounds = 1;
    battle.hand[0].primed = false;
    resetChargedDiceOnHurt();
    eq("蓄力骰：蓄能最低 0", battle.hand[0].chargeRounds, 0);

    // 聖物掉落：精英／BOSS 勝利給 1 個，普通戰不給
    run.relics = [];
    const dropped = relicsOnBattleWin("elite");
    ok("聖物：精英勝利掉落 1 個", typeof dropped === "string" && run.relics.length === 1);
    ok("聖物：普通戰不掉落", relicsOnBattleWin("normal") === null && run.relics.length === 1);

    // 側欄渲染：聖物列顯示＋Tooltip（title 屬性）
    run.relics = ["adrenaline"];
    run.passives = { hand: 0, recover: 0, shield: 0 };
    renderBattleSide();
    const relicHtml = T.byId["side-relic-body"].innerHTML;
    ok("側欄：聖物顯示在欄位", relicHtml.indexOf("腎上腺素注射器") >= 0);
    ok("側欄：聖物列有 Tooltip（title＋效果說明）",
      relicHtml.indexOf("title=") >= 0 && relicHtml.indexOf("受到怪物攻擊後") >= 0);

    // 熔合即時預覽：選主材料後掃過副材料 → 懸浮預覽；點擊後轉正式面板
    run.relics = [];
    newRun();
    deckBusy = false;
    run.deck = [
      makeCard({ type: "number", min: 1, max: 6 }),
      makeCard({ type: "number", min: 2, max: 8 }),
    ];
    run.deckScreenMode = "rest-merge";
    deckPickIndex = -1;
    renderDeckList();
    deckCardClick(0);   // 選主材料（第一張）
    const secondCard = document.getElementById("deck-list").children[1].firstChild;
    secondCard.dispatch("mouseenter");   // 點第二張「前」即時預覽產物
    ok("熔合：即時預覽面板出現（點第二張前）", mergeHoverEl != null);
    ok("熔合：即時預覽不含確認按鈕", mergeHoverEl.children.every(c => c.className !== "mp-btns"));
    ok("熔合：即時預覽顯示產物卡", mergeHoverEl.children.some(c => c.className === "mp-row"));
    secondCard.dispatch("mouseleave");
    ok("熔合：移開滑鼠收起即時預覽", mergeHoverEl === null);
    deckCardClick(1);   // 點下副材料 → 正式預覽（含確認／交換順序）
    ok("熔合：點副材料後轉正式預覽面板", mergePreviewEl != null);
    ok("熔合：正式面板有確認按鈕", mergePreviewEl.children.some(c => c.className === "mp-btns"));
    if (mergePreviewEl && mergePreviewEl.remove) mergePreviewEl.remove();
    mergePreviewEl = null;
    run.deckScreenMode = null;
    deckPickIndex = -1;
  }

  /* ===== v1.4.2 結算時序硬化：連點／戰地熔合連鎖／提前擊殺／快速模式 ===== */
  {
    const savedStep = CONFIG.animStepMs, savedHit = CONFIG.animHitMs;
    CONFIG.animStepMs = 1; CONFIG.animHitMs = 1;
    OPTIONS.settlement = "perCard";

    // ── 單元：orbBarrage 跳過無效格子時，onLand 索引不錯位 ──
    {
      const shots = [
        { el: __test.makeEl("div"), label: 11 },
        { el: null, label: 99 },   // el 為 null → 應被安全跳過，不落地也不炸
        { el: __test.makeEl("div"), label: 22 },
      ];
      const landed = [];
      await orbBarrage(shots, T.byId["monster-avatar"], {
        duration: 5, stagger: 5,
        onLand: (i) => landed.push(shots[i].label),
      });
      eq("時序：無效格彈道安全跳過（只落地 2 顆）", landed.length, 2);
      ok("時序：onLand 拿原始索引（跳過不錯位）", landed[0] === 11 && landed[1] === 22);
    }

    // ── 情境 1：連點確認攻擊 → 只結算一次、回合結束棋盤無殘留 ──
    newRun();
    startBattle("normal");
    await settleAll(4000);
    battle.monsterType = "slime";
    battle.monsterExtraTrait = null;
    battle.monsterMaxHp = 999; battle.monsterHp = 999;
    battle.monsterDmg = 1;
    run.act = 50; run.maxAct = 50;
    battle.hand = []; battle.discardPile = []; battle.drawPile = [];
    battle.board = newBoard();
    battle.board[0][0] = { type: "number", min: 5, max: 5, value: 5, level: 0, uid: uidSeq++ };
    battle.board[0][1] = { type: "number", min: 6, max: 6, value: 6, level: 0, uid: uidSeq++ };
    battle.board[1][0] = { type: "mech", mech: "boost", level: 0 };
    renderBattle();
    const expectOnce = calculateDamage(battle.board, { warp: false, warpAdd: 0 });
    const roundBefore = battle.round;
    const genBefore = battle.animGen;
    confirmAttack();   // 不 await：模擬連點
    confirmAttack();
    await settleAll(6000);
    eq("連點：只消耗一個回合", battle.round, roundBefore + 1);
    eq("連點：傷害只結算一次", battle.monsterHp, 999 - expectOnce.total);
    ok("連點：結算鎖已解除", battle.animating === false);
    ok("連點：回合結束棋盤清空無殘留", battle.board.flat().every(c => c === null));
    ok("連點：結算遞增動畫世代", battle.animGen > genBefore);

    // ── 情境 2：戰地熔合後接續多段連鎖結算 ──
    battle.monsterMaxHp = 999; battle.monsterHp = 999;
    battle.monsterDmg = 1;
    run.act = 50;
    battle.hand = []; battle.discardPile = []; battle.drawPile = [];
    battle.board = newBoard();
    battle.board[0][0] = { type: "number", min: 1, max: 6, value: 3, level: 0, uid: uidSeq++ };
    battle.board[0][1] = { type: "number", min: 2, max: 8, value: 6, level: 0, uid: uidSeq++ };
    battle.board[2][1] = { type: "mech", mech: "chain", level: 0 };
    battle.board[1][0] = { type: "number", min: 2, max: 2, value: 2, level: 0, uid: uidSeq++ };
    battle.board[1][1] = { type: "number", min: 2, max: 2, value: 2, level: 0, uid: uidSeq++ };
    battle.board[1][2] = { type: "number", min: 2, max: 2, value: 2, level: 0, uid: uidSeq++ };
    battle.board[2][0] = { type: "number", min: 2, max: 2, value: 2, level: 0, uid: uidSeq++ };
    renderBattle();
    await confirmAttack();
    await settleAll(6000);
    ok("熔合+連鎖：戰地熔合有發生", T.byId["log"].innerHTML.indexOf("戰地熔合") >= 0);
    ok("熔合+連鎖：產物（精準骰）進牌組", run.deck.some(c => c.dice === "precise"));
    ok("熔合+連鎖：多段引爆波有結算", T.byId["log"].innerHTML.indexOf("引爆") >= 0);
    ok("熔合+連鎖：總傷害落地（含餘震）", battle.monsterHp < 970);
    ok("熔合+連鎖：回合結束棋盤無殘留", battle.board.flat().every(c => c === null));

    // ── 情境 3：結算中途提前擊殺（彈道未播完 → 死亡演出 → 商店） ──
    battle.monsterType = "slime";
    battle.monsterMaxHp = 5; battle.monsterHp = 5;   // 第一顆彈道 9 點就打死
    battle.monsterDmg = 1;
    run.act = 50;
    battle.hand = []; battle.discardPile = []; battle.drawPile = [];
    battle.board = newBoard();
    battle.board[0][0] = { type: "number", min: 9, max: 9, value: 9, level: 0, uid: uidSeq++ };
    battle.board[0][1] = { type: "number", min: 8, max: 8, value: 8, level: 0, uid: uidSeq++ };
    battle.board[0][2] = { type: "number", min: 7, max: 7, value: 7, level: 0, uid: uidSeq++ };
    battle.board[1][0] = { type: "number", min: 6, max: 6, value: 6, level: 0, uid: uidSeq++ };
    battle.board[1][1] = { type: "mech", mech: "chain", level: 0 };   // 周圍湊滿 → 餘震排在後段
    renderBattle();
    await confirmAttack();
    await settleAll(6000);
    eq("提前擊殺：怪物 HP 歸零", battle.monsterHp, 0);
    ok("提前擊殺：戰鬥結束", battle.active === false && battle.gameOver === true);
    ok("提前擊殺：普通戰開啟戰後商店", !T.byId["post-shop"].classList.contains("hidden"));
    // 飛快開下一場（模擬秒買秒開）：殘留計時器不得回頭改新怪物／新棋盤
    startBattle("normal");
    const freshHp = battle.monsterHp;
    await sleepMs(200);   // 給所有殘留 setTimeout 機會發作
    ok("提前擊殺：殘留計時器不影響新戰鬥血量", battle.monsterHp === freshHp);
    ok("提前擊殺：新場棋盤乾淨無殘留", battle.board.flat().every(c => c === null));

    // ── 情境 4：快速結算模式（跳過邏輯）同樣乾淨收尾 ──
    battle.monsterType = "slime";        // 固定怪物：隨機抽到石像鬼（每張 -3）會讓期望值飄
    battle.monsterExtraTrait = null;
    battle.monsterMaxHp = 999; battle.monsterHp = 999;
    battle.monsterDmg = 1;
    run.act = 50;
    battle.hand = []; battle.discardPile = []; battle.drawPile = [];
    battle.board = newBoard();
    battle.board[0][0] = { type: "number", min: 5, max: 5, value: 5, level: 0, uid: uidSeq++ };
    renderBattle();
    OPTIONS.settlement = "quick";
    await confirmAttack();
    await settleAll(4000);
    eq("快速模式：傷害一次落地", battle.monsterHp, 994);
    ok("快速模式：回合結束棋盤清空", battle.board.flat().every(c => c === null));
    ok("快速模式：結算鎖已解除", battle.animating === false);

    OPTIONS.settlement = "perCard";   // 還原預設
    CONFIG.animStepMs = savedStep; CONFIG.animHitMs = savedHit;
  }

  /* ===== v1.4.x 結算狀態分離／回合歸零（AI 2） ===== */
  {
    // ① 結算中棋盤歸結算管線所有：placeCardAt 直接拒收
    startBattle("normal");
    battle.monsterType = "slime";
    battle.monsterExtraTrait = null;
    battle.monsterMaxHp = 9999; battle.monsterHp = 9999; battle.monsterDmg = 1;
    run.act = 50;
    battle.hand = []; battle.discardPile = []; battle.drawPile = [];
    battle.board = newBoard();
    renderBattle();
    eq("新戰鬥結算狀態為 PLANNING", battle.phase, "PLANNING");
    battle.phase = "SETTLING";
    const probe = { type: "number", min: 2, max: 2, value: 2, level: 0, uid: uidSeq++ };
    placeCardAt(probe, 3, 3);
    ok("結算中 placeCardAt 拒收（棋盤不被改動）", !battle.board.flat().some(c => c && c.uid === probe.uid));
    battle.phase = "PLANNING";

    // ② 連點確認攻擊／切鏡頭：同一時間只允許一條結算管線
    battle.board[0][0] = { type: "number", min: 5, max: 5, value: 5, level: 0, uid: uidSeq++ };
    renderBattle();
    const roundBefore = battle.round;
    await Promise.all([confirmAttack(), confirmAttack()]);
    await settleAll(4000);
    eq("連點確認攻擊只結算一次", battle.round - roundBefore, 1);
    ok("回合結束後結算鎖解除", battle.phase === "PLANNING" && battle.animating === false);

    // ③ 回合結束：多格卡只進棄牌堆 1 次、臨時卡與吞噬卡不回流、凍結格清空
    const multiKeys = Object.keys(MECHANISMS).filter(k => {
      const d = MECHANISMS[k];
      return ((d.w || 1) > 1 || (d.h || 1) > 1) && !(d.req && d.req.cost);
    });
    const bigKey = multiKeys[0] || "chain";
    startBattle("normal");
    battle.monsterType = "slime";
    battle.monsterExtraTrait = null;
    battle.monsterMaxHp = 99999; battle.monsterHp = 99999; battle.monsterDmg = 1;
    run.act = 50;
    battle.hand = []; battle.discardPile = []; battle.drawPile = [];
    battle.board = newBoard();
    const big = { type: "mech", mech: bigKey, level: 0, uid: uidSeq++ };
    placeCardAt(big, 0, 0);
    const tmpCard = { type: "number", min: 6, max: 6, value: 6, level: 0, temp: true, uid: uidSeq++ };
    placeCardAt(tmpCard, 2, 3);
    const eaten = { type: "number", min: 4, max: 4, value: 4, level: 0, uid: uidSeq++ };
    placeCardAt(eaten, 3, 1);
    eaten.devoured = true;          // 模擬吞噬者已永久移除
    battle.frozenCells.add("3,3");
    renderBattle();
    await confirmAttack();
    await settleAll(4000);
    // 回合結束會把棄牌堆重洗回抽牌堆，所以三堆一起算「回流張數」
    const countUid = (uid) => battle.discardPile.concat(battle.drawPile, battle.hand)
      .filter(c => c && c.uid === uid).length;
    eq("多格卡回合結束只回流 1 張（副格不重複入堆）", countUid(big.uid), 1);
    eq("臨時複製卡不回流牌組", countUid(tmpCard.uid), 0);
    eq("吞噬卡不回流牌組", countUid(eaten.uid), 0);
    ok("回合結束棋盤全空（含多格副格）", battle.board.flat().every(c => c === null));
    eq("回合結束凍結格清空", battle.frozenCells.size, 0);
    ok("新回合結算鎖狀態乾淨", battle.phase === "PLANNING" && battle.animating === false);
  }

  return results;
})()
`;

(async () => {
  let results;
  try {
    results = await vm.runInContext(TEST_CODE, ctx, { filename: "test-body.js" });
  } catch (e) {
    console.error("測試執行時發生未捕捉例外：", e);
    process.exitCode = 1;
    return;
  }

  let pass = 0, fail = 0;
  for (const [okc, name] of results) {
    if (okc) { pass++; console.log("  PASS  " + name); }
    else { fail++; console.log("  FAIL  " + name); }
  }

  /* ---------- 靜態檔案檢查（HTML / CSS） ---------- */
  const staticChecks = [];
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const css = fs.readFileSync(path.join(ROOT, "css/style.css"), "utf8");
  const htmlChecks = [
    ['id="rest-remove-btn"', "index.html 有休息點刪牌按鈕"],
    ['id="rest-merge-btn"', "index.html 有休息點熔合按鈕"],
    ['id="deck-msg"', "index.html 牌組畫面有訊息行"],
    ["rest-choices", "index.html 休息點有 rest-choices 容器"],
    ['id="sfx-btn"', "index.html 有音效開關按鈕"],
    ["js/audio.js", "index.html 載入 audio.js"],
    ['id="guide"', "index.html 有燈燈提示框"],
    ["js/tutorial.js", "index.html 載入 tutorial.js"],
    ['id="title-mascot"', "index.html 主畫面有吉祥物"],
    ['id="options-btn"', "index.html 有選項按鈕"],
    ['id="options-modal"', "index.html 有選項面板"],
    ["js/options.js", "index.html 載入 options.js"],
    ['id="battle-view"', "index.html 有雙鏡頭容器"],
    ['id="board-catcher"', "index.html 有棋盤點擊層（撿起來）"],
    ['id="eye-btn"', "index.html 有眼睛按鈕"],
    ['id="damage-total"', "index.html 有傷害面板"],
    ['id="item-drawer-btn"', "index.html 有道具抽屜按鈕"],
    ['id="stage-scene"', "index.html 有聚光燈舞台"],
    ['class="spotlight-pool"', "index.html 有聚光燈光池"],
    ['id="bg-lift"', "index.html 有城市黃昏電梯背景"],
    ['class="lift-sky"', "index.html 有夜空層"],
    ['class="lift-car"', "index.html 有電梯車廂內框"],
    ['id="player-hp-wrap"', "index.html 行動值條有 id（教學聚焦用）"],
    ['id="guide-arrow"', "index.html 有教學箭頭"],
    ['id="shop-refresh-btn"', "index.html 商店有重新進貨按鈕"],
    ['id="shop-passives"', "index.html 商店有永久強化區"],
  ];
  const cssChecks = [
    [".card.service.remove", "CSS 有刪牌服務卡樣式"],
    [".card.service.merge", "CSS 有熔合服務卡樣式"],
    [".card.burn-out", "CSS 有刪牌燒毀動畫"],
    [".fx-merge-ring", "CSS 有熔合光環"],
    [".card.merge-flash", "CSS 有熔合閃光"],
    [".card.remove-pick", "CSS 有刪牌選取框"],
    [".card.merge-pick", "CSS 有熔合選取框"],
    [".confetti", "CSS 有勝利彩帶"],
    ["#player-hp.low", "CSS 有低血量脈衝"],
    [".rest-choices", "CSS 有休息點版面"],
    ["#bg-lift", "CSS 有電梯背景"],
    [".lift-sky", "CSS 有夜空層"],
    ["#101c33 34%", "CSS 夜空色帶呼應霓虹底"],
    [".lift-car", "CSS 有車廂內框樣式"],
    ["background: #101c33", "CSS 怪物霓虹近黑底"],
    ["border: 3px solid #ff6ec7", "CSS 怪物粉色霓虹邊框"],
    ["neonFlicker", "CSS 霓虹 flicker 動畫"],
    ["cyanBreath", "CSS 怪物青色呼吸光暈"],
    ["#stage-scene.stage-dark .stage-enemy", "CSS 怪物死後霓虹框變暗"],
    ["image-rendering: pixelated", "CSS 大樓像素放大"],
    ["lift-city-near.svg", "CSS 近景引用城市大樓 SVG"],
    ["lift-city-far.svg", "CSS 遠景引用天際線 SVG"],
    ["#sfx-btn", "CSS 有音效開關樣式"],
    ["width: 1000px", "CSS 介面固定設計寬度"],
    ["min-height: 640px", "CSS 介面固定最小高度"],
    ["height: 136px", "CSS 手牌區固定兩列高度"],
    ["#hand .card", "CSS 手牌卡縮小以容納 7 張"],
    [".items-empty", "CSS 有道具欄空狀態樣式"],
  [".post-pack-choice", "CSS 有機關包三選一選擇列樣式"],
    [".monster-trait", "CSS 有怪物特性說明卡"],
    [".node.done", "CSS 有走過節點樣式"],
    [".link.passed", "CSS 有走過連線樣式"],
    ["height: 440px", "CSS 地圖高度縮短（避免圖例被切）"],
    [".guide-focus", "CSS 有教學操作高亮"],
    [".title-guide", "CSS 有主畫面吉祥物版面"],
    [".cell.buffed", "CSS 有強化數字卡樣式"],
    ["#options-modal", "CSS 有選項面板樣式"],
    [".opt-btn.active", "CSS 有選項選中樣式"],
    [".cell .val-arrow", "CSS 有箭頭呈現樣式"],
    [".view-stage .board-stage", "CSS 有躺著的棋盤樣式"],
    [".view-play .board-stage", "CSS 有立起的棋盤樣式"],
    [".spotlight", "CSS 有聚光燈"],
    [".damage-panel", "CSS 有傷害面板樣式"],
    [".play-side", "CSS 有眼睛／攻擊側欄"],
    [".bv-side .label", "CSS 戰鬥標籤列像素面板"],
    ["intent-danger", "CSS 意圖高危警示"],
    ["intentPulse", "CSS 意圖高危脈衝動畫"],
    ["opacity: .85", "CSS 背景整體淡化"],
    ["#end-detail, #cycle-detail, #screen-reward > p", "CSS 疊背景文字一律白底面板"],
    ["#title-monster { background: transparent; }", "CSS 標題怪物頭像移除藍底座"],
    ["#items.hidden", "CSS 道具抽屜可收合"],
    [".spotlight-pool", "CSS 有聚光燈光池"],
    [".view-play #stage-scene", "CSS 出牌鏡頭用 id 權重蓋掉舞台"],
    [".view-stage .board-catcher", "CSS 觀戰鏡頭棋盤閃爍高光"],
    ["@keyframes boardHint", "CSS 棋盤高光動畫"],
    [".monster-death", "CSS 有怪物死亡動畫"],
    ["@keyframes monsterDeath", "CSS 死亡關鍵影格"],
    [".death-px", "CSS 有死亡像素碎片"],
    ["monster-board-dead", "CSS 陣型跟著碎裂"],
    ["stage-dark", "CSS 聚光燈熄滅"],
    ["#guide-arrow", "CSS 有教學箭頭樣式"],
    ["guideArrowPulse", "CSS 教學箭頭呼吸動畫"],
    ["#guide-arrow.point-left", "CSS 教學箭頭有左指變體（指行動值長條）"],
    ["#player-hp-wrap", "CSS 玩家行動值直式條樣式"],
    ["#player-hp-wrap.last-stand", "CSS 不屈（最後一搏）紅光脈衝"],
    [".passive-row", "CSS 商店永久強化區"],
  ];
  for (const [needle, name] of htmlChecks) {
    const okc = html.indexOf(needle) >= 0;
    staticChecks.push([okc, name]);
    if (okc) pass++; else { fail++; console.log("  FAIL  " + name); }
  }
  for (const [needle, name] of cssChecks) {
    const okc = css.indexOf(needle) >= 0;
    staticChecks.push([okc, name]);
    if (okc) pass++; else { fail++; console.log("  FAIL  " + name); }
  }
  // 棋盤中央的提示文字已移除，改成閃爍高光
  {
    const gone = html.indexOf("點棋盤出牌") < 0;
    staticChecks.push([gone, "棋盤中央提示文字已移除"]);
    if (gone) pass++; else { fail++; console.log("  FAIL  棋盤中央提示文字已移除"); }
  }
  // 休息點的回血按鈕已整組移除
  {
    const gone = html.indexOf("rest-heal-btn") < 0;
    staticChecks.push([gone, "休息點治療（回血）按鈕已移除"]);
    if (gone) pass++; else { fail++; console.log("  FAIL  休息點治療（回血）按鈕已移除"); }
  }
  // 戰鬥中窗外不再停住：背景大樓在戰鬥中照樣滾動
  // 戰鬥中窗外不再停住：背景大樓在戰鬥中照樣滾動
  // （v1.3.4 例外：#battle-view.hitstop 微頓幀允許瞬時暫停 CSS 動畫）
  {
    const pausedHits = css.match(/[\s\S]{0,90}animation-play-state:\s*paused/g) || [];
    const gone = css.indexOf("#bg-lift.stopped .lift-far") < 0 &&
      pausedHits.every(s => s.indexOf("hitstop") >= 0);
    staticChecks.push([gone, "戰鬥中背景持續滾動（不再停住）"]);
    if (gone) pass++; else { fail++; console.log("  FAIL  戰鬥中背景持續滾動（不再停住）"); }
  }
  // 天空藍色底已移除：夜空色帶取代原本的 #0b4375 藍帶
  {
    const gone = css.indexOf("#0b4375 34%") < 0 && css.indexOf("#2f88c4 58%") < 0;
    staticChecks.push([gone, "天空藍色底已移除（換成夜空）"]);
    if (gone) pass++; else { fail++; console.log("  FAIL  天空藍色底已移除（換成夜空）"); }
  }
  // 城市黃昏景色圖檔存在
  for (const f of ["lift-city-far.svg", "lift-city-near.svg"]) {
    const okc = fs.existsSync(path.join(ROOT, "assets", f));
    staticChecks.push([okc, "assets/" + f + " 存在"]);
    if (okc) pass++; else { fail++; console.log("  FAIL  assets/" + f + " 存在"); }
  }
  for (const [okc, name] of staticChecks) if (okc) console.log("  PASS  " + name);

  /* ---------- 縮放：renderBattle 不得再自行量尺寸 ---------- */
  const battleUiSrc = fs.readFileSync(path.join(ROOT, "js/battle-ui.js"), "utf8");
  const mapSrc = fs.readFileSync(path.join(ROOT, "js/map.js"), "utf8");
  const tutorialSrc = fs.readFileSync(path.join(ROOT, "js/tutorial.js"), "utf8");
  const bfSrc = fs.readFileSync(path.join(ROOT, "js/battle-flow.js"), "utf8");
  const fxSrc = fs.readFileSync(path.join(ROOT, "js/fx.js"), "utf8");
  const cardsSrc = fs.readFileSync(path.join(ROOT, "js/cards.js"), "utf8");
  const configSrc = fs.readFileSync(path.join(ROOT, "js/config.js"), "utf8");
  const screensSrc = fs.readFileSync(path.join(ROOT, "js/screens.js"), "utf8");
  const stateSrc = fs.readFileSync(path.join(ROOT, "js/state.js"), "utf8");
  const dragSrc = fs.readFileSync(path.join(ROOT, "js/drag.js"), "utf8");
  const audioSrc = fs.readFileSync(path.join(ROOT, "js/audio.js"), "utf8");
  const mainSrc = fs.readFileSync(path.join(ROOT, "js/main.js"), "utf8");
  const battleSrc = fs.readFileSync(path.join(ROOT, "js/battle.js"), "utf8");
  const jsChecks = [
    [battleUiSrc.indexOf("fitScale") < 0, "js/battle-ui.js 重繪時不再呼叫 fitScale"],
    [mapSrc.indexOf("function scheduleFitScale") >= 0, "js/map.js 有 scheduleFitScale"],
    [mapSrc.indexOf("Math.round(raw * 100) / 100") >= 0, "js/map.js 縮放比例量化"],
    [tutorialSrc.indexOf("function startTutorial") >= 0, "js/tutorial.js 有 startTutorial"],
    [tutorialSrc.indexOf("function finishTutorial") >= 0, "js/tutorial.js 有 finishTutorial"],
    [/warden:[\s\S]{0,80}cardLimit: 3/.test(fs.readFileSync(path.join(ROOT, "js/config.js"), "utf8")),
      "時鐘守衛上限已下修到 3 張"],
    [css.indexOf("zoom:") < 0, "CSS 不再用 body zoom（會跟 fitScale 疊加超出視窗）"],
    [fs.readFileSync(path.join(ROOT, "js/options.js"), "utf8").indexOf("classList.add(\"font-") < 0,
      "js/options.js 字體大小不再掛 body class（縮放統一由 fitScale 計算）"],
    ["block,crit,defeat,hit,hurt,inn,mystery,pickup,place,putdown,round,slay,start,victory".split(",")
      .every(k => fs.existsSync(path.join(ROOT, "assets/audio", k + ".wav"))),
      "assets/audio 14 個音效檔都存在"],
    /* ===== v1.3.0 爽感（測試檔事故重建） ===== */
    [bfSrc.indexOf("ANIM_BUDGET_MS") < 0 && bfSrc.indexOf("animDeadline") < 0 &&
      bfSrc.indexOf("estimateSettleMs") < 0 && bfSrc.indexOf("fxVolleySpeed") < 0,
      "battle-flow.js 已移除結算時長上限"],
    [bfSrc.indexOf("duration: 130,") >= 0 && bfSrc.indexOf("duration: 120,") >= 0,
      "battle-flow.js 彈道飛行 130/120ms"],
    [/const duration = o\.duration \|\| 130;/.test(bfSrc), "battle-flow.js 彈道飛行仍為 130ms"],
    [/autoDetonatePrimedCharges\(\);[\s\S]{0,200}tryFieldMerge\(\);/.test(bfSrc),
      "battle-flow.js 結算前自動引爆＋戰地熔合"],
    [cardsSrc.indexOf("berserkStacked") >= 0, "cards.js 狂暴堆疊結算"],
    [fxSrc.indexOf("function chainStep") >= 0 && fxSrc.indexOf("function chainReset") >= 0,
      "fx.js 連鎖計數（chainStep／chainReset）"],
    [configSrc.indexOf("cornerstone") >= 0 && configSrc.indexOf("fullhouse") >= 0 && configSrc.indexOf("diagonal") >= 0,
      "config.js 三張幾何卡（角岩／戰鼓／稜鏡）"],
    [tutorialSrc.indexOf("dice: \"supernova\"") >= 0, "tutorial.js 教學牌組含超新星骰"],
    /* ===== v1.3.1 效能修復＋提示＋限購 ===== */
    [bfSrc.indexOf("shakeBattleRow") < 0, "battle-flow.js 已移除全畫面震動"],
    [css.indexOf("#battle-view.app-shake") < 0 && css.indexOf(".shake-hard") < 0,
      "CSS 已移除全畫面震動類別"],
    [/\.card\.primed::after/.test(css) && css.indexOf("filter: brightness(1.6) saturate(1.6)") < 0,
      "CSS 過載紅光走 ::after 疊層"],
    [audioSrc.indexOf("_getAudio") >= 0, "audio.js 有音效元素池"],
    [/chainStep[\s\S]{0,700}\.animate\(/.test(fxSrc), "fx.js 連鎖動畫走 WAAPI"],
    [battleUiSrc.indexOf("diceHintParts") >= 0 && battleUiSrc.indexOf("chargeTagHtml") >= 0,
      "battle-ui.js 數字卡種類提示（家族邊框＋圖示＋蓄能）"],
    [stateSrc.indexOf("twinSpawnsThisRound") >= 0, "state.js 雙子骰每回合複製計數"],
    [configSrc.indexOf("每回合最多生 1 張") >= 0, "config.js 特殊骰每回合上限說明"],
    [/icon: "twin", family: "copy"/.test(configSrc), "config.js 特殊骰有 icon＋family"],
    [screensSrc.indexOf("首戰禮") < 0, "screens.js 已取消首戰禮（機關包不再免費）"],
    [/p\.kind === "red" && postShopBought\.has\("red"\)/.test(screensSrc),
      "screens.js 機關包每店限購 1"],
    [dragSrc.indexOf("markScopeCells") >= 0, "drag.js 放置預覽 rowcol／diag／all"],
    /* ===== v1.3.2 連鎖引爆／雷擊共鳴／熔合預覽 ===== */
    [cardsSrc.indexOf("chainWave: true") >= 0, "cards.js 連鎖滿員引爆旗標"],
    [cardsSrc.indexOf("firstMech: true") >= 0, "cards.js 雷擊機制卡共鳴"],
    [configSrc.indexOf("oncePerBattle") < 0, "config.js 雷擊不再每場限 1 次"],
    [configSrc.indexOf("引爆波源") >= 0, "config.js 連鎖說明含滿 4 張引爆"],
    [screensSrc.indexOf("showMergePreview") >= 0, "screens.js 有熔合預覽面板"],
    [screensSrc.indexOf("merge-swap-btn") >= 0, "screens.js 順序敏感配方有交換順序鈕"],
    [screensSrc.indexOf("配方一覽") >= 0, "screens.js 有配方一覽按鈕與彈窗"],
    /* ===== v1.3.3 BOSS 溫和指數 ===== */
    [/hpFactor = nodeType === "boss" \? 1\.6 : randFloat\(1\.5, 3\)/.test(screensSrc),
      "screens.js BOSS 血量溫和指數 ×1.6"],
    /* ===== v1.3.4 打擊感（Juice） ===== */
    [/n >= 50[\s\S]{0,60}big-blast[\s\S]{0,80}n >= 15[\s\S]{0,60}big-hit/.test(fxSrc),
      "fx.js 跳字分層閾值 15/50"],
    [fxSrc.indexOf("function hitSparks") >= 0, "fx.js 核爆像素火花（hitSparks）"],
    [/function monsterHitReact[\s\S]{0,700}brightness\(10\)[\s\S]{0,700}scale\(1\.15,\.85\)/.test(fxSrc),
      "fx.js 受擊白閃 33ms＋擠壓回彈"],
    [/function directionalShake[\s\S]{0,300}Math\.min\(15, \(dmg \|\| 0\) \* 0\.15\)/.test(fxSrc),
      "fx.js 方向性震動（min(15, dmg×0.15)）"],
    [fxSrc.indexOf("function hitstop") >= 0, "fx.js 微頓幀（hitstop）"],
    [bfSrc.indexOf("hitstop(70)") >= 0 && bfSrc.indexOf('sfx.play("thump")') >= 0,
      "battle-flow.js ≥40 傷害：微頓幀＋低頻重擊"],
    [/thump:\s*\{ type: "sawtooth", freq: 95/.test(audioSrc), "audio.js thump 低頻重擊合成音"],
    [/tier === "big-blast" \? 800 : \(tier === "big-hit" \? 650 : 400\)/.test(bfSrc),
      "battle-flow.js 跳字壽命分層 400/650/800ms"],
    [bfSrc.indexOf('text + "!!"') >= 0, "battle-flow.js 核爆跳字 !! 後綴"],
    [/1 \+ Math\.max\(0, chainCount - 1\) \* 0\.08\)/.test(bfSrc),
      "battle-flow.js 連擊升調（+0.08/擊、上限 1.6）"],
    [bfSrc.indexOf("shakeMonster") < 0, "battle-flow.js 舊頭像抖動已移除"],
    [css.indexOf("#ffd24a") >= 0 && /big-hit[\s\S]{0,400}hitPop/.test(css),
      "CSS 重擊跳字金黃＋hitPop 彈性動畫"],
    [/big-blast[\s\S]{0,700}blastSlam \.8s/.test(css), "CSS 核爆跳字 blastSlam 800ms"],
    [/floatUp \.4s ease-in-out/.test(css), "CSS 普通跳字上飄 400ms"],
    [/\.hp-bar-ghost[\s\S]{0,420}\.45s ease \.25s/.test(css) && css.indexOf("background: #ffffff;") >= 0,
      "CSS 白色殘影血條＋250ms 停頓"],
    [/#player-hp-wrap \.hp-bar-ghost \{ transition: height \.5s ease \.25s; \}/.test(css),
      "CSS 玩家直條殘影同步 250ms"],
    [/#battle-view\.hitstop \*/.test(css), "CSS 微頓幀規則（#battle-view.hitstop）"],
    /* ===== v1.3.5 UI 整修（去冗余／縮圖條／徽章／手牌縮放） ===== */
    [html.indexOf("hud-hp") < 0, "HUD 已移除 AP 顯示（行動值以左側直條為準）"],
    [mapSrc.indexOf("const hpEl = document.getElementById(\"hud-hp\")") >= 0,
      "map.js updateHud 相容無 hud-hp 版本"],
    [html.indexOf("id=\"monster-strip\"") >= 0 && html.indexOf("id=\"log-btn\"") >= 0 &&
      html.indexOf("id=\"battle-side\"") >= 0,
      "index.html 有怪物縮圖條／日誌收折鈕／戰情側欄"],
    [battleUiSrc.indexOf("function mechBadgeText") >= 0 && battleUiSrc.indexOf("mechBadgeHtml") >= 0,
      "battle-ui.js 機制卡效果徽章"],
    [battleUiSrc.indexOf("function renderMonsterStrip") >= 0,
      "battle-ui.js 出牌鏡頭怪物縮圖條"],
    [battleUiSrc.indexOf("function renderBattleSide") >= 0, "battle-ui.js 戰情側欄"],
    [battleUiSrc.indexOf("function fitHandRow") >= 0, "battle-ui.js 手牌自動縮放"],
    [battleSrc.indexOf("怪物陣型：下回合造成") < 0, "battle.js 日誌不再重複下回合傷害預告"],
    [mainSrc.indexOf("log-btn") >= 0, "main.js 日誌收折按鈕已綁定"],
    [html.indexOf('id="log-wrap" class="collapsed"') >= 0,
      "index.html 戰鬥日誌預設收折（class=collapsed）"],
    [screensSrc.indexOf("log-btn") >= 0 && screensSrc.indexOf("ping") >= 0,
      "screens.js log() 有新訊息閃爍提示"],
    [css.indexOf("rotateX(24deg)") >= 0, "CSS 觀戰鏡頭透視減弱 44°→24°"],
    [/damage-panel[\s\S]{0,600}left: 10px/.test(css) && /damage-panel[\s\S]{0,600}right: 10px/.test(css) === false,
      "CSS DAMAGE 面板貼著怪物左側（不壓右側戰情面板）"],
    [css.indexOf("width: fit-content") >= 0 && css.indexOf("scrollbar-width: none") >= 0,
      "CSS 手牌框 fit-content＋藏原生捲軸"],
    [css.indexOf("var(--cw, 60px)") >= 0, "CSS 手牌卡寬 --cw 自動縮放"],
    [html.indexOf('id="side-trait-card"') >= 0 && html.indexOf('id="monster-strip"') >= 0 &&
      html.indexOf("side-trait-flex") >= 0 && css.indexOf(".view-play #monster-strip") < 0,
      "3×3 陣型縮圖嵌進怪物特性卡（與文字並排，不再浮在中央）"],
    [css.indexOf(".mech-badge") >= 0 && css.indexOf(".side-card") >= 0 && css.indexOf("#log-btn") >= 0,
      "CSS 徽章／側欄／日誌鈕樣式齊備"],
    /* ===== v1.3.6 戰鬥畫面排版整修 ===== */
    [css.indexOf(".stage-enemy .monster-trait") < 0 &&
      /<div class="stage-enemy">[\s\S]{0,400}?id="monster-board"><\/div>\s*<\/div>/.test(html),
      "移除舞台紫框底部的特性長框（不再壓到 4×4 棋盤）"],
    [/id="battle-side"[\s\S]{0,400}id="log-btn"/.test(html) && /id="battle-side"[\s\S]{0,900}id="side-trait-card"[\s\S]{0,300}id="monster-strip"/.test(html),
      "戰報鈕與特性卡／聖物欄同屬右側垂直面板"],
    [css.indexOf("#log-btn {") >= 0 && /#log-btn \{[\s\S]{0,220}width: 100%/.test(css),
      "戰報鈕改為與卡片等寬的面板列"],
    [/\.play-tray \{[\s\S]{0,220}bottom: 16px/.test(css), "手牌區底部 16px 安全邊距"],
    [css.indexOf("flex-wrap: nowrap") >= 0 && css.indexOf("#hand .hand-row.crowded .mech-badge") >= 0,
      "手牌兩行不換行＋牌多時徽章同步縮小"],
    /* ===== v1.4.0 局內聖物／平衡調整／熔合即時預覽 ===== */
    [stateSrc.indexOf("const RELICS") >= 0 && stateSrc.indexOf("MAX_RELICS = 5") >= 0,
      "state.js 聖物定義表與單局上限 5"],
    [stateSrc.indexOf("relicsOnTurnStart") >= 0 && stateSrc.indexOf("relicsOnDamagePhase") >= 0 &&
      stateSrc.indexOf("relicsOnTakeDamage") >= 0 && stateSrc.indexOf("relicsOnFusionSuccess") >= 0 &&
      stateSrc.indexOf("relicsOnBattleWin") >= 0, "state.js 五個聖物鉤子派發器"],
    [bfSrc.indexOf("relicsOnDamagePhase(result)") >= 0, "battle-flow.js 結算階段掛聖物鉤"],
    [bfSrc.indexOf("relicsOnTakeDamage") >= 0 && bfSrc.indexOf("relicsOnTurnStart") >= 0,
      "battle-flow.js 受擊／回合開始掛聖物鉤"],
    [bfSrc.indexOf("relicsOnBattleWin") >= 0 && battleSrc.indexOf("relicsOnTurnStart") >= 0,
      "battle-flow.js 勝利掉落＋battle.js 開場鉤子"],
    [bfSrc.indexOf("relicsOnFusionSuccess") >= 0 && screensSrc.indexOf("relicsOnFusionSuccess") >= 0,
      "融合成功鉤子（戰地熔合＋牌組熔合）"],
    [cardsSrc.indexOf("chaosLucky") >= 0, "cards.js 不穩定骰奇數補償（變 1 抽牌）"],
    [bfSrc.indexOf("chaosDrawPending") >= 0 && bfSrc.indexOf("consumeChaosDrawPending") >= 0,
      "battle-flow.js 不穩定骰補償下回合補抽"],
    [/蓄能層數 -1/.test(bfSrc), "battle-flow.js 蓄力骰被打中蓄能 -1"],
    [battleSrc.indexOf('hasRelic("fuse")') >= 0 && cardsSrc.indexOf('hasRelic("fuse")') >= 0,
      "過載保險絲：抽牌與結算雙重防護"],
    [screensSrc.indexOf("showMergeHoverPreview") >= 0, "screens.js 熔合即時預覽（點第二張前）"],
    [/title="\$\{T\(r\.name\)\}/.test(battleUiSrc), "battle-ui.js 聖物欄 Tooltip 渲染"],
    /* ===== v1.4.1 字體大小 CSS 消費端補齊 ===== */
    [css.indexOf('html[data-font-size="sm"]') >= 0 && css.indexOf('html[data-font-size="md"]') >= 0 &&
      css.indexOf('html[data-font-size="lg"]') >= 0, "CSS 根節點三段字體比例定義（sm/md/lg）"],
    [css.indexOf("html[data-font-size] #hud") >= 0, "CSS 戰鬥 HUD 字級跟隨字體偏好"],
    [/html\[data-font-size\] \.card \.card-name \{ font-size: clamp\(/.test(css),
      "CSS 手牌名稱跟隨字體偏好（clamp 封頂防跑版）"],
    [css.indexOf("html[data-font-size] .merge-preview .mp-title") >= 0, "CSS 融合預覽面板字級縮放"],
    [css.indexOf("html[data-font-size] .guide-text") >= 0, "CSS 教學提示框字級縮放"],
    [css.indexOf("html[data-font-size] .dmg-label") >= 0, "CSS 傷害面板小字縮放"],
    [css.indexOf("html[data-font-size] #confirm-bar .cb-msg") >= 0, "CSS 確認列字級縮放"],
    [css.indexOf("html[data-font-size] #log-btn") >= 0, "CSS 戰報鈕字級縮放"],
    [css.indexOf("html[data-font-size] .rb-cap") >= 0, "CSS 回合橫幅小字縮放"],
    [css.indexOf("html[data-font-size] .dmg-value") < 0 && css.indexOf("html[data-font-size] .rb-num") < 0,
      "CSS 數字顯示（傷害值／回合數）維持固定不縮放"],
    /* ===== v1.4.2 綠卡前期管道 ===== */
    [configSrc.indexOf('out: { type: "mech", mech: "verdant" }') >= 0 &&
      configSrc.indexOf('out: { type: "mech", mech: "thorn" }') >= 0 &&
      configSrc.indexOf('out: { type: "mech", mech: "clover" }') >= 0,
      "config.js 三條綠色配方（翡翠藤蔓／荊棘之心／幸運草）"],
    [configSrc.indexOf("eliteGreenChance: 35") >= 0 &&
      configSrc.indexOf("rainbowGreenChance: 50") >= 0 &&
      configSrc.indexOf("greenPackFromLayer: 1") >= 0,
      "config.js 綠卡管道參數（精英 35%／彩虹保底 50%／層 2 起）"],
    [/green[\s\S]{0,220}price: 25/.test(screensSrc), "screens.js 秘術包 25G"],
    [screensSrc.indexOf("run.layer >= (CONFIG.greenPackFromLayer || 1)") >= 0,
      "screens.js 第 2 層起秘術包必上架"],
    [screensSrc.indexOf("rainbowGreenChance") >= 0 && screensSrc.indexOf("GREEN_MECHS.map") >= 0,
      "screens.js 彩虹包 50% 保底（綠卡＋融合產物池）"],
    [bfSrc.indexOf("function buildRewardPool") >= 0 && bfSrc.indexOf("eliteGreenChance") >= 0,
      "battle-flow.js 精英獎勵整組 35% 綠卡注入"],
    [bfSrc.indexOf("function previewFieldMerge") >= 0 && bfSrc.indexOf("announcedFusionPairs") >= 0,
      "battle-flow.js 熔合預告（放卡即時掃描）"],
    [battleSrc.indexOf("previewFieldMerge()") >= 0 && battleSrc.indexOf("announcedFusionPairs = new Set()") >= 0,
      "battle.js 放卡掛預告鉤＋開場重置"],
    [fs.readFileSync(path.join(ROOT, "js/lang-en.js"), "utf8").indexOf("偵測到可熔合") >= 0,
      "lang-en.js 熔合預告雙語 pattern"],
    /* ===== v1.4.2 結算時序硬化（動畫世代／彈道索引） ===== */
    [stateSrc.indexOf("animGen") >= 0, "state.js 動畫世代權杖（animGen）"],
    [bfSrc.indexOf("settleGen !== battle.animGen") >= 0, "battle-flow.js 彈道／餘震落地回呼帶世代檢查"],
    [battleSrc.indexOf("battle.animGen") >= 0, "battle.js 新戰鬥使舊結算計時器失效"],
    [/o\.onLand\(x\.idx\)/.test(fxSrc), "fx.js 跳過無效格時 onLand 保留原始索引"],
    [bfSrc.indexOf("if (!mEl) continue") >= 0, "battle-flow.js 機制結算格子 null 防護"],
    /* ===== v1.4.3 結算 DOM 修復（鎖定／局部重繪／特效清場） ===== */
    [css.indexOf("#battle-view.is-resolving { pointer-events: none; }") >= 0,
      "CSS 結算鎖：結算期間 #battle-view 停用指標互動"],
    [css.indexOf("#battle-view.is-resolving #board-catcher,") >= 0 &&
      css.indexOf("#battle-view.is-resolving #eye-btn { pointer-events: auto; }") >= 0,
      "CSS 結算鎖：偷看層／眼睛鈕例外放行（可看不可動）"],
    [/is-resolving \.board-stage \{[\s\S]{0,140}opacity: \.8/.test(css),
      "CSS 結算鎖：棋盤微暗提示（opacity .8）"],
    [bfSrc.indexOf("function setResolving") >= 0 &&
      /battle\.animating = true;\s*\r?\n\s*setResolving\(true\);/.test(bfSrc),
      "battle-flow.js 進入結算同步上 UI 鎖"],
    [/function releaseSettlementLock\(\) \{[\s\S]{0,220}setResolving\(false\);[\s\S]{0,120}clearBattleFx\(\);/.test(bfSrc),
      "battle-flow.js 解鎖時放開 UI 鎖並清殘留特效"],
    [fxSrc.indexOf("function clearBattleFx") >= 0 && fxSrc.indexOf("FX_TRANSIENT_CLASSES") >= 0,
      "fx.js 特效清場函式（光球／跳字／火花／衝擊波／殘影）"],
    [battleSrc.indexOf("setResolving(false);") >= 0, "battle.js 開新戰鬥防禦性解鎖"],
    [screensSrc.indexOf("clearBattleFx();") >= 0, "screens.js 敗北離場清特效"],
    [battleUiSrc.indexOf("function buildBoardCell") >= 0 &&
      battleUiSrc.indexOf("function renderBoardCellsAt") >= 0,
      "battle-ui.js 單格建構＋局部重繪函式"],
    [(() => {
        const s = bfSrc.indexOf("function tryFieldMerge");
        const e = bfSrc.indexOf("function previewFieldMerge");
        const body = bfSrc.slice(s, e);
        const hasCall = body.split("\n").some(l => /^\s*renderBattle\(\);?\s*(\/\/.*)?$/.test(l));
        return !hasCall && body.indexOf("renderBoardCellsAt") >= 0;
      })(),
      "battle-flow.js 戰地熔合不再全盤重繪（改局部重建受影響格）"],
    [battleUiSrc.indexOf('if (next === "play" && !battle.animating) clearBattleFx();') >= 0,
      "battle-ui.js 切回佈陣鏡頭清殘留特效（結算中偷看除外）"],
  ];
  for (const [okc, name] of jsChecks) {
    if (okc) { pass++; console.log("  PASS  " + name); }
    else { fail++; console.log("  FAIL  " + name); }
  }

  console.log("\n==== 結果：" + pass + " 通過 / " + fail + " 失敗 ====");
  if (fail > 0) process.exitCode = 1;
})();
