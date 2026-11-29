"use strict";


/* ============================================================
 * 【戰鬥：結算流程】
 * ============================================================ */
// 飄浮數字的車道（dx, dy）：連續命中時左右交錯，避免疊成一團
const FLOAT_LANES = [[-46, 2], [46, 4], [0, -8], [-23, 9], [23, -3]];
let floatLane = 0;

function floatNumber(avatarId, text, cls) {
  const avatar = document.getElementById(avatarId);
  const span = document.createElement("span");
  // 依傷害量級切換樣式：<20 普通、20~49 重擊、>=50 暴擊
  const tier = damageTier(text);
  span.className = "float-num " + cls + (tier ? " " + tier : "");
  span.textContent = text;
  // 齊射時多顆數字在 200ms 內連續生成：依序換車道，不然全疊在同一個點看不清
  if (span.style && span.style.setProperty) {
    const lane = FLOAT_LANES[floatLane++ % FLOAT_LANES.length];
    span.style.setProperty("--fx-dx", (lane[0] + rand(5) - 2) + "px");
    span.style.setProperty("--fx-dy", (lane[1] + rand(5) - 2) + "px");
  }
  avatar.appendChild(span);
  setTimeout(() => span.remove(), 1000);
}

function cellEl(r, c) {
  return document.getElementById("board").children[r * CONFIG.gridSize + c];
}

/* ============================================================
 * 【結算動畫時間控制】總時長硬上限 2 秒
 *   animSpeed：依預估總時長等比壓縮所有等待（讓節奏平均，不是砍尾段）
 *   animDeadline：硬性截止時間，任何等待都不超過剩餘時間
 * ============================================================ */
const ANIM_BUDGET_MS = 2000;
// 取整誤差與 timer 排程開銷會累積：等比壓縮目標留 5%、硬截止再留一個 timer tick
const ANIM_TARGET_MS = Math.floor(ANIM_BUDGET_MS * 0.95);
const ANIM_DEADLINE_MS = ANIM_BUDGET_MS - 60;
let animSpeed = 1;
let animDeadline = 0;

