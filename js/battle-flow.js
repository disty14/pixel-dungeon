"use strict";


/* ============================================================
 * 【戰鬥：結算流程】
 * ============================================================ */
// 飄浮數字的車道（dx, dy）：連續命中時左右交錯，避免疊成一團
const FLOAT_LANES = [[-46, 2], [46, 4], [0, -8], [-23, 9], [23, -3]];
let floatLane = 0;

function floatNumber(avatarId, text, cls) {
  const avatar = document.getElementById(avatarId);
  if (!avatar || !avatar.appendChild) return;
  const span = document.createElement("span");
  // v1.3.4 跳字分層（僅傷害類）：<15 白字 400ms／15~49 金黃彈入 650ms／>=50 核爆 800ms＋"!!"＋火花
  const isDmg = cls === "damage";
  const tier = isDmg ? damageTier(text) : "";
  span.className = "float-num " + cls + (tier ? " " + tier : "");
  span.textContent = tier === "big-blast" ? text + "!!" : text;
  // 齊射時多顆數字在 200ms 內連續生成：依序換車道，不然全疊在同一個點看不清
  if (span.style && span.style.setProperty) {
    const lane = FLOAT_LANES[floatLane++ % FLOAT_LANES.length];
    span.style.setProperty("--fx-dx", (lane[0] + rand(5) - 2) + "px");
    span.style.setProperty("--fx-dy", (lane[1] + rand(5) - 2) + "px");
  }
  avatar.appendChild(span);
  const life = !isDmg ? 450 : (tier === "big-blast" ? 800 : (tier === "big-hit" ? 650 : 400));
  setTimeout(() => span.remove(), life);
  if (tier === "big-blast") hitSparks(avatar);   // 核爆傷害：像素火花炸開
}

function cellEl(r, c) {
  return document.getElementById("board").children[r * CONFIG.gridSize + c];
}

/* ============================================================
 * 【結算動畫時間控制】不再設總時長上限（v1.3.6）
 *   以前用 3.2 秒預算做等比壓縮＋硬截止，盤面一大就被快轉、尾段直接被砍掉。
 *   現在整段結算照原始節奏演完，盤面多大都不截斷；唯一的加速來源是玩家
 *   自己選的「選項 → 結算方式 → 快速」（見 settleSpeedFactor）。
 * ============================================================ */
function animSleep(ms) {
  const scaled = Math.max(0, Math.floor(ms * settleSpeedFactor()));
  if (scaled < 4) return Promise.resolve();   // 太短不值得排 timer（瀏覽器最小 4ms，反而更慢）
  return sleep(scaled);
}

// 「選項 → 結算方式」為快速時，所有等待時間再壓縮（不影響逐張／總結算）
function settleSpeedFactor() {
  const mode = (typeof OPTIONS !== "undefined" ? OPTIONS.settlement : "perCard");
  return mode === "quick" ? 0.25 : 1;
}

// 「選項 → 結算方式」為一次總結算時，最後合成一擊
function settleMode() {
  return (typeof OPTIONS !== "undefined" ? OPTIONS.settlement : "perCard");
}

// 數字滾動：200ms 內從 from 跳到 to，並彈跳一下
// 顯示值一律取整，避免出現 120.00000000000001 這種浮點尾巴
async function rollNumber(el, from, to) {
  if (!el) return;
  const target = Math.round(to);
  if (settleMode() === "quick") {   // 快速結算：不滾動，直接跳到結果
    el.textContent = target;
    return;
  }
  if (Math.round(from) === target) { el.textContent = target; return; }
  const steps = 5;
  for (let i = 1; i <= steps; i++) {
    el.textContent = Math.round(from + (target - from) * i / steps);
    await animSleep(40);
  }
  el.textContent = target;
  if (el.classList) {
    el.classList.remove("num-pop");
    void el.offsetWidth;
    el.classList.add("num-pop");
  }
}

// 能量光球：從指定格子飛向怪物頭像
// opts: { duration, label（顯示傷害數字）, large }
// 單顆走 orbBarrage 的同一個管線，速度吃快速結算倍率
async function flyOrb(fromEl, toEl, opts) {
  const o = opts || {};
  const duration = o.duration || 130;   // v1.3.4：彈道飛行統一 ~120ms（打擊感節奏）
  await orbBarrage([{ el: fromEl, label: o.label, large: o.large }], toEl,
    { duration: duration, stagger: 0, speed: settleSpeedFactor() });
}

/* ============================================================
 * 【過載蓄力骰】保留滿 2 個回合還在手牌 → 結算時自動飛上棋盤引爆
 *   風險面：引爆前被怪物打中 → 蓄能層數 -1（最低 0），不再直接歸零
 * ============================================================ */
function autoDetonatePrimedCharges() {
  if (!battle.hand || !battle.hand.length) return;
  for (let i = battle.hand.length - 1; i >= 0; i--) {
    const card = battle.hand[i];
    if (!(card.type === "number" && card.dice === "charge" && card.primed)) continue;
    let spot = null;
    for (let r = 0; r < CONFIG.gridSize && !spot; r++) {
      for (let c = 0; c < CONFIG.gridSize && !spot; c++) {
        if (canPlaceAt(card, r, c).ok) spot = { r, c };
      }
    }
    if (!spot) continue;   // 棋盤滿了：留在手牌，下次結算再試
    battle.hand.splice(i, 1);
    placeCardAt(card, spot.r, spot.c);
    log(`💥 過載蓄力骰自動引爆：飛到第 ${spot.r + 1} 列第 ${spot.c + 1} 行（×3 → ${card.value}）`);
  }
}

// 怪物打中玩家（護盾吸收後仍有傷害落地）：手牌蓄力骰蓄能層數 -1（最低 0）
function resetChargedDiceOnHurt() {
  let hit = 0;
  for (const card of battle.hand) {
    if (card.type === "number" && card.dice === "charge" &&
        ((card.chargeRounds || 0) > 0 || card.primed)) {
      const before = card.primed ? 2 : (card.chargeRounds || 0);
      card.chargeRounds = Math.max(0, before - 1);   // 過載中被震退一層（2→1），蓄能不歸零
      card.primed = card.chargeRounds >= 2;
      hit++;
    }
  }
  if (hit) log(`💥 怪物的攻擊震掉了 ${hit} 張蓄力骰的 1 層蓄能（最低 0，數值保留）`);
}

// 不穩定骰補償的補抽：回合結束重抽後呼叫，讓補償牌真正進到下回合手牌
function consumeChaosDrawPending() {
  const n = battle.chaosDrawPending || 0;
  if (n > 0) {
    drawCards(n);
    log(`🎲 不穩定骰補償：本回合多抽 ${n} 張牌`);
    battle.chaosDrawPending = 0;
  }
}

/* ============================================================
 * 【戰地熔合】（v1.3.0 盤面即時合成）結算前：棋盤上十字相鄰的兩張卡
 *   若符合融合配方（含同名升級）→ 自動合成：產物放回原位參與本次結算，
 *   兩張材料從牌組永久移除（每回合限 1 次；有代價的配方照扣）
 * ============================================================ */
