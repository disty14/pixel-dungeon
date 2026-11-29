"use strict";

/* ============================================================
 * 【戰鬥：繪製】
 * ============================================================ */
// 疾風餘勢：本回合「下一個」道具不消耗的機率
const HASTE_FREE_CHANCE = 0.5;
// 特殊骰的種類提示（v1.3.1）：家族邊框 class＋像素小圖示＋蓄能進度角標
// 讓特殊骰跟純骰一眼分得出來，不用滑鼠懸浮看說明
function diceHintParts(card) {
  const t = cardTrait(card);
  if (!t) return { famClass: "", iconHtml: "" };
  const famClass = t.family ? " fam-" + t.family : "";
  const iconHtml = t.icon ? `<span class="dice-icon">${pxSvg(t.icon)}</span>` : "";
  return { famClass, iconHtml };
}

// 蓄力骰的蓄能進度角標（⚡N/2）；已過載時不顯示（改由 primed 紅光＋💥角標表示）
function chargeTagHtml(card) {
  if (card.type !== "number" || card.dice !== "charge" || card.primed) return "";
  return `<span class="charge-tag">⚡${Math.min(2, card.chargeRounds || 0)}/2</span>`;
}

/* ============================================================
 * 【機制卡效果徽章】（v1.3.5）手牌與棋盤上的機制卡直接顯示核心數值
 *   （×2、+3、盾60% 之類），不用點開詳情就能比較強度
 * ============================================================ */
function mechBadgeText(card) {
  const lv = card.level || 0;
  const f = (n) => String(Math.round(n * 100) / 100);
  switch (card.mech) {
    case "berserk": return "×" + f(2 + lv);
    case "boost": return "+" + (3 + 2 * lv);
    case "chain": return "+" + (4 + 2 * lv);
    case "peak": return "MAX";
    case "corrode": return "+" + (60 + 20 * lv) + "%";
    case "spring": return "♥" + (30 + 10 * lv) + "%";
    case "rowboost": return "列+" + (6 + 3 * lv);
    case "colossus": return "×" + f(3 + 0.5 * lv);
    case "bolt": return "+" + (15 + 5 * lv) + "擊";
    case "sacrifice": return "×" + f(2.5 + 0.25 * lv);
    case "parity": return "×" + f(2.5 + 0.4 * lv);
    case "crosshair": return "十+" + (6 + 3 * lv);
    case "lone_wolf": return "×" + f(4 + 0.5 * lv);
    case "devourer": return "吞≤10";
    case "overclock": return "×" + f(2.4 + 0.3 * lv);
    case "altar": return "盾" + (60 + 20 * lv) + "%";
    case "railgun": return "+" + (10 + 4 * lv) + "/張";
    case "synergy_bridge": return "合併";
    case "amp_tower": return "全+" + (4 + 2 * lv);
    case "storm_matrix": return "+" + (8 + 2 * lv) + "/張";
    case "perfect_sync": return "同步";
    case "void_rift": return "×" + f(2.5 + 0.25 * lv);
    case "star_cannon": return "+" + (8 + 2 * lv);
    case "titan": return "×" + f(3.5 + 0.5 * lv);
    case "heaven_bolt": return "+" + (25 + 5 * lv);
    case "blood_altar": return "×" + f(3 + 0.25 * lv);
    case "absolute_order": return "×" + f(2.8 + 0.2 * lv);
    case "assassin_star": return "×" + f(3 + 0.5 * lv);
    case "abyss_maw": return "吞×2";
    case "overclock_core": return "×" + f(2.8 + 0.3 * lv);
    case "holy_bastion": return "盾" + (100 + 10 * lv) + "%";
    case "rail_array": return "+" + (12 + 4 * lv) + "/張";
    case "infinite_loop": return "合併";
    case "perpetual_core": return "+" + (6 + 2 * lv);
    case "golden_idol": return "盾" + (80 + 10 * lv) + "%";
    case "soul_scythe": return "魂25%";
    case "cornerstone": return "全+" + (5 + 3 * lv);
    case "fullhouse": return "列+" + (3 + lv);
    case "diagonal": return "×" + f(2 + 0.4 * lv);
    case "verdant": return "+" + (4 + 2 * lv);
    case "thorn": return "×" + f(2.2 + 0.2 * lv);
    case "clover": return "+" + (6 + 3 * lv);
    default: return "";
  }
}

function mechBadgeHtml(card) {
  const t = mechBadgeText(card);
  return t ? `<span class="mech-badge">${t}</span>` : "";
}

