"use strict";

/* ============================================================
 * 【敵方棋子】（v1.5.0）敵我共用 5×5 主棋盤
 *   舊制的怪物 3×3 陣型（battle.monsterBoard）整組廢除：
 *   怪物現在直接以「棋子」站在玩家同一張 5×5 棋盤的上排。
 *
 * 資料層設計（檔案隔離鐵則）：
 *   敵棋是「平行層」——不塞進 battle.board（那是玩家卡專用，
 *   AI 1 的局部重繪、AI 2 的熔合／物品卡結算都依賴 board 索引與
 *   footprint 語意）。佔格判定一律經過 enemyAt(r, c)，
 *   棋子物件自帶 owner: "enemy" 陣營屬性（空格＝null＝兩邊都沒佔）。
 *
 * 每顆棋子獨立血量（monsterMaxHp ÷ 棋子數），全部陣亡才算勝利；
 * battle.monsterHp／monsterMaxHp 保留為「聚合血量」＝各棋子加總，
 * 所以既有血條 UI、勝利判定、傷害面板完全不用改語意。
 * ============================================================ */

// 範圍型場地機制卡：光環敵我無差別（⚠️ 角標提示會波及敵棋）。
// 輔助／吞噬卡（生命之泉、聖光祭壇、獻祭、雙生連結…）僅限友軍。
const ENEMY_AURA_MECHS = ["boost", "berserk", "chain", "parity", "overclock", "amp_tower"];

// 棋子站位模板（5×5，上排 row 0 優先，其次列 1）：
//   全部集中在列 0～1 → 列 2～4 恆淨空（≥15 格），
//   任何時候都保證有完整 2×2 空間（防卡死多格卡與戰地熔合）。
const ENEMY_PATTERNS = {
  1: [[0, 2]],
  2: [[0, 1], [0, 3]],
  3: [[0, 0], [0, 2], [0, 4]],
  4: [[0, 0], [0, 2], [0, 4], [1, 2]],
  5: [[0, 0], [0, 2], [0, 4], [1, 1], [1, 3]],
};

// 棋子數量：第 1 層 1 顆起跳，每深入一層 +1，上限 5（BOSS 恆 5 顆）
function enemyPieceCount(nodeType) {
  if (nodeType === "boss") return 5;
  return Math.min(5, 1 + Math.max(0, run.layer || 0));
}

// 該格是否被「存活」的敵方棋子佔據（唯一佔格判定入口）
function enemyAt(r, c) {
  const list = battle.enemyPieces;
  if (!list) return null;
  for (const p of list) {
    if (p && p.alive && p.r === r && p.c === c) return p;
  }
  return null;
}

function aliveEnemyPieces() {
  return (battle.enemyPieces || []).filter(p => p && p.alive);
}

// 聚合血量：battle.monsterHp ＝ 存活棋子血量加總（血條／勝負判定照舊讀聚合值）
function syncMonsterHpFromPieces() {
  battle.monsterHp = Math.max(0, aliveEnemyPieces().reduce((s, p) => s + Math.max(0, p.hp), 0));
  return battle.monsterHp;
}

// 棋子陣亡：標記＋清空佔格（格子立即變回可放置的空格——打倒敵棋會騰出空間）
function killEnemyPiece(piece) {
  piece.alive = false;
  piece.hp = 0;
  piece.cleared = true;   // v1.5.1：佔位已從棋盤陣列釋放（演出層據此移除棋子圖示）
  syncMonsterHpFromPieces();
  if (typeof floatBoardBadge === "function") {
    floatBoardBadge(piece.r, piece.c, "💀", "debuff");
  }
  const alive = aliveEnemyPieces().length;
  if (alive > 0) {
    log(`💀 敵方棋子碎裂！剩 ${alive} 顆（怪物總血量 ${battle.monsterHp}）`);
  }
}

/* ------------------------------------------------------------
 * 【開戰生成】取代舊 buildMonsterFormation：
 *   總攻擊沿用舊陣型的擲骰分布（cardsMin～cardsMax 張、每張 1～diceMax × powerMul），
 *   再平均拆到每顆棋子——反擊總和與舊制同水位，只是改由存活棋子逐顆出手。
 *   血量：monsterMaxHp ÷ 棋子數（無條件進位），全滅才算勝利。
 * ------------------------------------------------------------ */