function tryFieldMerge() {
  if (battle.fieldMergeUsed || !battle.board) return null;
  const N = CONFIG.gridSize;
  const pairs = [];
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      for (const [dr, dc] of [[0, 1], [1, 0]]) {   // 十字相鄰：右鄰與下鄰
        const r2 = r + dr, c2 = c + dc;
        if (r2 >= N || c2 >= N) continue;
        const a = battle.board[r][c], b = battle.board[r2][c2];
        if (!a || !b) continue;
        const res = findMerge(a, b);
        if (!res.ok || (res.kind !== "recipe" && res.kind !== "upgrade")) continue;
        if (res.cost) {
          if (res.cost.gold && run.gold < res.cost.gold) continue;
          if (res.cost.act && run.act <= res.cost.act) continue;
        }
        pairs.push({ r, c, a, b, res });
      }
    }
  }
  if (!pairs.length) return null;
  // 同時多組可合：配方產物優先於同名升級，再取掃描順序第一組
  const pick = pairs.find(p => p.res.kind === "recipe") || pairs[0];
  const { a, b, res } = pick;
  if (res.cost) {
    if (res.cost.gold) run.gold = Math.max(0, run.gold - res.cost.gold);
    if (res.cost.act) run.act = Math.max(1, run.act - res.cost.act);
  }
  // 牌組永久替換：兩張材料 → 一張產物（產物是新 uid，不會跟材料殘留重複）
  run.deck = run.deck.filter(cd => cd.uid !== a.uid && cd.uid !== b.uid);
  run.deck.push(res.card);
  // 產物是數字卡且尚未定值 → 先擲一次（之後照正常結算）
  if (res.card.type === "number" && res.card.value == null) {
    res.card.value = rollCardValue(res.card);
  }
  // 盤面：先清掉兩張材料的佔格，產物放回 a 的錨點（放不下就找第一個可放格）
  // v1.4.3：記下受影響格（材料佔格＋產物佔格＋其八鄰域），結算途中只局部重建這些格子，
  //        不再整盤 innerHTML 重建——其他格子上正在播放的放置彈跳／發光動畫不會被中斷閃爍
  const touched = [];
  footprintOf(battle.board, a).forEach(p => { touched.push(p); battle.board[p.r][p.c] = null; });
  footprintOf(battle.board, b).forEach(p => { touched.push(p); battle.board[p.r][p.c] = null; });
  const anchor = a.anchor || { r: pick.r, c: pick.c };
  let placed = false;
  const trySpot = (r, c) => {
    if (placed) return;
    const cells = shapeCells(res.card, r, c);
    if (cells.some(p => p.r < 0 || p.c < 0 || p.r >= N || p.c >= N || battle.board[p.r][p.c])) return;
    cells.forEach(p => { battle.board[p.r][p.c] = res.card; });
    res.card.anchor = { r, c };
    placed = true;
  };
  trySpot(anchor.r, anchor.c);
  if (!placed) {
    for (let r = 0; r < N && !placed; r++) for (let c = 0; c < N && !placed; c++) trySpot(r, c);
  }
  if (!placed) battle.hand.push(res.card);   // 真的放不下（多格產物擠爆棋盤）：先進手牌
  if (res.card.anchor) {
    shapeCells(res.card, res.card.anchor.r, res.card.anchor.c).forEach(p => { touched.push(p); });
  }
  battle.fieldMergeUsed = true;
  const costText = res.cost
    ? `（付出 ${res.cost.gold ? res.cost.gold + " 金幣" : ""}${res.cost.gold && res.cost.act ? "＋" : ""}${res.cost.act ? res.cost.act + " 行動值" : ""}）`
    : "";
  log(`⚗️ 戰地熔合：${cardName(a)}＋${cardName(b)} → ${cardName(res.card)}${costText}`);
  relicsOnFusionSuccess();   // 局內聖物：融合成功鉤子（煉金術士坩堝）
  fxMergeBurst();
  sfx.play("pickup");
  // v1.4.3：局部重繪受影響格（含八鄰域）——熔合發生在結算動畫途中，
  //        全盤 renderBattle() 會銷毀其他格正在播放的動畫節點造成閃爍
  const dirty = new Set();
  touched.forEach(p => {
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
      const rr = p.r + dr, cc = p.c + dc;
      if (rr >= 0 && rr < N && cc >= 0 && cc < N) dirty.add(rr + "," + cc);
    }
  });
  renderBoardCellsAt(dirty);
  updateHud();
  return res.card;
}

/* ============================================================
 * 【熔合預告】（v1.4.x）放卡後即時掃描棋盤：出現「確認攻擊時會自動合成」的
 *   相鄰組合 → 立刻在日誌預告，玩家對「材料永久消失」有心理準備。
 *   戰地熔合是自動觸發的——起手就有連鎖＋增幅，第 1 場戰鬥就可能自動合出幸運草。
 *   每組配對只預告一次（battle 開場重置）；一次呼叫只播報一組，避免洗版。
 * ============================================================ */
let announcedFusionPairs = new Set();

function previewFieldMerge() {
  if (battle.animating || !battle.board || battle.fieldMergeUsed) return;
  const N = CONFIG.gridSize;
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      for (const [dr, dc] of [[0, 1], [1, 0]]) {   // 十字相鄰：右鄰與下鄰
        const r2 = r + dr, c2 = c + dc;
        if (r2 >= N || c2 >= N) continue;
        const a = battle.board[r][c], b = battle.board[r2][c2];
        if (!a || !b) continue;
        const res = findMerge(a, b);
        if (!res.ok || (res.kind !== "recipe" && res.kind !== "upgrade")) continue;
        if (res.cost) {   // 買不起的代價配方不會自動合成，也不預告
          if (res.cost.gold && run.gold < res.cost.gold) continue;
          if (res.cost.act && run.act <= res.cost.act) continue;
        }
        const key = a.uid + "+" + b.uid;
        if (announcedFusionPairs.has(key)) continue;
        announcedFusionPairs.add(key);
        if (res.kind === "recipe") {
          log(`🔗 偵測到可熔合：${cardName(a)}＋${cardName(b)} → ${cardName(res.card)}（確認攻擊時自動合成，兩張材料會永久消失）`);
        } else {
          log(`⬆️ 偵測到同名融合：${cardName(a)}＋${cardName(b)}（確認攻擊時自動合成升級，兩張材料會永久消失）`);
        }
        return;   // 一次只預告一組
      }
    }
  }
}

/* ============================================================
 * 【精英／Boss 三選一獎勵池】（v1.4.x 綠卡前期管道）
 *   純函式（讀 battle.nodeType / run.layer）：第 2 層起的精英戰利品，
 *   整組 35% 機率把其中 1 張換成隨機綠色特殊卡（基礎池無綠卡 →
 *   「整組含綠」＝35%）；Boss 與第 1 層精英維持純卡池。
 * ============================================================ */
function buildRewardPool() {
  const pool = shuffle(CARD_POOL).slice(0, 3);
  if (battle.nodeType === "elite" &&
      run.layer >= (CONFIG.greenPackFromLayer || 1) &&
      rand(100) < (CONFIG.eliteGreenChance || 35)) {
    pool[rand(pool.length)] = { type: "mech", mech: GREEN_MECHS[rand(GREEN_MECHS.length)] };
  }
  return pool;
}