function cardHtml(card) {
  const lv = card.level ? `<span class="lvl">★${card.level}</span>` : "";
  if (card.type === "number") {
    const hint = diceHintParts(card);
    return `<div class="card number big${hint.famClass}">${numberFace(card)}${lv}${hint.iconHtml}${chargeTagHtml(card)}</div>`;
  }
  if (card.type === "curse") {
    return `<div class="card curse big">☠${lv}</div>`;
  }
  if (card.type === "mech") {
    const m = MECHANISMS[card.mech];
    const green = typeof GREEN_MECHS !== "undefined" && GREEN_MECHS.includes(card.mech) ? " green" : "";
    return `<div class="card mech big${green}">${pxSvg(m.icon)}${lv}${mechBadgeHtml(card)}<div class="card-name">${m.name}</div></div>`;
  }
  const f = FUNC_CARDS[card.func];
  return `<div class="card func big">${pxSvg(f.icon)}${lv}<div class="card-name">${f.name}</div></div>`;
}

// 怪物名稱與頭像（種類由 MONSTER_TYPES 決定；雙特性時名稱追加第二特性出處）
function renderMonsterInfo() {
  const def = MONSTER_TYPES[battle.monsterType];
  if (!def) return;
  // 雙特性顯示：附加特性來自哪隻怪物，就借用它的名字標記（例：史萊姆 × 冰霜）
  const extraKey = battle.monsterExtraTrait || null;
  const extraDef = extraKey
    ? Object.keys(MONSTER_TYPES).find(k => MONSTER_TYPES[k].trait === extraKey && k !== battle.monsterType)
    : null;
  const shownName = extraDef ? `${def.name} × ${MONSTER_TYPES[extraDef].name}` : def.name;
  const shownDesc = extraDef
    ? `${def.desc}／${MONSTER_TYPES[extraDef].desc}` : def.desc;
  const nameEl = document.getElementById("monster-name");
  if (nameEl) {
    nameEl.textContent = shownName;
    nameEl.setAttribute("data-desc", shownDesc);
  }
  const av = document.getElementById("monster-avatar");
  if (av) av.innerHTML = pxSvg(def.icon);
  // 怪物特性說明卡（放在怪物陣型正下方，不必去日誌裡翻）
  const traitEl = document.getElementById("monster-trait");
  if (traitEl) {
    traitEl.textContent = shownDesc;
    traitEl.setAttribute("data-desc", `${shownName}：${shownDesc}`);
  }
}