function animSleep(ms) {
  const scaled = Math.max(0, Math.floor(ms * animSpeed * settleSpeedFactor()));
  if (scaled < 4) return Promise.resolve();   // 太短不值得排 timer（瀏覽器最小 4ms，反而更慢）
  const left = animDeadline ? animDeadline - Date.now() : Infinity;
  if (left <= 0) return Promise.resolve();
  return sleep(Math.min(scaled, left));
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

// 預估這次結算的所有等待總和（用於算壓縮倍率；高估只會讓動畫更快，不會超時）
function estimateSettleMs(result) {
  const ROLL = 200;   // rollNumber：5 步 × 40ms
  const ORB = 300;
  let ms = CONFIG.animHitMs * 2 + 300;   // 兩次傷害停留 + 怪物衝刺

  // 特殊骰：基礎值滾動 + 120ms 停頓
  for (const n of result.numbers) if (n.base !== n.raw) ms += ROLL + 120;

  // 超新星濺射：每格一次滾動
  for (const n of result.numbers) {
    if (n.dice !== "supernova") continue;
    for (const t of result.numbers) {
      if (t === n) continue;
      if (Math.abs(t.r - n.r) <= 1 && Math.abs(t.c - n.c) <= 1) ms += ROLL;
    }
  }

  // 機制卡：步進間隔 + 受影響數字的滾動
  for (const m of result.mechs) {
    ms += CONFIG.animStepMs;
    const noRoll = m.params.flat || m.params.perCard || m.params.colPer ||
                   m.params.shieldRate || m.params.devour;
    if (noRoll) continue;
    let rolls = m.affected.length;
    if (m.params.combineLR) rolls = Math.min(2, rolls);
    ms += ROLL * rolls;
  }

  // 空間摺疊：全場滾動
  if (battle.warpActive && battle.warpAdd > 0) ms += ROLL * result.numbers.length;

  // 齊射命中：逐張是「一輪齊射（每顆再錯開 55ms）」，一次總結算只有一擊
  const hitCount = result.numbers.filter(n => n.value > 0).length;
  if (settleMode() === "perCard") {
    if (hitCount > 0) ms += ORB + 55 * (hitCount - 1);
  } else if (hitCount > 0) {
    ms += ORB;
  }

  // 額外一擊（連鎖／狙擊）：逐張結算時另外送一擊
  const extra = (result.bonus || 0) + (battle.roundBonus || 0);
  if (extra > 0 && settleMode() === "perCard") ms += 320 + 160;

  // 蜂群：分段攻擊的段間停頓
  if (hasMonsterTrait("swarm")) ms += 120 * 2;

  return ms;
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
// 單顆走 orbBarrage 的同一個管線，速度吃 animSpeed 與快速結算倍率
async function flyOrb(fromEl, toEl, opts) {
  const o = opts || {};
  const duration = o.duration || 320;
  const raw = 8 + duration + 40;
  const speed = fxVolleySpeed(raw, 1, 0);
  await orbBarrage([{ el: fromEl, label: o.label, large: o.large }], toEl,
    { duration: duration, stagger: 0, speed: speed });
}

// 齊射速度：吃動畫壓縮倍率，同時保證整輪（含錯開）塞得進剩餘截止時間
function fxVolleySpeed(rawMs, count, stagger) {
  const total = rawMs + Math.max(0, (count || 1) - 1) * (stagger || 0);
  let speed = animSpeed * settleSpeedFactor();
  const left = animDeadline ? animDeadline - Date.now() : Infinity;
  if (isFinite(left) && left > 0) speed = Math.min(speed, left / Math.max(1, total));
  return Math.max(0.05, speed);
}

// 高傷害時的畫面震動
function shakeBattleRow() {
  let row = null;
  try { row = document.querySelector("#battle-view"); } catch (e) { row = null; }
  if (!row || !row.classList) return;
  row.classList.remove("app-shake");
  void row.offsetWidth;
  row.classList.add("app-shake");
}

async function confirmAttack() {
  if (!battle.active || battle.animating || battle.gameOver) return;
  const placed = battle.board.flat().filter(Boolean).length;
  if (placed === 0) { log("請先放至少一張卡！"); return; }
  tutorialEvent("confirm");
  // 結算在觀戰鏡頭演出：棋盤躺回地上，傷害面板從 0 開始累加
  setBattleView("stage");
  resetDamageShown("結算中…");

  battle.round++;
  log(`—— 第 ${battle.round} 回合 ——`);
  const result = calculateDamage(battle.board, {
    warp: battle.warpActive,
    warpAdd: battle.warpAdd || 0,
  });

  // 道具（狙擊）：本回合攻擊加成
  if (battle.roundBonus > 0) {
    result.total += battle.roundBonus;
    log(`🎯 狙擊道具加成：總傷害 +${battle.roundBonus}`);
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
          battle.animating = false;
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

// 對外入口：先依預估時長設定壓縮倍率與硬截止，再播放結算
// 結束後（含提前勝利／陣亡的 return）一律還原正常速度
async function playAttackAnimation(result) {
  const est = estimateSettleMs(result);
  animSpeed = est > ANIM_TARGET_MS ? ANIM_TARGET_MS / est : 1;
  animDeadline = Date.now() + ANIM_DEADLINE_MS;
  try {
    await runAttackSettlement(result);
  } finally {
    animSpeed = 1;
    animDeadline = 0;
  }
}

async function runAttackSettlement(result) {
  battle.animating = true;
  document.getElementById("confirm-btn").disabled = true;
  const mAvatar = document.getElementById("monster-avatar");
  const pAvatar = document.getElementById("player-avatar");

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
    if (gone) run.deck = run.deck.filter(c => c.uid !== d.card.uid);
    const gain = d.value * (d.double ? 2 : 1);
    d.card.bonusBase = (d.card.bonusBase || 0) + gain;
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
  // 石像鬼：每張卡的傷害 -3（至少 1）
  const reduction = hasMonsterTrait("gargoyle") ? 3 : 0;
  // 額外傷害（連鎖 / 狙擊道具）
  const extra = (result.bonus || 0) + (battle.roundBonus || 0);
  const mode = settleMode();
  let dealt = 0;

  if (mode === "perCard") {
    // 每張數字卡留在原位：全部同時射出、錯開 55ms 落地，不再一張一張等 300ms
    const shots = hitNumbers.map(n => ({
      el: cellEl(n.r, n.c),
      label: Math.max(1, n.value - reduction),
    }));
    const last = shots.length - 1;
    const shakeMonster = () => {
      if (!mAvatar.classList) return;
      mAvatar.classList.remove("shake");
      void mAvatar.offsetWidth;
      mAvatar.classList.add("shake");
    };
    await orbBarrage(shots, mAvatar, {
      duration: 300,
      stagger: 55,
      speed: fxVolleySpeed(8 + 300 + 40, shots.length, 55),
      onLand: (i) => {
        if (battle.monsterHp <= 0) return;   // 前面幾顆已把怪物打倒
        const dmg = shots[i].label;
        battle.monsterHp = Math.max(0, battle.monsterHp - dmg);
        dealt += dmg;
        addDamageShown(dmg);
        updateBattleBars();
        floatNumber("monster-avatar", "-" + dmg, "damage");
        sfx.play(dmg >= 20 ? "crit" : "hit");
        if (i === 0 || i === last) shakeMonster();   // 整串只震頭尾，連震會糊成一團
        if (i === last || dmg >= 20) fxImpact(mAvatar, "berserk");
      },
    });

    // 額外傷害最後一擊送出
    if (extra > 0 && battle.monsterHp > 0) {
      await flyOrb(boardEl, mAvatar, { duration: 320, label: extra, large: true });
      battle.monsterHp = Math.max(0, battle.monsterHp - extra);
      dealt += extra;
      addDamageShown(extra, "額外一擊");
      updateBattleBars();
      floatNumber("monster-avatar", "-" + extra, "damage");
      mAvatar.classList.remove("shake"); void mAvatar.offsetWidth;
      mAvatar.classList.add("shake");
      await animSleep(160);
    }
  } else {
    // 一次總結算 / 快速：全部數字卡與額外加成合成一擊
    const sum = hitNumbers.reduce((s, n) => s + Math.max(1, n.value - reduction), 0);
    const oneHit = sum + extra;
    if (oneHit > 0) {
      if (mode === "single") {
        await flyOrb(boardEl, mAvatar, { duration: 340, label: oneHit, large: true });
      } else {
        await animSleep(60);
      }
      battle.monsterHp = Math.max(0, battle.monsterHp - oneHit);
      dealt = oneHit;
      addDamageShown(oneHit, "一次總結算");
      updateBattleBars();
      floatNumber("monster-avatar", "-" + oneHit, "damage");
      sfx.play(oneHit >= 20 ? "crit" : "hit");
      mAvatar.classList.remove("shake"); void mAvatar.offsetWidth;
      mAvatar.classList.add("shake");
      await animSleep(180);
    }
  }

  // 高傷害（>=20）觸發畫面震動
  if (result.total >= 20) shakeBattleRow();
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
    battle.animating = false;
    return battleVictory();
  }

  // 行動值已見底（前回合被扣到 0）：這次攻擊沒打死怪物 → 失敗
  // （打死的話走上面的勝利分支：歸零後的逆轉仍然成立）
  if (run.act <= 0 && battle.monsterHp > 0) {
    battle.animating = false;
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
        mAvatar.classList.remove("shake"); void mAvatar.offsetWidth;
        mAvatar.classList.add("shake");
        log(`⚔️ 絕對反擊：反彈 ${perHit} 傷害！怪物剩 ${battle.monsterHp} HP`);
        if (battle.monsterHp <= 0) {
          removeShieldAura();
          await playMonsterDeath();   // 反擊打倒也算擊破
          battle.animating = false;
          return battleVictory();
        }
      }
      continue;
    }
    // 破防道具：怪物攻擊 -50%
    let incoming = Math.max(1, Math.round(perHit * (battle.roundExpose ? 0.5 : 1)));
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
      log(`👹 怪物陣型攻擊 ${incoming} 傷害${attackHits > 1 ? `（第 ${hit + 1}/${attackHits} 段）` : ""}！玩家行動值剩 ${run.act}`);
      if (run.act <= 0) {
        // 不屈已用過：同場第二次歸零直接倒下
        if (wasAct > 0 && battle.lastStandUsed) {
          removeShieldAura();
          battle.animating = false;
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
  for (const row of battle.board) {
    for (const card of row) if (card) battle.discardPile.push(card);
  }
  for (const card of battle.hand) if (!retained.includes(card)) battle.discardPile.push(card);
  battle.hand = retained;
  battle.board = newBoard();
  // 新回合：重置道具使用次數與臨時效果
  battle.itemUsesLeft = 1;
  battle.roundBonus = 0;
  battle.roundBlock = false;
  battle.roundReflect = false;
  battle.roundShieldOverflow = false;
  battle.roundLifesteal = false;
  battle.roundExpose = false;
  battle.warpActive = false;
  battle.warpAdd = 0;
  clearRoundMarks();
  buildMonsterFormation(battle.monsterConfig);
  drawCards(Math.max(0, currentHandSize() - battle.hand.length));
  if (perpetualTpl && battle.hand.length < currentHandSize()) {
    battle.hand.push({ ...perpetualTpl, uid: uidSeq++ });
    log(`♾️ 永動連鎖核心：複製臨時卡 ${perpetualTpl.value} 入手牌`);
  }
  if (applyMonsterRoundStart()) return;   // 保留倒下管線（行動值制下毒傷不再直接倒下）
  battle.animating = false;
  document.getElementById("confirm-btn").disabled = false;
  renderBattle();
  showRoundBanner(battle.round + 1);   // 回合彈窗：新回合開始
}

/* ============================================================
 * 【戰鬥勝利 → 獎勵】
 * ============================================================ */
function battleVictory() {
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
  const pool = shuffle(CARD_POOL).slice(0, 3);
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