async function confirmAttack() {
  if (!battle.active || battle.animating || battle.gameOver) return;
  if (settlementBusy()) return;   // 上一條結算管線還沒收尾：連點直接忽略（不排隊）
  const placed = battle.board.flat().filter(Boolean).length;
  if (placed === 0) { log("請先放至少一張卡！"); return; }
  tutorialEvent("confirm");
  // 結算在觀戰鏡頭演出：棋盤躺回地上，傷害面板從 0 開始累加
  setBattleView("stage");
  resetDamageShown("結算中…");

  battle.round++;
  log(`—— 第 ${battle.round} 回合 ——`);
  // 過載蓄力骰：自動引爆（保留滿 2 回合還在手牌 → 自己飛上棋盤 ×3）
  autoDetonatePrimedCharges();
  // 戰地熔合：相鄰兩卡符合配方 → 自動合成進階卡（產物參與本次結算）
  tryFieldMerge();
  const result = calculateDamage(battle.board, {
    warp: battle.warpActive,
    warpAdd: battle.warpAdd || 0,
  });

  // 道具（狙擊）：本回合總傷害乘算，差額以「額外一擊」送出（逐張數字不受影響）
  if (battle.roundPierceMult > 1 && result.total > 0) {
    const before = result.total;
    result.pierceBonus = Math.max(1, Math.round(before * (battle.roundPierceMult - 1)));
    result.total += result.pierceBonus;
    log(`🎯 狙擊：總傷害 ×${battle.roundPierceMult}（${before} → ${result.total}）`);
  }
  // 不屈共鳴（v1.3.0 風險回報）：行動值 ≤30% 全體 ×1.5、≤15% ×2
  //   乘出的差額以「追加一擊」送出（面板看得到來源，逐張數字不受影響）
  {
    const actRatio = run.maxAct > 0 ? run.act / run.maxAct : 1;
    const desperMult = actRatio <= 0.15 ? 2 : (actRatio <= 0.30 ? 1.5 : 1);
    result.desperation = desperMult > 1 ? Math.max(1, Math.round(result.total * (desperMult - 1))) : 0;
    if (result.desperation > 0) {
      result.total += result.desperation;
      log(`🔥 不屈共鳴 ×${desperMult}：行動值見底，追加 ${result.desperation} 傷害！`);
    }
  }
  // 破防（易傷）：怪物本回合受到的傷害 +30%，同樣以「額外一擊」送出
  if (battle.roundExpose && result.total > 0) {
    result.vulnerable = Math.max(1, Math.round(result.total * 0.3));
    result.total += result.vulnerable;
    log(`🔻 破防：怪物本回合受到傷害 +30%，追加 ${result.vulnerable} 傷害！`);
  }
  // 局內聖物：結算階段鉤子（超導線圈追加傷害、吸血鬼懷錶回復行動值）——
  // 在動畫播放前定案，面板與逐擊演出才看得到聖物的貢獻
  relicsOnDamagePhase(result);
  // 狂暴堆疊（對賭代價）：這回合怪物攻擊 +50%
  if (result.berserkStacked) {
    battle.roundBerserkStack = true;
    log("💢 雙狂暴堆疊：這回合怪物攻擊 +50%！");
  }
  for (const n of result.numbers) {
    if (n.value !== n.raw) log(`　數字卡 ${n.raw} → ${n.value}`);
  }

  await playAttackAnimation(result);
}

/* ============================================================
 * 【怪物回合開始機制】毒／冰凍／詛咒／虛空
 *   每回合開始（含第一回合）呼叫一次；回傳 true 表示玩家倒下
 *   （行動值歸零不再直接倒下：仍可打完該回合，目前一律回傳 false）
 * ============================================================ */
function applyMonsterRoundStart() {
  battle.placedThisRound = 0;
  battle.placedThisRoundUids = new Set();
  if (!battle.frozenCells) battle.frozenCells = new Set();
  battle.frozenCells.clear();
  // 雙特性：逐一套用每個特性的回合開始效果（主特性＋第 3 輪起的附加特性）
  const traits = [monsterTrait(), battle.monsterExtraTrait]
    .filter((t, i, arr) => t && t !== "none" && arr.indexOf(t) === i);
  const def = MONSTER_TYPES[battle.monsterType];

  for (const t of traits) {
    if (t === "none") continue;

    if (t === "frost") {
      const r = rand(CONFIG.gridSize), c = rand(CONFIG.gridSize);
      battle.frozenCells.add(r + "," + c);
      log(`❄️ ${def.name}：凍結第 ${r + 1} 列、第 ${c + 1} 行，本回合不能放卡`);
    } else if (t === "curse") {
      // 詛咒卡最多 3 張（手牌＋棄牌＋抽牌堆合計），避免無限累積
      const curseCount = battle.hand.filter(c => c.type === "curse").length +
        battle.discardPile.filter(c => c.type === "curse").length +
        battle.drawPile.filter(c => c.type === "curse").length;
      if (curseCount < 3 && battle.hand.length < currentHandSize() + 2) {
        battle.hand.push({ uid: uidSeq++, type: "curse", value: 0, level: 0, temp: true });
        log(`☠️ ${def.name}：1 張詛咒卡塞入手牌（佔位、無傷害）`);
      }
    } else if (t === "poison") {
      const dmg = 3;
      const wasAct = run.act;
      run.act = Math.max(0, run.act - dmg);
      updateBattleBars(); updateHud();
      floatNumber("player-avatar", "-" + dmg, "hurt");
      log(`🧪 ${def.name}：毒侵蝕 ${dmg} 行動值（無視格擋與護盾）`);
      if (run.act <= 0 && wasAct > 0) {
        // 不屈（每場限 1 次）：第一次歸零 → 最後一搏；第二次歸零 → 直接倒下
        if (battle.lastStandUsed) {
          releaseSettlementLock();   // 毒傷倒下：連同結算狀態鎖一起放開
          endRun(false);
          return true;
        }
        battle.lastStandUsed = true;
        battle.lastStand = true;
        updateBattleBars();
        log("🔥 不屈！行動值見底——把握最後一擊，這回合打不死怪物就會失敗");
      }
    } else if (t === "void") {
      const nums = battle.hand.filter(c => c.type === "number");
      if (nums.length) {
        const victim = nums[rand(nums.length)];
        victim.value = Math.max(1, Math.ceil((victim.value || 1) / 2));
        log(`🌌 ${def.name}：手牌「${cardName(victim)}」數值減半 → ${victim.value}`);
      }
    }
  }
  return false;
}

// 對外入口：直接播放結算（v1.3.6 起沒有總時長上限，不再壓縮、不再截斷）
/* ============================================================
 * 【結算狀態鎖】（v1.4.x）battle.phase 是唯一權威來源：
 *   PLANNING（出牌）→ SETTLING（結算管線獨佔棋盤）→ 結束時釋放。
 *   連點「確認攻擊」或結算途中切換鏡頭，都不會讓第二條管線同時改棋盤。
 *   自我修復：若外部已把動畫鎖清掉（battle.animating=false）但狀態還停在
 *   SETTLING（例如除錯主控台或測試直接解鎖），視為上一條管線已收尾。
 * ============================================================ */
function settlementBusy() {
  if (battle.phase !== "SETTLING") return false;
  if (battle.animating) return true;
  battle.phase = "PLANNING";
  return false;
}