function spawnEnemyPieces(cfg, nodeType) {
  const count = enemyPieceCount(nodeType);
  const pattern = ENEMY_PATTERNS[count] || ENEMY_PATTERNS[1];
  const icon = (MONSTER_TYPES && MONSTER_TYPES[battle.monsterType]) ? MONSTER_TYPES[battle.monsterType].icon : "slime";

  // 總攻擊：照舊陣型擲骰（cardsMin～cardsMax 顆骰，各 1～diceMax × powerMul）
  const rollCount = Math.max(1, randBetween(cfg.cardsMin || 1, cfg.cardsMax || count));
  let totalAttack = 0;
  for (let i = 0; i < rollCount; i++) {
    totalAttack += Math.max(1, Math.round(randBetween(1, cfg.diceMax || 6) * (cfg.powerMul || 1)));
  }
  // 平均拆分：每顆 ceil，餘數給前面的棋子（保證加總 ≥ totalAttack，至少 1）
  const baseAtk = Math.max(1, Math.ceil(totalAttack / count));
  const perPiece = [];
  for (let i = 0; i < count; i++) perPiece.push(baseAtk);
  let remainder = Math.max(0, totalAttack - baseAtk * count);
  // 若 ceil 拆分超出總攻擊，不回收（寬鬆上界）——只處理「不足」的補貼
  for (let i = 0; i < count && remainder > 0; i++) { perPiece[i] += 1; remainder -= 1; }

  const maxHp = Math.max(1, Math.ceil((battle.monsterMaxHp || cfg.hp || 12) / count));
  battle.enemyPieces = pattern.map(([r, c], i) => ({
    id: "ep" + i,
    owner: "enemy",       // 陣營屬性：player 卡／enemy 棋（空格兩邊都沒有）
    r, c,
    attack: perPiece[i],
    hp: maxHp,
    maxHp,
    icon,
    alive: true,
    cleared: false,   // v1.5.1：擊殺時才轉 true（佔位釋放的狀態標記）
  }));
  // 聚合值：血條／意圖／危險判定都吃這兩個（語意與舊制完全一致）
  battle.monsterMaxHp = battle.enemyPieces.reduce((s, p) => s + p.maxHp, 0);
  battle.monsterDmg = battle.enemyPieces.reduce((s, p) => s + p.attack, 0);
  battle.monsterIntent = { icon: "🗡️", name: "攻擊", value: battle.monsterDmg };
  syncMonsterHpFromPieces();
  log(`👾 敵方棋子 ${count} 顆進駐棋盤上排（每顆獨立血量 ${maxHp}／反擊逐顆出手）`);
}

/* ------------------------------------------------------------
 * 【無差別光環】範圍型機制卡同時對敵棋生效（與玩家卡同倍率）。
 *   把敵棋視為「站在該格的一張數字卡」套用機制參數：
 *     boost／amp_tower：加法（amp_tower 正上下左右再 +crossAdd）
 *     chain：周圍每張 +4 → 對敵棋一律 +perCard（它就是那「一張」）
 *     parity：敵棋沒有奇偶群組 → 套「混雜」倍率 ×1.5
 *     berserk／overclock：乘法 ×(2+lvl)／×(2.4+0.3lvl)
 * ------------------------------------------------------------ */
// 收集覆蓋此棋子的無差別機制卡；extra = { card, r, c } 為「假想放置」（拖曳預覽用）
function enemyAuraList(piece, extra) {
  const list = [];
  const seen = new Set();
  const scan = (card, mr, mc, force) => {
    if (!card || card.type !== "mech" || !ENEMY_AURA_MECHS.includes(card.mech)) return;
    if (!force && !(Math.abs(mr - piece.r) <= 1 && Math.abs(mc - piece.c) <= 1)) return;
    list.push({ card, r: mr, c: mc, params: mechParams(card) });
  };
  for (let r = 0; r < CONFIG.gridSize; r++) {
    for (let c = 0; c < CONFIG.gridSize; c++) {
      const card = battle.board[r][c];
      if (!card || seen.has(card)) continue;
      seen.add(card);
      scan(card, r, c);
    }
  }
  if (extra && extra.card) {
    // 假想放置：以「卡的完整佔格」檢查覆蓋（1×1 機制卡等於錨點；多格光環卡直接支援）
    const cells = (typeof shapeCells === "function")
      ? shapeCells(extra.card, extra.r, extra.c)
      : [{ r: extra.r, c: extra.c }];
    const covers = cells.some(p => Math.abs(p.r - piece.r) <= 1 && Math.abs(p.c - piece.c) <= 1);
    if (covers) scan(extra.card, extra.r, extra.c, true);
  }
  return list;
}

// 棋子的實際攻擊（含光環加成）：反擊結算與 UI 徽章共用同一條算式
function enemyEffectiveAttack(piece, extra) {
  let val = piece.attack;
  for (const m of enemyAuraList(piece, extra)) {
    const params = m.params;
    if (params.add) {
      val += params.add;
      if (params.crossAdd && Math.abs(m.r - piece.r) + Math.abs(m.c - piece.c) === 1) val += params.crossAdd;
    } else if (m.card.mech === "chain") {
      val += params.perCard || 4;
    } else if (m.card.mech === "parity") {
      val = Math.round(val * 1.5);   // 敵棋無奇偶群組 → 混雜倍率
    } else if (params.mult) {
      val = Math.round(val * params.mult);
    }
  }
  return Math.max(1, Math.round(val));
}

// 這張機制卡放在 (r, c) 是否會波及任何存活敵棋（⚠️ 角標判定）
function mechAffectsEnemy(card, r, c) {
  if (!card || card.type !== "mech" || !ENEMY_AURA_MECHS.includes(card.mech)) return false;
  return aliveEnemyPieces().some(p => Math.abs(p.r - r) <= 1 && Math.abs(p.c - c) <= 1);
}