// 使用道具（每回合限用次數，用完從道具欄與牌組永久移除）
function useItem(i) {
  if (battle.animating || battle.gameOver) return;
  const item = battle.items[i];
  if (!item) return;
  if (battle.itemUsesLeft <= 0) {
    log("本回合的道具使用次數已用完（每回合限 1 次）。");
    return;
  }
  battle.itemUsesLeft--;
  const lvl = item.level || 0;
  // 疾風餘勢：旗標要在效果結算前先取用，否則疾風自己剛設下的旗標會被自己吃掉
  const hastePerk = battle.hasteFreePending;
  battle.hasteFreePending = false;
  tutorialEvent("item", item);

  if (item.func === "heal") {
    let amt = 15 + 8 * lvl;
    // 急救＋不屈聯動：行動值 ≤30%（與不屈共鳴同門檻）時回復量翻倍並獲得護盾
    const desper = run.maxAct > 0 && run.act / run.maxAct <= 0.30;
    if (desper) amt *= 2;
    run.act = Math.min(run.maxAct, run.act + amt);
    if (desper) {
      battle.shield += 10;
      addShieldAura();
    }
    updateBattleBars(); updateHud();
    flashHpGreen();
    floatNumber("player-avatar", "+" + amt, "heal");
    log(`💊 治療道具：回復 ${amt} 行動值${desper ? `（殘血急救 ×2，並獲得 10 護盾）` : ""}`);
  } else if (item.func === "pierce") {
    // 乘算破甲：最終總傷害倍率，且本回合無視怪物減傷（石像鬼）
    battle.roundPierceMult = Math.round((1.5 + 0.2 * lvl) * 10) / 10;
    log(`🎯 狙擊道具：本回合總傷害 ×${battle.roundPierceMult}，並無視怪物減傷！`);
  } else if (item.func === "block") {
    battle.roundBlock = true;
    addShieldAura();
    log("🛡️ 格擋道具：本回合怪物攻擊將被抵擋！");
  } else if (item.func === "haste") {
    battle.itemUsesLeft++;          // 本回合道具上限 +1
    battle.hasteFreePending = true; // 下一個道具 50% 不消耗
    drawCards(2);
    log("🌬️ 疾風道具：本回合道具上限 +1、抽 2 張牌；下一個使用的道具 50% 機率不消耗！");
  } else if (item.func === "lifesteal") {
    battle.roundLifesteal = true;
    flashHpGreen();
    log("🩸 吸血道具：本回合傷害的 50% 將轉為回復");
  } else if (item.func === "expose") {
    battle.roundExpose = true;
    addExposeMark();
    log("🔻 破防道具：怪物本回合攻擊 -50%，且受到傷害 +30%");
  } else if (item.func === "reroll") {
    // 命運重擲：手牌與棋盤上的數字卡全部重擲，並抽牌
    const roll = (c) => {
      if (c && c.type === "number" && !["mirror", "omni_mirror", "dimension_mirror"].includes(c.dice)) {
        c.value = rollCardValue(c);
      }
    };
    battle.hand.forEach(roll);
    battle.board.forEach(row => row.forEach(roll));
    const extra = Math.min(3, 1 + lvl);
    drawCards(extra);
    log(`🎲 命運重擲：全部數字卡重新擲骰，並抽 ${extra} 張牌`);
  } else if (item.func === "warp") {
    battle.warpActive = true;
    battle.warpAdd = 2 * lvl;
    log(`🌀 空間摺疊：本回合所有機制卡判定擴為全棋盤${lvl ? `（全場數字 +${2 * lvl}）` : ""}`);
  } else if (item.func === "alchemy") {
    // 點金術：永久移除手牌中最低點數的數字卡，換成金幣
    let idx = -1, low = Infinity;
    battle.hand.forEach((c, k) => {
      if (c.type === "number" && c.value < low) { low = c.value; idx = k; }
    });
    if (idx < 0) {
      battle.itemUsesLeft++;   // 沒有目標，退還本回合次數
      log("🪙 點金術：手牌沒有數字卡可以轉化");
      renderBattle();
      return;
    }
    const victim = battle.hand.splice(idx, 1)[0];
    run.deck = run.deck.filter(c => c.uid !== victim.uid);
    const gains = Math.round(victim.value * (4 + lvl));
    run.gold += gains;
    log(`🪙 點金術：移除 ${victim.value} 點數字卡，獲得 ${gains} 金幣`);
    updateHud();
    renderBattle();
    // 全屏彈窗展示失去的卡（戰鬥繼續，不阻塞）
    showCardPopup(victim, `失去卡牌 → ${gains} 金幣`, null, "確定");
  } else if (item.func === "absolute_counter") {
    battle.roundBlock = true;
    battle.roundReflect = true;
    addShieldAura();
    log("🛡️ 絕對反擊：本回合怪物攻擊將被完全抵擋並反彈給怪物！");
  } else if (item.func === "life_drain") {
    run.act = Math.min(run.maxAct, run.act + 15);
    updateBattleBars(); updateHud();
    flashHpGreen();
    floatNumber("player-avatar", "+15", "heal");
    battle.roundLifesteal = true;
    battle.roundShieldOverflow = true;
    log("🩸 生命汲取：回復 15 行動值，本回合傷害的 50% 轉為回復（溢出轉護盾）");
  } else if (item.func === "orbital_beacon") {
    battle.warpActive = true;
    battle.board.forEach(row => row.forEach(c => {
      if (c && c.type === "number") c.value = Math.round((c.value || 0) + 8);
    }));
    log("📡 軌道打擊信標：全場數字卡 +8，本回合機制卡判定全棋盤");
  } else if (item.func === "time_rewind") {
    // 重抽全部手牌並抽滿，本回合道具次數無上限
    battle.hand.forEach(c => battle.discardPile.push(c));
    battle.hand = [];
    drawCards(currentHandSize());
    battle.itemUsesLeft = 9;
    log("⏳ 時間回溯：重抽全部手牌並抽滿，本回合道具使用次數無上限");
  } else if (item.func === "alchemy_compass") {
    let sum = 0;
    battle.hand.forEach(c => {
      if (c.type === "number" && c.max != null) { c.value = c.max; sum += c.max; }
    });
    run.gold += sum * 2;
    updateHud();
    log(`🧭 煉金羅盤：手牌數字卡全部重擲為最大值，獲得 ${sum * 2} 金幣`);
  } else if (item.func === "midas_touch") {
    let removed = null;
    let idx = -1, low = Infinity;
    battle.hand.forEach((c, k) => {
      if (c.type === "number" && c.value < low) { low = c.value; idx = k; }
    });
    if (idx >= 0) {
      removed = battle.hand.splice(idx, 1)[0];
    } else {
      let di = -1, dl = Infinity;
      run.deck.forEach((c, k) => {
        if (c.type === "number" && (c.min || 0) < dl) { dl = c.min || 0; di = k; }
      });
      if (di >= 0) removed = run.deck.splice(di, 1)[0];
    }
    if (removed) run.deck = run.deck.filter(c => c.uid !== removed.uid);
    run.gold += 40;
    run.act = Math.min(run.maxAct, run.act + 10);
    updateHud(); updateBattleBars();
    log(`🪙 點石成金：移除「${removed ? cardName(removed) : "無卡可刪"}」，獲得 40 金幣並回復 10 行動值`);
  }

  // 疾風餘勢：機率不消耗 → 卡片留在道具欄、牌組也保留，本回合次數一併退還
  if (hastePerk && Math.random() < HASTE_FREE_CHANCE) {
    battle.itemUsesLeft++;
    log("🌬️ 疾風餘勢：這個道具沒有消耗，留在道具欄！");
  } else {
    battle.items.splice(i, 1);
    // 用完消失：從牌組永久移除
    const idx = run.deck.findIndex(c => c.uid === item.uid);
    if (idx >= 0) run.deck.splice(idx, 1);
  }
  updateHud();
  renderBattle();
}

