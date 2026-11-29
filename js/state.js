"use strict";

/* ============================================================
 * 【狀態】
 * ============================================================ */
let uidSeq = 1;

const run = {
  act: CONFIG.playerMaxAct,   // 行動值：怪物攻擊扣這裡；歸零後打不死怪物就失敗
  maxAct: CONFIG.playerMaxAct, // 最大行動值
  slain: 0,              // 打倒的怪物數：戰後行動值恢復量隨此成長
  gold: 0,
  deck: [],
  map: [],
  layer: -1,          // 目前所在層（-1 = 起點）
  nodeIndex: -1,
  reachable: [],      // 可選節點 [{layer, index}]
  path: [],           // 已走過的路徑 [{layer, index}]，畫地圖時標記「走過」
  cycle: 1,           // 無盡模式：第幾輪
  deckScreenMode: null, // "reward" | "rest" | "cycle" | "shop-upgrade" | "shop-remove" | "shop-merge" | "rest-remove" | "rest-merge" | "shop-star"
  passives: { hand: 0, recover: 0, shield: 0 },  // 商店永久被動：各已購買次數（價格隨之遞增）
};

const battle = {
  active: false,
  nodeType: "normal",
  board: [],
  hand: [],
  drawPile: [],
  discardPile: [],
  items: [],                 // 道具欄（白色功能卡）
  itemUsesLeft: 1,           // 本回合剩餘道具使用次數（疾風可增加）
  roundBonus: 0,             // 本回合道具加成（狙擊）
  roundBlock: false,         // 本回合格擋
  roundReflect: false,       // 絕對反擊：抵擋並反彈怪物攻擊
  roundShieldOverflow: false,// 生命汲取：回復溢出轉護盾
  roundLifesteal: false,     // 本回合吸血
  roundExpose: false,        // 本回合破防（怪物攻擊減半）
  shield: 0,                 // 護盾：怪物攻擊先扣這裡
  warpActive: false,         // 空間摺疊：本回合所有機制卡全場判定
  warpAdd: 0,                // 空間摺疊的全場加值
  chilledUids: new Set(),    // 過載冷卻中的數字卡（下次抽到數值減半）
  selectedHandIndex: -1,
  monsterBoard: [],
  monsterHp: 0,
  monsterMaxHp: 0,
  monsterDmg: 0,
  monsterIntro: null,
  monsterType: "slime",      // 怪物種類（MONSTER_TYPES 的 key）
  tutorial: false,           // 教學關卡戰鬥（不發獎勵、不影響正式進度）
  view: "stage",             // 戰鬥鏡頭："stage" 觀戰／結算、"play" 出牌
  damageShown: 0,            // 傷害面板：本次結算目前累計的傷害
  damageNote: "等待攻擊",     // 傷害面板下方的小字
  frozenCells: new Set(),    // 冰霜法師：本回合不能放卡的格子 "r,c"
  placedThisRound: 0,        // 本回合已放置的張數（時鐘守衛用）
  placedThisRoundUids: new Set(), // 本回合放置的卡 uid：收回手牌時退還張數，前回合放的卡不退
  monsterExtraTrait: null,   // 第 3 輪起隨機附加的第二特性（主特性永遠跟隨 monsterType）
  lastStandUsed: false,      // 「不屈」本場是否已用過（每場限 1 次）
  lastStand: false,          // 不屈發動中（最後一搏：這回合打不死就失敗）
  monsterIntent: null,
  monsterConfig: null,
  round: 0,
  animating: false,
  gameOver: false,
  pendingDeal: false,        // 下一次 render 是否播放發牌動畫
};

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const rand = (n) => Math.floor(Math.random() * n);
const randBetween = (a, b) => a + rand(b - a + 1);
// 含小數的隨機區間（怪物指數血量的浮動倍率用）
const randFloat = (a, b) => a + Math.random() * (b - a);
const shuffle = (arr) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};