/* ------------------------------------------------------------
 * 【演出數據接口】（v1.5.1，給 AI 1 的「棋盤拿起／放下」演出）
 *   ① 放下狀態：enemyOccupancy() 提供敵棋佔位快照——位置整場固定，
 *      只有被擊殺（killEnemyPiece → alive=false → cleared=true）才离开棋盤陣列。
 *   ② 拿起狀態：拖曳帶 ⚠️ 光環的機制卡滑過棋盤格時，enemyAuraPreviewAt()
 *      即時回傳受波及座標與攻擊力變化 { row, col, oldAtk, newAtk }，
 *      供 AI 1 渲染紅色警告邊框與數字跳變（同 enemyEffectiveAttack 算式，與結算一致）。
 *   ③ battle.enemyAuraPreview 狀態標記：拿起＝{ cardUid, mech, anchor:{r,c}, affected:[...] }，
 *      放下／取消＝null（startBattle 也會防禦性清空）。
 * ------------------------------------------------------------ */

// ① 佔位快照（可含已陣亡的墓碑，cleared=true 代表該格已釋放）
function enemyOccupancy() {
  return (battle.enemyPieces || []).map(p => ({
    id: p.id,
    row: p.r,
    col: p.c,
    icon: p.icon,
    alive: !!p.alive,
    cleared: !p.alive,
    hp: Math.max(0, Math.ceil(p.hp)),
    maxHp: p.maxHp,
    atk: p.attack,
    effectiveAtk: p.alive ? enemyEffectiveAttack(p) : 0,
  }));
}

// ② 拿起狀態的拖曳預覽：受波及敵棋座標＋攻擊力變化（無變化＝未受影響）
function enemyAuraPreviewAt(card, r, c) {
  const out = [];
  if (!card || card.type !== "mech" || !ENEMY_AURA_MECHS.includes(card.mech)) return out;
  if (battle.animating || battle.gameOver || battle.phase === "SETTLING") return out;
  for (const piece of aliveEnemyPieces()) {
    const oldAtk = enemyEffectiveAttack(piece);            // 目前盤面（含已放置光環）
    const newAtk = enemyEffectiveAttack(piece, { card, r, c });   // 假想到這格之後
    if (newAtk === oldAtk) continue;
    out.push({ id: piece.id, row: piece.r, col: piece.c, oldAtk, newAtk });
  }
  return out;
}

// ③ 狀態標記：拿起＝寫入 battle.enemyAuraPreview；放下／取消＝清空
function setEnemyAuraPreviewState(card, r, c) {
  const affected = enemyAuraPreviewAt(card, r, c);
  battle.enemyAuraPreview = affected.length
    ? {
      cardUid: card.uid != null ? card.uid : null,
      mech: card.mech,
      anchor: { r, c },
      affected,
    }
    : null;
  return affected;
}

function clearEnemyAuraPreviewState() {
  battle.enemyAuraPreview = null;
}

/* ------------------------------------------------------------
 * 【逐卡指向敵棋】傷害分配（v1.5.0 玩家結算核心）：
 *   每個傷害源打「曼哈頓距離最近的存活敵棋」（同距離取列小、再行小），
 *   單顆吃不下就溢出流到下一顆。結算前靜態規劃、動畫照規劃播——
 *   不會出現「動畫打到 A、扣血扣到 B」的分裂狀態。
 * ------------------------------------------------------------ */
function planPieceHits(sources) {
  // sources: [{ r, c, dmg }]（dmg 已扣完減傷）；r/c = 傷害源出發格
  const hits = [];   // { pieceId, r, c, dmg, srcR, srcC }
  const hp = new Map(aliveEnemyPieces().map(p => [p.id, p.hp]));
  for (const s of sources) {
    let dmg = Math.max(0, Math.round(s.dmg));
    while (dmg > 0) {
      const alive = aliveEnemyPieces().filter(p => (hp.get(p.id) || 0) > 0);
      if (!alive.length) break;
      alive.sort((a, b) => {
        const da = Math.abs(a.r - s.r) + Math.abs(a.c - s.c);
        const db = Math.abs(b.r - s.r) + Math.abs(b.c - s.c);
        if (da !== db) return da - db;
        return (a.r - b.r) || (a.c - b.c);
      });
      const target = alive[0];
      const rem = hp.get(target.id);
      const applied = Math.min(dmg, rem);
      hp.set(target.id, rem - applied);
      hits.push({ pieceId: target.id, r: target.r, c: target.c, dmg: applied, srcR: s.r, srcC: s.c });
      dmg -= applied;
    }
  }
  return hits;
}

// 套用規劃到的傷害：扣每顆血、陣亡標記、聚合同步；回傳本波陣亡的棋子
function applyPieceHits(hits) {
  const fallen = [];
  for (const h of hits) {
    const piece = (battle.enemyPieces || []).find(p => p.id === h.pieceId);
    if (!piece || !piece.alive) continue;
    piece.hp = Math.max(0, piece.hp - h.dmg);
    if (piece.hp <= 0) {
      killEnemyPiece(piece);
      fallen.push(piece);
    }
  }
  syncMonsterHpFromPieces();
  return fallen;
}