// 繪製道具欄
function renderItems() {
  const el = document.getElementById("items");
  el.innerHTML = "";
  if (!battle.items.length) {
    // 沒有白色道具卡：留一行淡色提示，不要把整個框空著
    const empty = document.createElement("span");
    empty.className = "items-empty";
    empty.textContent = "（目前無可用道具）";
    el.appendChild(empty);
    return;
  }
  battle.items.forEach((item, i) => {
    const f = FUNC_CARDS[item.func];
    const div = document.createElement("div");
    const dis = battle.itemUsesLeft <= 0 ? " used-out" : "";
    div.innerHTML = `<div class="card func item${dis}" data-desc="${cardDesc(item)} ／ 點擊使用">` +
      `${pxSvg(f.icon)}<div class="card-name">${f.name}</div></div>`;
    const el2 = div.firstChild;
    el2.addEventListener("pointerdown", (e) => { e.preventDefault(); useItem(i); });
    el.appendChild(div);
  });
}

// v1.4.3：單一棋盤格的 DOM 建構（renderBattle 全量重繪與戰地熔合局部重繪共用同一份邏輯）
function buildBoardCell(r, c, effByCell, displayMode) {
  const cell = document.createElement("div");
  const card = battle.board[r][c];
  const shape = card ? cardShape(card) : null;
  const isMulti = !!shape && (shape.w > 1 || shape.h > 1);
  const isAnchor = !card ? false : !isMulti || (card.anchor && card.anchor.r === r && card.anchor.c === c);
  // 特殊骰種類提示：棋盤格內框色＋小圖示（v1.3.1）
  const cellHint = (card && card.type === "number") ? diceHintParts(card) : { famClass: "", iconHtml: "" };
  cell.className = "cell" + (card ? " filled" : "") + (isMulti ? " multi" : "") +
    (card && card.type === "mech" ? " mech" : "") +
    (card && card.type === "mech" && typeof GREEN_MECHS !== "undefined" && GREEN_MECHS.includes(card.mech) ? " green" : "") +
    cellHint.famClass;
  // 選了手牌時，空格子輕微發光提示（柔和，不刺眼）
  if (!card && battle.selectedHandIndex >= 0) cell.classList.add("targetable");
  // 冰霜法師：凍結格不能放卡
  if (!card && battle.frozenCells && battle.frozenCells.has(r + "," + c)) {
    cell.classList.add("frozen");
    cell.textContent = "❄";
    cell.setAttribute("data-desc", "被冰霜法師凍結：本回合不能放卡");
  }
  if (card) {
    let liveDesc = "";
    if (isAnchor) {
      if (card.type === "number") {
        const p = effByCell[r + "," + c];
        const raw = Math.round(p ? p.raw : card.value);
        const shown = Math.round(p ? p.value : card.value);
        if (p && shown !== raw) {
          cell.classList.add("buffed");
          if (displayMode === "arrow") {
            // 5 → 10 一行顯示
            cell.innerHTML = cellHint.iconHtml + `<span class="val-arrow">${raw}→${shown}</span>`;
          } else if (displayMode === "plain") {
            // 只顯示結算後數值，不加原值（純骰走 textContent 原路）
            if (cellHint.iconHtml) cell.innerHTML = cellHint.iconHtml + shown;
            else cell.textContent = shown;
          } else {
            // 大字顯示結算後數值，小字劃掉原始值
            cell.innerHTML = cellHint.iconHtml + `<span class="val-eff">${shown}</span><span class="val-raw">${raw}</span>`;
          }
          liveDesc = ` ／ 本回合實際 ${shown}`;
        } else {
          if (cellHint.iconHtml) cell.innerHTML = cellHint.iconHtml + shown;
          else cell.textContent = shown;
        }
      } else if (card.type === "curse") { cell.classList.add("curse-cell"); cell.textContent = "☠"; }
      else cell.innerHTML = (card.type === "mech"
        ? pxSvg(MECHANISMS[card.mech].icon) + mechBadgeHtml(card)
        : pxSvg(FUNC_CARDS[card.func].icon));
    } else {
      cell.classList.add("multi-body");
    }
    cell.setAttribute("data-desc", cardDesc(card) + liveDesc);
  }
  setupPointerDrag(cell, card ? { from: "board", r, c } : null, card,
    () => { if (battle.board[r][c]) removeFromCell(r, c); else placeOnCell(r, c); });
  return cell;
}