// v1.4.3：結算鎖的 UI 面——#battle-view 加上 .is-resolving（pointer-events:none）。
//   結算演出途中玩家不能拖棋盤卡／點手牌／按確認（防誤觸與狀態錯亂）；
//   「可看不可動」：棋盤偷看層（#board-catcher）與眼睛鈕（#eye-btn）保留 auto，
//   想看怪物陣型隨時可切鏡頭，但所有會動到盤面的操作全部鎖死（CSS 層契約）
function setResolving(on) {
  const host = document.getElementById("battle-view");
  if (host && host.classList) host.classList.toggle("is-resolving", !!on);
}

function releaseSettlementLock() {
  battle.animating = false;
  battle.phase = "PLANNING";
  setResolving(false);
  clearBattleFx();   // 回到佈陣鏡頭前清掉殘留光球／跳字／高亮
}

async function playAttackAnimation(result) {
  await runAttackSettlement(result);
}

async function runAttackSettlement(result) {
  if (settlementBusy()) return;   // 併發防呆：同一時間只允許一條結算管線動棋盤
  battle.phase = "SETTLING";
  battle.animating = true;
  setResolving(true);   // v1.4.3：整個戰鬥畫面進入「可看不可動」鎖定
  // 動畫世代（v1.4.2 時序硬化）：本次結算的落地回呼都帶著這個世代編號；
  // 若中途提前擊殺、玩家飛快開了下一場，舊世代的計時器發現自己過期就直接停手，
  // 不會回頭改已重建的棋盤 DOM 或新怪物的血條
  battle.animGen = (battle.animGen || 0) + 1;
  const settleGen = battle.animGen;
  document.getElementById("confirm-btn").disabled = true;
  const mAvatar = document.getElementById("monster-avatar");
  const pAvatar = document.getElementById("player-avatar");
  let chainCount = 0;   // 連鎖計數：齊射＋引爆波每顆落地 +1（音調隨之遞升）
  chainReset();

  // 1. 機制卡動畫：依「①加 → ②乘 → ③特殊」順序，數值從目前顯示值累積上去
  const display = new Map();   // 每張數字卡目前顯示的數值
  result.numbers.forEach(n => display.set(n.r * 100 + n.c, n.raw));

  // 0. 特殊骰被動：不穩定／混沌巨／幸運雙數 → 先滾到基礎值
  for (const n of result.numbers) {
    if (n.base === n.raw) continue;
    const nEl = cellEl(n.r, n.c);
    if (!nEl) continue;
    nEl.classList.add("num-affected");
    await rollNumber(nEl, n.raw, n.base);   // base＝特殊骰效果後、機制結算前的中間值
    display.set(n.r * 100 + n.c, n.base);   // 同步顯示值，避免機制階段用回舊 raw 值
    nEl.classList.remove("num-affected");
    const tn = (typeof DICE_TRAITS !== "undefined" && n.dice) ? DICE_TRAITS[n.dice] : null;
    log(`🎲 ${tn ? tn.name : "特殊骰"} ${n.raw} → ${n.base}${n.base === 0 ? "（奇數歸零）" : ""}`);
    await animSleep(120);
  }

  // 0.5 超新星骰：對周圍 8 格數字卡濺射自身點數
  for (const n of result.numbers) {
    if (n.dice !== "supernova") continue;
    await Promise.all(result.numbers.map(t => {
      if (t === n) return null;
      if (Math.abs(t.r - n.r) > 1 || Math.abs(t.c - n.c) > 1) return null;
      const k = t.r * 100 + t.c;
      const tEl = cellEl(t.r, t.c);
      if (!tEl || !tEl.classList) return null;
      const from = display.get(k);
      const to = Math.round(from + n.base);
      display.set(k, to);
      tEl.classList.add("num-affected");
      return rollNumber(tEl, from, to).then(() => {
        if (tEl.classList) tEl.classList.remove("num-affected");
      });
    }).filter(Boolean));
    log(`🌠 超新星骰：對周圍濺射 ${n.base} 點`);
  }

  for (const phase of ["add", "mult", "special"]) {
    for (const m of result.mechs) {
      if (m.phase !== phase) continue;
      const mEl = cellEl(m.r, m.c);
      if (!mEl) continue;   // 防護：格子 DOM 已不在（極端時序下不該發生，寧可跳過不要炸）
      const def = MECHANISMS[m.key];
      mEl.classList.add("mech-active");

      // 階段顏色：①加=青綠、②乘=金橘、③特殊=紫白
      const stageClass = phase === "add" ? "stage-add" : phase === "mult" ? "stage-mult" : "stage-special";
      m.affected.forEach(n => {
        const el = cellEl(n.r, n.c);
        if (el && el.classList) el.classList.add(stageClass);
      });

      // 特效：幾何光束／衝擊波／閃電
      const scope = m.params.scope || "around";
      if (scope === "row") beam(m.r, m.c, "row", m.key);
      else if (scope === "col") beam(m.r, m.c, "col", m.key);
      else shockwave(mEl, m.key, scope === "all" ? 250 : 170);
      if (m.key === "bolt") lightningStrike(mEl, mAvatar, m.key);

      if (m.params.setToMax) {
        // 頂尖：以當前值取最大，再逐張改寫
        let top = 0;
        for (const n of m.affected) top = Math.max(top, display.get(n.r * 100 + n.c));
        top = Math.round(top + (m.params.plus || 0));
        await Promise.all(m.affected.map(n => {
          const k = n.r * 100 + n.c;
          const nEl = cellEl(n.r, n.c);
          const from = display.get(k);
          display.set(k, top);
          if (!nEl) return null;
          nEl.classList.add("num-affected");
          return rollNumber(nEl, from, top);
        }).filter(Boolean));
        log(`${def.name}：周圍數字全部變為 ${top}`);
      } else if (m.params.combineLR) {
        // 雙生連結：左右兩張數字卡都變成兩者之和（只套用此步的合成值，後續摺疊／乘法另有階段）
        const cols = m.cells.map(p => p.c).sort((a, b) => a - b);
        const pair = m.affected.filter(n => n.r === m.r &&
          (n.c === cols[0] - 1 || n.c === cols[cols.length - 1] + 1));
        if (pair.length === 2) {
          const sum = Math.round(
            display.get(pair[0].r * 100 + pair[0].c) +
            display.get(pair[1].r * 100 + pair[1].c)) + (m.params.plus || 0);
          await Promise.all(pair.map(n => {
            const k = n.r * 100 + n.c;
            const nEl = cellEl(n.r, n.c);
            const from = display.get(k);
            display.set(k, sum);
            if (!nEl) return null;
            nEl.classList.add("num-affected");
            return rollNumber(nEl, from, sum);
          }).filter(Boolean));
        }
        log(`${def.name}：${m.note}`);
      } else if (m.params.syncSides) {
        // 完美同步：左右先相加，周圍全部同步為該總和
        const cols = m.cells.map(p => p.c).sort((a, b) => a - b);
        const pair = m.affected.filter(n => n.r === m.r &&
          (n.c === cols[0] - 1 || n.c === cols[cols.length - 1] + 1));
        if (pair.length === 2) {
          const sum = Math.round(
            display.get(pair[0].r * 100 + pair[0].c) +
            display.get(pair[1].r * 100 + pair[1].c)) + (m.params.plus || 0);
          await Promise.all(m.affected.map(n => {
            const k = n.r * 100 + n.c;
            const nEl = cellEl(n.r, n.c);
            const from = display.get(k);
            display.set(k, sum);
            if (!nEl) return null;
            nEl.classList.add("num-affected");
            return rollNumber(nEl, from, sum);
          }).filter(Boolean));
        }
        log(`${def.name}：${m.note}`);
      } else if (m.params.singleAdd) {
        // 暗殺星：單核先加成再乘
        if (m.affected.length === 1) {
          const n = m.affected[0];
          const k = n.r * 100 + n.c;
          const from = display.get(k);
          const to = Math.round((from + m.params.singleAdd) * m.params.singleMult);
          const nEl = cellEl(n.r, n.c);
          nEl.classList.add("num-affected");
          await rollNumber(nEl, from, to);
          display.set(k, to);
        }
        log(`${def.name}：${m.note}`);
      } else if (m.params.flat || m.params.perCard || m.params.colPer ||
                 m.params.shieldRate || m.params.devour) {
        // 這幾種只追加傷害／護盾／副作用，不改棋盤上的數字
        log(`${def.name}：${m.note || `額外 +${m.bonus}`}`);
      } else {
        const isCross = (n) => m.cells.some(p => Math.abs(p.r - n.r) + Math.abs(p.c - n.c) === 1);
        // 同一步的受影響數字一起滾，不再一張一張等（節奏從「排隊」變成「一波」）
        const jobs = m.affected.map(n => {
          const k = n.r * 100 + n.c;
          const from = display.get(k);
          // 每步取整，數值顯示與結算結果一致（不留浮點尾巴）
          let to;
          if (m.params.add) {
            let add = m.params.add;
            if (m.params.crossAdd && isCross(n)) add += m.params.crossAdd;
            to = Math.round(from + add);
            if (m.params.crossMult && isCross(n)) to = Math.round(to * m.params.crossMult);
          } else {
            let base = from;
            if (m.params.evenize && base % 2 === 1) base += 1;
            to = Math.round(base * m.mult);
          }
          display.set(k, to);
          const nEl = cellEl(n.r, n.c);
          if (!nEl) return null;
          nEl.classList.add("num-affected");
          return rollNumber(nEl, from, to);   // 從當前值往上滾，不會重播
        }).filter(Boolean);
        await Promise.all(jobs);
        const label = m.params.add ? "+" + m.params.add : `×${m.mult}`;
        log(`${def.name}：${label}${m.note && m.note !== `×${m.mult}` ? `（${m.note}）` : ""}`);
      }

      await animSleep(CONFIG.animStepMs);
      mEl.classList.remove("mech-active");
      for (const n of m.affected) {
        const el = cellEl(n.r, n.c);
        if (el && el.classList) el.classList.remove("num-affected", "stage-add", "stage-mult", "stage-special");
      }
    }

    // 1.5 空間摺疊：加法階段後、乘法前，全場數字 +warpAdd（與結算順序一致）
    if (phase === "add" && battle.warpActive && battle.warpAdd > 0) {
      await Promise.all(result.numbers.map(n => {
        const k = n.r * 100 + n.c;
        const nEl = cellEl(n.r, n.c);
        if (!nEl) return null;
        const from = display.get(k);
        const to = Math.round(from + battle.warpAdd);
        display.set(k, to);
        nEl.classList.add("num-affected");
        return rollNumber(nEl, from, to).then(() => {
          if (nEl.classList) nEl.classList.remove("num-affected");
        });
      }).filter(Boolean));
      log(`🌀 空間摺疊：全場數字 +${battle.warpAdd}`);
    }
  }

  // 3.5 結算後副作用：護盾、吞噬刪牌、過載冷卻
  if (result.shield > 0) {
    battle.shield += result.shield;
    addShieldAura();
    updateBattleBars();
    floatNumber("player-avatar", "🛡️+" + result.shield, "heal");
    log(`🛡️ 聖光祭壇：獲得 ${result.shield} 護盾（目前 ${battle.shield}）`);
  }
  for (const d of result.devour) {
    const gone = run.deck.find(c => c.uid === d.card.uid);
    const gain = d.value * (d.double ? 2 : 1);
    if (gone) run.deck = run.deck.filter(c => c.uid !== d.card.uid);
    // 被吞噬的卡已從牌組永久移除：只做標記，不從棋盤上抽格（結算週期內棋盤索引必須穩定），
    // 回合結束時也不會被推回棄牌堆（見回合清空區塊的 devoured 判斷）
    d.card.devoured = true;
    // 基礎傷害加在「吞噬者」本體：結算中的棋盤副本（本次傷害）＋牌組正本（永久成長）
    const owner = result.mechs.find(m => m.params.devour &&
      Math.abs(m.r - d.r) + Math.abs(m.c - d.c) === 1);
    if (owner && owner.card) {
      owner.card.bonusBase = (owner.card.bonusBase || 0) + gain;
      const deckOwner = owner.card.uid != null
        ? run.deck.find(c => c.uid === owner.card.uid)
        : null;
      if (deckOwner) deckOwner.bonusBase = (deckOwner.bonusBase || 0) + gain;
    }
    log(`🕳️ 吞噬者：永久移除數字卡 ${d.value}${d.double ? "（雙倍 → " + gain + "）" : ""}，自身基礎傷害 +${gain}`);
    updateHud();
  }
  if (result.heal > 0) {
    run.act = Math.min(run.maxAct, run.act + result.heal);
    flashHpGreen();
    floatNumber("player-avatar", "+" + result.heal, "heal");
    log(`🔋 行動值回復 ${result.heal}（血魔祭壇／生命之泉）`);
    updateBattleBars(); updateHud();
  }
  if (result.tempCards && result.tempCards.length) {
    for (const tpl of result.tempCards) {
      if (battle.hand.length >= currentHandSize()) break;
      battle.hand.push({ ...tpl, uid: uidSeq++ });
      log(`🃏 臨時複製卡加入手牌（${tpl.value} 點）`);
    }
  }
  // 不穩定骰補償：奇數結算為 1，落空的每張記入 pending——
  // 回合結束重抽時補抽（在結算當下抽會立刻被回合結束丟棄，等於白抽）
  if (result.chaosLucky > 0) {
    battle.chaosDrawPending = (battle.chaosDrawPending || 0) + result.chaosLucky;
    log(`🎲 不穩定骰：${result.chaosLucky} 張奇數落空變 1，下回合多抽 ${result.chaosLucky} 張牌`);
  }
  if (result.soulStealMax) {
    const gain = Math.round(result.total * result.soulStealMax);
    if (gain > 0) {
      run.maxAct += gain;
      run.act = Math.min(run.maxAct, run.act + gain);
      log(`💀 噬魂死神：總傷害的 ${Math.round(result.soulStealMax * 100)}% → 永久最大行動值 +${gain}`);
      updateBattleBars(); updateHud();
    }
  }
  if (result.chill.length) {
    // 過載：斬殺成功（本回合總傷 ≥ 剩血）免冷卻——貸款打牌只貸給打贏的人
    if (battle.monsterHp > result.total) {
      result.chill.forEach(uid => battle.chilledUids.add(uid));
      log(`❄️ 過載冷卻：${result.chill.length} 張數字卡下次抽到時數值減半`);
    } else {
      log("⚡ 過載：斬殺成功，這次不冷卻！");
    }
  }

  // 2. 道具效果（格擋由道具欄的 useItem 設定）
  const blocked = battle.roundBlock;

  // 3. 把傷害送到怪物：依「選項 → 結算方式」決定逐張或合成一擊
  const boardEl = document.getElementById("board");
  const hitNumbers = result.numbers.filter(n => n.value > 0);
  // 石像鬼：每張卡的傷害 -3（至少 1）；狙擊本回合無視減傷
  const reduction = (hasMonsterTrait("gargoyle") && !(battle.roundPierceMult > 1)) ? 3 : 0;
  // 額外傷害（連鎖 / 狙擊 / 不屈共鳴 / 破防易傷）
  const extra = (result.bonus || 0) + (result.pierceBonus || 0) +
    (result.desperation || 0) + (result.vulnerable || 0);
  const mode = settleMode();
  let dealt = 0;

  // v1.3.4 打擊感：舊的頭像抖動已被 monsterHitReact 取代
  // ——白閃＋擠壓回彈＋方向性位移，每一擊都有受擊方向。

  if (mode === "perCard") {
    // 每張數字卡留在原位：全部同時射出、錯開 55ms 落地，不再一張一張等 300ms
    // v1.3.4 打擊感：彈道 130ms；落地幀才扣血＋受擊白閃＋方向震動＋微頓幀＋升調音效
    const shots = hitNumbers.map(n => ({
      el: cellEl(n.r, n.c),
      label: Math.max(1, n.value - reduction),
    }));
    const last = shots.length - 1;
    await orbBarrage(shots, mAvatar, {
      duration: 130,
      stagger: 55,
      speed: settleSpeedFactor(),
      onLand: (i) => {
        if (settleGen !== battle.animGen) return;   // 舊世代彈道：新結算／新戰鬥已開始，停手
        if (battle.monsterHp <= 0) return;   // 前面幾顆已把怪物打倒
        const dmg = shots[i].label;
        battle.monsterHp = Math.max(0, battle.monsterHp - dmg);
        dealt += dmg;
        addDamageShown(dmg);
        updateBattleBars();
        floatNumber("monster-avatar", "-" + dmg, "damage");
        chainCount++;
        // 連擊升調：第 1 下 1.0、第 2 下 1.08…上限 1.6（回合結束 chainReset 歸零）
        sfx.play(dmg >= 15 ? "crit" : "hit", Math.min(1.6, 1 + Math.max(0, chainCount - 1) * 0.08));
        chainStep(chainCount, dmg >= 15);
        monsterHitReact(mAvatar, shots[i].el, dmg);
        directionalShake(dmg, shots[i].el);
        if (dmg >= 40) {   // 重擊：微頓幀 70ms＋低頻重擊音
          hitstop(70);
          sfx.play("thump");
        }
        if (i === last && typeof fxImpact === "function") fxImpact(mAvatar, "berserk");
      },
    });

    // 額外傷害最後一擊送出
    if (extra > 0 && battle.monsterHp > 0) {
      await flyOrb(boardEl, mAvatar, { duration: 130, label: extra, large: true });
      battle.monsterHp = Math.max(0, battle.monsterHp - extra);
      dealt += extra;
      addDamageShown(extra, "額外一擊");
      updateBattleBars();
      floatNumber("monster-avatar", "-" + extra, "damage");
      monsterHitReact(mAvatar, boardEl, extra);
      directionalShake(extra, boardEl);
      if (extra >= 40) {
        hitstop(70);
        sfx.play("thump");
      }
      await animSleep(160);
    }
  } else {
    // 一次總結算 / 快速：全部數字卡、額外加成與引爆餘震合成一擊
    const sum = hitNumbers.reduce((s, n) => s + Math.max(1, n.value - reduction), 0);
    const oneHit = sum + extra + (result.detonationDamage || 0);
    if (oneHit > 0) {
      if (mode === "single") {
        await flyOrb(boardEl, mAvatar, { duration: 130, label: oneHit, large: true });
      } else {
        await animSleep(60);
      }
      battle.monsterHp = Math.max(0, battle.monsterHp - oneHit);
      dealt = oneHit;
      addDamageShown(oneHit, "一次總結算");
      updateBattleBars();
      floatNumber("monster-avatar", "-" + oneHit, "damage");
      sfx.play(oneHit >= 15 ? "crit" : "hit");
      monsterHitReact(mAvatar, boardEl, oneHit);
      directionalShake(oneHit, boardEl);
      if (oneHit >= 40) {
        hitstop(70);
        sfx.play("thump");
      }
      await animSleep(180);
    }
  }

  // 3.6 引爆波（v1.3.0 規則級連鎖）：波源衝擊波 → 周圍格子逐一追射
  //     perCard 才逐波演出（一次總結算已把餘震併進一擊），連鎖計數與音調續升
  if (mode === "perCard") {
    for (const det of (result.detonations || [])) {
      if (battle.monsterHp <= 0) break;
      // 衝擊波視覺上限 3 個波源：波源多時不狂開 DOM 疊層（卡頓控制）
      det.sources.slice(0, 3).forEach(s => shockwave(cellEl(s.r, s.c), "berserk", 230));
      const waveShots = det.targets.map(t => ({ el: cellEl(t.r, t.c), label: t.value }));
      const waveDmgSum = det.targets.reduce((s, t) => s + t.value, 0);
      await orbBarrage(waveShots, mAvatar, {
        duration: 120,
        stagger: 55,
        speed: settleSpeedFactor(),
        onLand: (i) => {
          if (settleGen !== battle.animGen) return;   // 舊世代餘震：過期直接停手
          if (battle.monsterHp <= 0) return;
          const dmg = waveShots[i].label;
          battle.monsterHp = Math.max(0, battle.monsterHp - dmg);
          dealt += dmg;
          addDamageShown(dmg);
          updateBattleBars();
          floatNumber("monster-avatar", "-" + dmg, "damage");
          chainCount++;
          sfx.play("crit", Math.min(1.6, 1 + Math.max(0, chainCount - 1) * 0.08));
          chainStep(chainCount, true);
          monsterHitReact(mAvatar, waveShots[i].el, dmg);
          directionalShake(dmg, waveShots[i].el);
          if (dmg >= 40) {
            hitstop(70);
            sfx.play("thump");
          }
        },
      });
      log(`🌠 第 ${det.wave} 波引爆：${det.targets.length} 張卡餘震，+${waveDmgSum} 傷害`);
      await animSleep(200);   // 波間停頓：讓每一波被看見，不是糊成一串
    }
  }

  if (reduction > 0 && dealt !== result.total) {
    log(`💥 總計 ${dealt} 傷害（石像鬼減傷 -${reduction}/張）！怪物剩 ${battle.monsterHp} HP`);
  } else {
    log(`💥 總計 ${result.total} 傷害！怪物剩 ${battle.monsterHp} HP`);
  }
  result.dealt = dealt;
  battle.damageNote = "本回合合計";
  renderDamagePanel();

  // 吸血道具：造成傷害的 50% 轉為回復
  if (battle.roundLifesteal && result.total > 0) {
    const heal = Math.round(result.total * 0.5);
    const before = run.act;
    run.act = Math.min(run.maxAct, run.act + heal);
    // 生命汲取：溢出轉護盾
    if (battle.roundShieldOverflow) {
      const overflow = heal - (run.act - before);
      if (overflow > 0) {
        battle.shield += overflow;
        addShieldAura();
        log(`🩸 吸血溢出 ${overflow} → 轉為護盾（護盾 ${battle.shield}）`);
      }
    }
    updateBattleBars(); updateHud();
    flashHpGreen();
    bloodOrbs(mAvatar, pAvatar, 4);
    floatNumber("player-avatar", "+" + heal, "heal");
    log(`🩸 吸血：回復 ${heal} 行動值`);
  }

  await animSleep(CONFIG.animHitMs);

  if (battle.monsterHp <= 0) {
    await playMonsterDeath();   // 擊破演出：白閃、碎成像素、聚光燈熄滅
    releaseSettlementLock();
    return battleVictory();
  }

  // 行動值已見底（前回合被扣到 0）：這次攻擊沒打死怪物 → 失敗
  // （打死的話走上面的勝利分支：歸零後的逆轉仍然成立）
  if (run.act <= 0 && battle.monsterHp > 0) {
    releaseSettlementLock();
    return endRun(false);
  }

  // 4. 怪物以陣型攻擊（蜂群：分成 3 段，格擋只能擋 1 段）
  const mBoardEl = document.getElementById("monster-board");
  mBoardEl.classList.remove("monster-board-flash"); void mBoardEl.offsetWidth;
  mBoardEl.classList.add("monster-board-flash");
  mAvatar.classList.remove("lunge"); void mAvatar.offsetWidth;
  mAvatar.classList.add("lunge");
  await animSleep(300);
  const attackHits = hasMonsterTrait("swarm") ? 3 : 1;
  const perHit = Math.max(1, Math.ceil(battle.monsterDmg / attackHits));
  let blocksLeft = blocked ? 1 : 0;   // 格擋只擋得住 1 段
  let blockedAny = false;
  for (let hit = 0; hit < attackHits; hit++) {
    if (blocksLeft > 0) {
      blocksLeft--;
      blockedAny = true;
      breakShieldAura();
      floatNumber("player-avatar", "格擋!", "blocked");
      sfx.play("block");
      log(`🛡️ 格擋成功！怪物第 ${attackHits > 1 ? "1" : "整"} 段攻擊（${perHit}）被抵擋！`);
      // 絕對反擊：把被擋下的那段攻擊反彈給怪物
      if (battle.roundReflect && perHit > 0) {
        battle.monsterHp = Math.max(0, battle.monsterHp - perHit);
        updateBattleBars();
        floatNumber("monster-avatar", "-" + perHit, "damage");
        monsterHitReact(mAvatar, pAvatar, perHit);
        directionalShake(perHit, pAvatar);
        log(`⚔️ 絕對反擊：反彈 ${perHit} 傷害！怪物剩 ${battle.monsterHp} HP`);
        if (battle.monsterHp <= 0) {
          removeShieldAura();
          await playMonsterDeath();   // 反擊打倒也算擊破
          releaseSettlementLock();
          return battleVictory();
        }
      }
      continue;
    }
    // 破防道具 -50%／狂暴堆疊反噬 +50%（v1.3.0 對賭代價）
    let incoming = perHit * (battle.roundExpose ? 0.5 : 1) * (battle.roundBerserkStack ? 1.5 : 1);
    incoming = Math.max(1, Math.round(incoming));
    // 護盾先吸收
    if (battle.shield > 0) {
      const absorbed = Math.min(battle.shield, incoming);
      battle.shield -= absorbed;
      incoming -= absorbed;
      log(`🛡️ 護盾吸收 ${absorbed} 傷害（護盾剩 ${battle.shield}）`);
    }
    if (incoming <= 0) {
      breakShieldAura();
      floatNumber("player-avatar", "護盾!", "blocked");
      sfx.play("block");
      updateBattleBars(); updateHud();
      log("🛡️ 怪物攻擊被護盾完全吸收！");
    } else {
      const wasAct = run.act;
      run.act = Math.max(0, run.act - incoming);
      updateBattleBars(); updateHud();
      pAvatar.classList.remove("flash-red"); void pAvatar.offsetWidth;
      pAvatar.classList.add("flash-red");
      floatNumber("player-avatar", "-" + incoming, "hurt");
      sfx.play("hurt");
      log(`👹 怪物陣型攻擊 ${incoming} 傷害${attackHits > 1 ? `（第 ${hit + 1}/${attackHits} 段）` : ""}${battle.roundBerserkStack ? "（狂暴反噬 +50%）" : ""}！玩家行動值剩 ${run.act}`);
      // 蓄力骰賭爆：被打中 → 手牌蓄力骰蓄能層數 -1（最低 0）
      resetChargedDiceOnHurt();
      // 局內聖物：被打中鉤子（腎上腺素注射器抽牌）
      relicsOnTakeDamage({ amount: incoming });
      if (run.act <= 0) {
        // 不屈已用過：同場第二次歸零直接倒下
        if (wasAct > 0 && battle.lastStandUsed) {
          removeShieldAura();
          releaseSettlementLock();
          return endRun(false);
        }
        break;
      }
    }
    if (attackHits > 1) await animSleep(120);   // 分段之間的小間隔
  }
  if (blockedAny && attackHits === 1) {
    log(`🛡️ 怪物陣型攻擊（${battle.monsterDmg}）被完全抵擋！`);
  }
  removeShieldAura();   // 護盾光環在怪物攻擊結束後消失
  await animSleep(CONFIG.animHitMs);

  if (run.act <= 0 && !battle.lastStandUsed) {
    // 不屈（每場限 1 次）：發動最後一搏——下回合打不死怪物才會失敗
    battle.lastStandUsed = true;
    battle.lastStand = true;
    updateBattleBars();
    log("🔥 不屈！行動值見底——把握最後一擊，下回合打不死怪物就會失敗");
  }

  // 5. 回合結束：打出的卡與剩餘手牌進棄牌堆，怪物擺新陣型，重新抽牌
  //    例外：蓄力骰「保留」在手牌並累積數值；功能卡（白色）打出即消耗
  const retained = [];
  for (const card of battle.hand) {
    if (card.type === "number" && (card.dice === "charge" || card.dice === "supernova")) {
      const t = DICE_TRAITS[card.dice];
      const grow = (t.charge || 3) + (t.growCharge || 2) * (card.level || 0);
      card.value += grow;
      retained.push(card);
      log(`⚡ ${t.name}保留在手牌：數值 +${grow} → ${card.value}`);
      // 蓄力骰賭爆（v1.3.0）：保留滿 2 個回合 → 過載，打出／自動引爆時 ×3
      if (card.dice === "charge") {
        card.chargeRounds = (card.chargeRounds || 0) + 1;
        if (!card.primed && card.chargeRounds >= 2) {
          card.primed = true;
          log(`💥 ${t.name}過載完成：引爆時 ×3（引爆前被打中蓄能 -1，最低 0）`);
        }
      }
    }
  }
  // 永動連鎖核心：回合結束自動複製 1 張臨時卡（取場上最高點數數字卡）
  const hasPerpetual = battle.board.some(row =>
    row.some(c => c && c.type === "mech" && c.mech === "perpetual_core"));
  let perpetualTpl = null;
  if (hasPerpetual) {
    let best = -1;
    for (const row of battle.board) for (const c of row) {
      if (c && c.type === "number" && (c.value || 0) > best) {
        best = c.value || 0;
        perpetualTpl = { type: "number", min: best, max: best, value: best, level: 0, temp: true };
      }
    }
  }
  // 棋盤清空：多格卡（2×2／1×3）的每個佔格都指向同一個物件，逐格推入棄牌堆
  // 會讓同一張卡重複入堆 → 重洗後變成多張分身（牌組／數值污染）。以 uid／身分去重。
  // ・吞噬者永久移除的卡（devoured）不再回流牌組
  // ・臨時複製卡（temp：雙子／萬花筒／永動核心副本）用完即棄，不進棄牌堆
  // ・離開棋盤時清掉 anchor，避免殘留上一回合的座標
  const discarded = new Set();
  for (const row of battle.board) {
    for (const card of row) {
      if (!card) continue;
      const key = card.uid != null ? "u" + card.uid : card;
      if (discarded.has(key)) continue;
      discarded.add(key);
      card.anchor = null;
      if (card.devoured) continue;
      if (card.temp && card.type !== "curse") continue;   // 詛咒卡仍會沉澱在棄牌堆（詛咒上限判定用）
      battle.discardPile.push(card);
    }
  }
  for (const card of battle.hand) if (!retained.includes(card)) battle.discardPile.push(card);
  battle.hand = retained;
  battle.board = newBoard();
  battle.frozenCells.clear();        // 凍結格標記不跨回合（applyMonsterRoundStart 會重新標）
  battle.placedThisRoundUids.clear();
  // 新回合：重置道具使用次數與臨時效果
  battle.itemUsesLeft = 1;
  battle.roundPierceMult = 1;
  battle.hasteFreePending = false;
  battle.roundBlock = false;
  battle.roundReflect = false;
  battle.roundShieldOverflow = false;
  battle.roundLifesteal = false;
  battle.roundExpose = false;
  battle.warpActive = false;
  battle.warpAdd = 0;
  battle.roundBerserkStack = false;   // 狂暴堆疊反噬：每回合重置
  battle.fieldMergeUsed = false;      // 戰地熔合：每回合限 1 次
  battle.twinSpawnsThisRound = 0;     // 雙子骰複製：每回合限 1 張
  battle.kaleidoSpawnsThisRound = 0;  // 萬花筒複製：每回合限 1 張
  battle.relicAdrenalineUsed = false; // 腎上腺素注射器：緊急抽牌每回合重置
  clearRoundMarks();
  buildMonsterFormation(battle.monsterConfig);
  drawCards(Math.max(0, currentHandSize() - battle.hand.length));
  if (perpetualTpl && battle.hand.length < currentHandSize()) {
    battle.hand.push({ ...perpetualTpl, uid: uidSeq++ });
    log(`♾️ 永動連鎖核心：複製臨時卡 ${perpetualTpl.value} 入手牌`);
  }
  consumeChaosDrawPending();   // 不穩定骰補償：上回合落空的奇數 → 本回合多抽
  if (applyMonsterRoundStart()) return;   // 保留倒下管線（行動值制下毒傷不再直接倒下）
  relicsOnTurnStart();    // 局內聖物：回合開始鉤子（破冰重錘在凍結後敲冰）
  releaseSettlementLock();   // 新回合回到出牌狀態，放開結算鎖
  document.getElementById("confirm-btn").disabled = false;
  renderBattle();
  showRoundBanner(battle.round + 1);   // 回合彈窗：新回合開始
}