// v1.4.3：只重建傳入座標集合的棋盤格（戰地熔合用，避免結算動畫途中整盤 innerHTML 重建造成閃爍）
// cells：[{r,c}] 或 Set<"r,c">
function renderBoardCellsAt(cells) {
  const list = [];
  if (Array.isArray(cells)) list.push(...cells);
  else if (cells && cells.forEach) cells.forEach(v => list.push(v));
  if (!list.length) return;
  const boardEl = document.getElementById("board");
  if (!boardEl) return;
  const displayMode = (typeof OPTIONS !== "undefined" ? OPTIONS.display : "buffed");
  const preview = displayMode === "off" ? null : previewDamage();
  const effByCell = {};
  if (preview) preview.numbers.forEach(n => { effByCell[n.r + "," + n.c] = n; });
  const seen = new Set();
  for (const item of list) {
    const key = (typeof item === "string") ? item : item.r + "," + item.c;
    if (seen.has(key)) continue;
    seen.add(key);
    const parts = key.split(",");
    const r = Number(parts[0]), c = Number(parts[1]);
    if (!(r >= 0 && r < CONFIG.gridSize && c >= 0 && c < CONFIG.gridSize)) continue;
    const idx = r * CONFIG.gridSize + c;
    if (idx >= boardEl.children.length) continue;
    const fresh = buildBoardCell(r, c, effByCell, displayMode);
    const old = boardEl.children[idx];
    // 原格若帶著尚未播完的動畫 class，搬到新格讓特效不中斷（發光／彈跳）
    if (old && old.classList && typeof old.classList.contains === "function") {
      ["glow", "pop", "bounce", "merge-pulse"].forEach(cls => {
        if (old.classList.contains(cls)) fresh.classList.add(cls);
      });
    }
    if (Array.isArray(boardEl.children)) {
      // 測試環境的假 DOM（children 為陣列）：直接原地替換
      boardEl.children[idx] = fresh;
    } else {
      // 真實瀏覽器：移除舊格後插回原位（append 會排到最後，會破壞棋盤順序）
      boardEl.removeChild(old);
      if (boardEl.children.length === idx) boardEl.appendChild(fresh);
      else boardEl.insertBefore(fresh, boardEl.children[idx]);
    }
  }
}

function renderBattle() {
  renderMonsterInfo();
  // 即時傷害預覽：放下紅色機制卡／使用白色道具後，棋盤上的數字立刻變
  // 呈現方式由「選項 → 傷害呈現」決定（buffed / arrow / plain / off）
  const displayMode = (typeof OPTIONS !== "undefined" ? OPTIONS.display : "buffed");
  const preview = displayMode === "off" ? null : previewDamage();
  const effByCell = {};
  if (preview) preview.numbers.forEach(n => { effByCell[n.r + "," + n.c] = n; });
  // 棋盤
  const boardEl = document.getElementById("board");
  boardEl.innerHTML = "";
  for (let r = 0; r < CONFIG.gridSize; r++) {
    for (let c = 0; c < CONFIG.gridSize; c++) {
      boardEl.appendChild(buildBoardCell(r, c, effByCell, displayMode));
    }
  }

  // 手牌：分兩行渲染——上行＝藍色數字卡、下行＝紅色機制卡＋詛咒卡
  //（selectedHandIndex 仍是 battle.hand 的原始索引，與行無關）
  const blueRow = document.getElementById("hand-blue");
  const redRow = document.getElementById("hand-red");
  if (blueRow) blueRow.innerHTML = "";
  if (redRow) redRow.innerHTML = "";
  battle.hand.forEach((card, i) => {
    const div = document.createElement("div");
    const lv = card.level ? `<span class="lvl">★${card.level}</span>` : "";
    if (card.type === "number") {
      const hint = diceHintParts(card);
      div.innerHTML = `<div class="card number ${i === battle.selectedHandIndex ? "selected" : ""} ${card.primed ? "primed" : ""}${hint.famClass}" data-desc="${cardDesc(card)}${card.primed ? " ／ 💥 過載：打出或自動引爆時 ×3" : ""}">${numberFace(card)}${lv}${hint.iconHtml}${chargeTagHtml(card)}${card.primed ? `<span class="primed-tag">💥</span>` : ""}</div>`;
    } else if (card.type === "curse") {
      div.innerHTML = `<div class="card curse ${i === battle.selectedHandIndex ? "selected" : ""}" data-desc="${cardDesc(card)}">☠${lv}</div>`;
    } else if (card.type === "mech") {
      const m = MECHANISMS[card.mech];
      div.innerHTML = `<div class="card mech ${card.mech && GREEN_MECHS && GREEN_MECHS.includes(card.mech) ? "green" : ""} ${i === battle.selectedHandIndex ? "selected" : ""}" data-desc="${cardDesc(card)}">${pxSvg(m.icon)}${lv}${mechBadgeHtml(card)}<div class="card-name">${m.name}</div></div>`;
    } else {
      const f = FUNC_CARDS[card.func];
      div.innerHTML = `<div class="card func ${i === battle.selectedHandIndex ? "selected" : ""}" data-desc="${cardDesc(card)}">${pxSvg(f.icon)}${lv}<div class="card-name">${f.name}</div></div>`;
    }
    const el = div.firstChild;
    // 發牌動畫：每張卡依序滑入
    if (battle.pendingDeal) {
      el.classList.add("deal");
      el.style.animationDelay = (i * 60) + "ms";
    }
    setupPointerDrag(el, { from: "hand", index: i }, card, () => selectHandCard(i));
    const row = card.type === "number" ? blueRow : redRow;
    if (row) row.appendChild(div);
  });
  battle.pendingDeal = false;

  // v1.3.5 手牌自動縮放：牌多時縮小卡寬塞進框內，不溢出、不出現原生捲軸
  fitHandRow(blueRow);
  fitHandRow(redRow);

  renderItems();
  renderMonsterBoard();
  renderMonsterStrip();   // 出牌鏡頭怪物縮圖條（迷你陣型＋特性）
  renderBattleSide();     // 戰情側欄（怪物特性卡＋聖物欄）
  updateBattleBars();
}