/* ============================================================
 * 【戰鬥勝利 → 獎勵】
 * ============================================================ */
function battleVictory() {
  setResolving(false);   // v1.4.3：勝利瞬間解除「可看不可動」鎖定＋清殘留特效
  clearBattleFx();
  if (battle.tutorial) return tutorialVictory();   // 教學關卡：不發金幣、不進獎勵畫面
  // 戰後恢復行動值：恢復量隨「打過的怪物數」成長（基礎 + 每殺一隻 +2）＋永久被動加成
  // 軟上限：最大行動值的 30%（行動值成長也不會讓恢復通膨，聖泉／休息維持價值）
  const recoverCap = Math.round(run.maxAct * CONFIG.actRecoverCapRatio);
  const passiveBonus = 3 * ((run.passives && run.passives.recover) || 0);
  const recover = Math.min(recoverCap,
    CONFIG.actRecoverBase + CONFIG.actRecoverPerSlain * (run.slain || 0) + passiveBonus);
  if (run.act < run.maxAct) {
    run.act = Math.min(run.maxAct, run.act + recover);
    log(`🔋 戰後恢復 ${recover} 行動值（目前 ${run.act} / ${run.maxAct}）`);
  }
  run.slain = (run.slain || 0) + 1;
  updateHud();
  const cfg = battle.monsterConfig;
  let gold = randBetween(cfg.goldMin, cfg.goldMax);
  if (run.arenaBonus) {
    gold *= 2;   // 競技場：勝利金幣加倍
    run.arenaBonus = false;
    log("🏟️ 競技場：勝利金幣加倍！");
  }
  run.gold += gold;
  battle.active = false;
  battle.gameOver = true;
  // 黃金聖像：戰勝時額外獲得「剩餘護盾 ×1」金幣
  const hasGoldenIdol = battle.board.some(row =>
    row.some(c => c && c.type === "mech" && c.mech === "golden_idol"));
  let idolGold = 0;
  if (hasGoldenIdol && battle.shield > 0) {
    idolGold = battle.shield;
    run.gold += idolGold;
    log(`👑 黃金聖像：剩餘護盾 ${battle.shield} → 額外 ${idolGold} 金幣`);
  }
  updateHud();
  log(`🎉 勝利！獲得 ${gold + idolGold} 金幣`);
  // 局內聖物：勝利鉤子＋精英／BOSS 掉落 1 個隨機未持有聖物（上限 MAX_RELICS 個）
  const relicDrop = relicsOnBattleWin(battle.nodeType);
  if (relicDrop) {
    const r = RELICS[relicDrop];
    log(`💎 拾獲聖物：${r.icon} ${r.name}——${r.desc}`);
    if (typeof renderBattleSide === "function") renderBattleSide();   // 側欄聖物欄即時更新
  }

  document.getElementById("reward-gold").textContent = gold + idolGold;
  sfx.play("victory");
  victoryConfetti(28);   // 勝利彩帶特效
  if (battle.nodeType === "normal") {
    // 普通戰鬥：底部彈出戰後商店（卡包抽卡，取代三選一獎勵）
    openPostShop(gold + idolGold);
    return;
  }
  // 精英／Boss：維持三選一獎勵畫面
  // 三張隨機獎勵卡
  // v1.4.x：第 2 層起的精英戰利品，整組 35% 機率含 1 張綠色特殊卡（Boss 維持純卡池）
  const pool = buildRewardPool();
  const row = document.getElementById("reward-cards");
  row.innerHTML = "";
  pool.forEach(tpl => {
    const card = makeCard({ ...tpl });
    const div = document.createElement("div");
    div.innerHTML = cardHtml(card);
    const el = div.firstChild;
    el.setAttribute("data-desc", cardDesc(card) + " ／ 點擊加入牌組");
    el.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      showConfirm(`確定將「${cardName(card)}」加入牌組？`, () => pickRewardCard(tpl), "確定加入");
    });
    row.appendChild(div);
  });
  showScreen("reward");
}

function pickRewardCard(tpl) {
  const card = makeCard({ ...tpl });
  run.deck.push(card);
  updateHud();
  // 全屏彈窗展示獲得的卡，確認後才完成節點
  showCardPopup(card, "獲得卡牌", () => finishNode(), "收下");
}

function pickRewardUpgrade() {
  openDeckScreen("reward");
}