/* ============================================================
 * 【出牌鏡頭怪物縮圖條】（v1.3.5）佈陣時直接看怪物 3×3 陣型與特性，
 *   不必來回切觀戰鏡頭（次元魔鏡複製最高點數、時鐘守衛限放 3 張等）
 * ============================================================ */
function renderMonsterStrip() {
  const wrap = document.getElementById("monster-strip");
  if (!wrap) return;
  const def = MONSTER_TYPES[battle.monsterType];
  if (!def) { wrap.innerHTML = ""; return; }
  const extraKey = battle.monsterExtraTrait || null;
  const extraDef = extraKey
    ? Object.keys(MONSTER_TYPES).find(k => MONSTER_TYPES[k].trait === extraKey && k !== battle.monsterType)
    : null;
  let mini = "";
  for (let r = 0; r < CONFIG.monsterGridSize; r++) {
    for (let c = 0; c < CONFIG.monsterGridSize; c++) {
      const card = battle.monsterBoard[r] && battle.monsterBoard[r][c];
      mini += `<span class="mmini${card ? " filled" : ""}">${
        card ? (card.type === "number" ? card.value : "⚙") : ""}</span>`;
    }
  }
  // v1.3.6：縮圖條只留「頭像＋3×3 陣型＋名稱」，特性文字統一由 #monster-trait 顯示，
  // 避免同一段特性說明在畫面上出現兩次（原本中央橫幅／紫框底部／側欄各一份）
  wrap.innerHTML =
    `<span class="ms-ava">${pxSvg(def.icon)}</span>` +
    `<div class="ms-board">${mini}</div>` +
    `<p class="ms-name">${extraDef ? def.name + " × " + MONSTER_TYPES[extraDef].name : def.name}</p>`;
}

/* ============================================================
 * 【戰情側欄】（v1.3.6）右側單一垂直面板：戰報鈕 → 怪物特性卡 → 聖物欄
 *   怪物特性文字由 renderMonsterInfo() 寫進 #monster-trait（全畫面唯一一處），
 *   3×3 陣型縮圖由 renderMonsterStrip() 寫進卡片內的 #monster-strip；
 *   這裡只負責聖物欄，避免同一段特性說明被兩個函式重複渲染。
 * ============================================================ */
function renderBattleSide() {
  const relicEl = document.getElementById("side-relic-body");
  if (!relicEl) return;
  const T = (s) => (typeof I18N !== "undefined" && I18N ? I18N.t(s) : s);
  const rows = [];
  // 局內聖物（Run Relics）：精英／BOSS 掉落；滑鼠停留顯示 Tooltip（title）
  for (const id of (run.relics || [])) {
    const r = (typeof RELICS !== "undefined") ? RELICS[id] : null;
    if (r) {
      rows.push(`<p class="relic-row" title="${T(r.name)}：${T(r.desc)}">${r.icon} ${T(r.name)}</p>`);
    }
  }
  // 商店永久被動（沿用舊聖物欄的顯示，加上 Tooltip）
  const passiveRows = [];
  for (const g of (typeof PASSIVE_GOODS !== "undefined" ? PASSIVE_GOODS : [])) {
    const n = (run.passives && run.passives[g.key]) || 0;
    if (n > 0) passiveRows.push(`<p class="relic-row" title="${T(g.desc)}">${g.icon} ${T(g.name)} ×${n}</p>`);
  }
  const all = rows.concat(passiveRows);
  relicEl.innerHTML = all.length
    ? all.join("")
    : `<p class="relic-row relic-none">尚無聖物（精英／BOSS 掉落；商店可購永久強化）</p>`;
}

// 手牌行寬度自適應：n 張牌等寬塞進可用寬度（44px 下限；塞不下才縮）
function fitHandRow(row) {
  if (!row || !row.style || !row.style.setProperty) return;
  const count = row.children ? row.children.length : 0;
  if (!count) return;
  const MAXW = 716;   // 手牌框內寬上限（1000px 版面 − 側欄與 padding 後的安全值）
  const w = Math.max(44, Math.min(60, Math.floor((MAXW - 4 * (count - 1)) / count)));
  row.style.setProperty("--cw", w + "px");
  if (row.classList) row.classList.toggle("crowded", w < 60);
}

/* ============================================================
 * 【即時傷害預覽】呼叫 calculateDamage 取得結算後數值（純計算，不改狀態）
 *   放置機制卡／使用道具後立刻反映在棋盤數字上
 * ============================================================ */
function previewDamage() {
  const res = calculateDamage(battle.board, {
    warp: battle.warpActive,
    warpAdd: battle.warpAdd || 0,
  });
  // 石像鬼：每張卡 -3（至少 1），預覽也要算進去才會跟實際結算一致
  // 狙擊：本回合無視怪物減傷 → 減傷不計入
  const pierce = battle.roundPierceMult > 1;
  const reduction = (hasMonsterTrait("gargoyle") && !pierce) ? 3 : 0;
  const numbers = res.numbers.map(n => ({
    r: n.r,
    c: n.c,
    raw: n.raw,
    value: Math.max(1, Math.round(n.value) - reduction),
  }));
  const base = numbers.reduce((s, n) => s + n.value, 0) + (res.bonus || 0);
  // 與 confirmAttack 同一條算式：狙擊乘算 → 破防易傷，兩者都以「額外一擊」送出
  const pierceBonus = pierce && base > 0
    ? Math.max(1, Math.round(base * (battle.roundPierceMult - 1))) : 0;
  const afterPierce = base + pierceBonus;
  const vulnerable = (battle.roundExpose && afterPierce > 0)
    ? Math.max(1, Math.round(afterPierce * 0.3)) : 0;
  const itemBonus = pierceBonus + vulnerable;
  return {
    numbers,
    base,
    itemBonus,
    total: base + itemBonus,
    shield: res.shield,
  };
}

/* ============================================================
 * 【雙鏡頭】圖一 觀戰／結算（stage）、圖二 出牌（play）
 *   切換時 CSS 會把棋盤「撿起來」：躺著 → 立正
 * ============================================================ */
function setBattleView(view, opts) {
  const next = view === "play" ? "play" : "stage";
  const changed = battle.view !== next;
  battle.view = next;
  const host = document.getElementById("battle-view");
  if (host && host.classList) {
    host.classList.toggle("view-stage", next === "stage");
    host.classList.toggle("view-play", next === "play");
  }
  // 先還原道具抽屜，再讓教學提示（refreshGuide）視需要重新打開，
  // 否則教學到道具步驟時抽屜會被這裡關掉
  closeItemDrawer();
  if (changed) {
    if (!(opts && opts.silent) && typeof sfx !== "undefined") {
      sfx.play(next === "play" ? "pickup" : "putdown");
    }
    if (typeof tutorial !== "undefined" && tutorial.active) refreshGuide();
  }
  // v1.4.3：切回佈陣鏡頭且不在結算演出中 → 清掉殘留特效（光球／跳字／高亮）。
  //   結算中偷看（board-catcher）不算：不能誤殺正在飛行/落地的結算特效
  if (next === "play" && !battle.animating) clearBattleFx();
  renderDamagePanel();
}

/* ===== 傷害面板：結算時逐擊累加 ===== */
function renderDamagePanel() {
  const total = document.getElementById("damage-total");
  const note = document.getElementById("damage-note");
  if (total) total.textContent = String(battle.damageShown || 0);
  if (note) {
    note.textContent = battle.damageNote || (battle.damageShown ? "本回合累計" : "等待攻擊");
  }
}

function addDamageShown(amount, noteText) {
  battle.damageShown = Math.round((battle.damageShown || 0) + (amount || 0));
  if (noteText) battle.damageNote = noteText;
  renderDamagePanel();
  const total = document.getElementById("damage-total");
  if (total && total.classList) {
    total.classList.remove("bump");
    void total.offsetWidth;
    total.classList.add("bump");
  }
}

function resetDamageShown(noteText) {
  battle.damageShown = 0;
  battle.damageNote = noteText || "等待攻擊";
  renderDamagePanel();
}

/* ===== 道具抽屜（出牌鏡頭右下角） ===== */
function toggleItemDrawer(force) {
  const el = document.getElementById("items");
  if (!el || !el.classList) return;
  const open = force === undefined ? el.classList.contains("hidden") : !!force;
  el.classList.toggle("hidden", !open);
  const btn = document.getElementById("item-drawer-btn");
  if (btn && btn.classList) btn.classList.toggle("open", open);
}

function closeItemDrawer() {
  toggleItemDrawer(false);
}

/* ============================================================
 * 【動畫輔助】
 * ============================================================ */
// 放置後讓格子「拍」一下
function popCell(r, c) {
  const boardEl = document.getElementById("board");
  const cell = boardEl && boardEl.children ? boardEl.children[r * CONFIG.gridSize + c] : null;
  if (cell && cell.classList) cell.classList.add("pop");
}

// 格擋護盾光環（掛在玩家頭像上）
function addShieldAura() {
  const av = document.getElementById("player-avatar");
  if (!av || !av.appendChild) return;
  removeShieldAura();
  const s = document.createElement("span");
  s.className = "shield-aura";
  av.appendChild(s);
}

// 格擋護盾碎裂
function breakShieldAura() {
  const av = document.getElementById("player-avatar");
  if (!av || !av.children) return removeShieldAura();
  const aura = [...av.children].find(c => c && c.className === "shield-aura");
  if (!aura) return;
  if (aura.classList) aura.classList.add("shield-break");
  setTimeout(() => { if (aura.remove) aura.remove(); }, 460);
}

// 破防標記（怪物頭像的紅色碎盾 + 血條虛線）
function addExposeMark() {
  const av = document.getElementById("monster-avatar");
  if (av && av.appendChild) {
    removeExposeMark();
    const mark = document.createElement("span");
    mark.className = "expose-mark";
    mark.textContent = "🔻";
    av.appendChild(mark);
  }
  const wrap = document.getElementById("monster-hp-wrap");
  if (wrap && wrap.classList) wrap.classList.add("exposed");
}

function removeExposeMark() {
  const av = document.getElementById("monster-avatar");
  if (av && av.children) {
    [...av.children].forEach(c => {
      if (c && c.className === "expose-mark" && c.remove) c.remove();
    });
  }
  const wrap = document.getElementById("monster-hp-wrap");
  if (wrap && wrap.classList) wrap.classList.remove("exposed");
}

// 回合結束清掉所有狀態標記
function clearRoundMarks() {
  removeExposeMark();
}

/* ============================================================
 * 【怪物死亡演出】白閃 → 抖動 → 碎成像素 → 聚光燈熄滅
 *   playMonsterDeath 回傳 Promise，結算流程 await 它播完才進勝利畫面
 * ============================================================ */
function clearMonsterDeathMarks() {
  ["monster-avatar", "monster-board"].forEach(id => {
    const el = document.getElementById(id);
    if (el && el.classList) el.classList.remove("monster-death", "monster-board-dead");
  });
  const scene = document.getElementById("stage-scene");
  if (scene && scene.classList) scene.classList.remove("stage-dark");
}

async function playMonsterDeath() {
  const mAvatar = document.getElementById("monster-avatar");
  const mBoard = document.getElementById("monster-board");
  const scene = document.getElementById("stage-scene");
  const def = (typeof MONSTER_TYPES !== "undefined") ? MONSTER_TYPES[battle.monsterType] : null;

  clearMonsterDeathMarks();
  if (mAvatar && mAvatar.classList) {
    void mAvatar.offsetWidth;           // 強制 reflow，動畫才會重播
    mAvatar.classList.add("monster-death");
  }
  if (mBoard && mBoard.classList) mBoard.classList.add("monster-board-dead");
  if (scene && scene.classList) scene.classList.add("stage-dark");
  if (typeof monsterDeathPixels === "function") monsterDeathPixels(mAvatar, 18);
  if (typeof sfx !== "undefined") sfx.play("slay");

  battle.damageNote = "擊破！";
  renderDamagePanel();
  log(`💀 ${def ? def.name : "怪物"} 被擊破，倒下！`);

  await sleep(CONFIG.animDeathMs != null ? CONFIG.animDeathMs : 720);
}

function removeShieldAura() {
  const av = document.getElementById("player-avatar");
  if (!av || !av.children) return;
  [...av.children].forEach(child => {
    if (child.className === "shield-aura" && child.remove) child.remove();
  });
}

// 玩家血條綠色閃光（治療 / 吸血）
function flashHpGreen() {
  const bar = document.getElementById("player-hp");
  if (!bar || !bar.classList) return;
  bar.classList.remove("hp-flash-green");
  void bar.offsetWidth;
  bar.classList.add("hp-flash-green");
}