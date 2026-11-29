"use strict";

/* ============================================================
 * 【戰鬥：繪製】
 * ============================================================ */
function cardHtml(card) {
  const lv = card.level ? `<span class="lvl">★${card.level}</span>` : "";
  if (card.type === "number") {
    return `<div class="card number big">${numberFace(card)}${lv}</div>`;
  }
  if (card.type === "curse") {
    return `<div class="card curse big">☠${lv}</div>`;
  }
  if (card.type === "mech") {
    const m = MECHANISMS[card.mech];
    const green = typeof GREEN_MECHS !== "undefined" && GREEN_MECHS.includes(card.mech) ? " green" : "";
    return `<div class="card mech big${green}">${pxSvg(m.icon)}${lv}<div class="card-name">${m.name}</div></div>`;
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
  tutorialEvent("item", item);

  if (item.func === "heal") {
    const amt = 10 + 6 * lvl;
    run.act = Math.min(run.maxAct, run.act + amt);
    updateBattleBars(); updateHud();
    flashHpGreen();
    floatNumber("player-avatar", "+" + amt, "heal");
    log(`💊 治療道具：回復 ${amt} 行動值`);
  } else if (item.func === "pierce") {
    const add = 5 + 3 * lvl;
    battle.roundBonus += add;
    log(`🎯 狙擊道具：本回合傷害 +${add}`);
  } else if (item.func === "block") {
    battle.roundBlock = true;
    addShieldAura();
    log("🛡️ 格擋道具：本回合怪物攻擊將被抵擋！");
  } else if (item.func === "haste") {
    battle.itemUsesLeft++;   // 本回合可再使用 1 個道具
    log("🌬️ 疾風道具：本回合可再使用 1 個道具！");
  } else if (item.func === "lifesteal") {
    battle.roundLifesteal = true;
    flashHpGreen();
    log("🩸 吸血道具：本回合傷害的 50% 將轉為回復");
  } else if (item.func === "expose") {
    battle.roundExpose = true;
    addExposeMark();
    log("🔻 破防道具：怪物本回合攻擊 -50%");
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

  battle.items.splice(i, 1);
  // 用完消失：從牌組永久移除
  const idx = run.deck.findIndex(c => c.uid === item.uid);
  if (idx >= 0) run.deck.splice(idx, 1);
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
      const cell = document.createElement("div");
      const card = battle.board[r][c];
      const shape = card ? cardShape(card) : null;
      const isMulti = !!shape && (shape.w > 1 || shape.h > 1);
      const isAnchor = !card ? false : !isMulti || (card.anchor && card.anchor.r === r && card.anchor.c === c);
      cell.className = "cell" + (card ? " filled" : "") + (isMulti ? " multi" : "") +
        (card && card.type === "mech" ? " mech" : "") +
        (card && card.type === "mech" && typeof GREEN_MECHS !== "undefined" && GREEN_MECHS.includes(card.mech) ? " green" : "");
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
                cell.innerHTML = `<span class="val-arrow">${raw}→${shown}</span>`;
              } else if (displayMode === "plain") {
                // 只顯示結算後數值，不加原值
                cell.textContent = shown;
              } else {
                // 大字顯示結算後數值，小字劃掉原始值
                cell.innerHTML = `<span class="val-eff">${shown}</span><span class="val-raw">${raw}</span>`;
              }
              liveDesc = ` ／ 本回合實際 ${shown}`;
            } else {
              cell.textContent = shown;
            }
          } else if (card.type === "curse") { cell.classList.add("curse-cell"); cell.textContent = "☠"; }
          else cell.innerHTML = pxSvg(card.type === "mech" ? MECHANISMS[card.mech].icon : FUNC_CARDS[card.func].icon);
        } else {
          cell.classList.add("multi-body");
        }
        cell.setAttribute("data-desc", cardDesc(card) + liveDesc);
      }
      setupPointerDrag(cell, card ? { from: "board", r, c } : null, card,
        () => { if (battle.board[r][c]) removeFromCell(r, c); else placeOnCell(r, c); });
      boardEl.appendChild(cell);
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
      div.innerHTML = `<div class="card number ${i === battle.selectedHandIndex ? "selected" : ""}" data-desc="${cardDesc(card)}">${numberFace(card)}${lv}</div>`;
    } else if (card.type === "curse") {
      div.innerHTML = `<div class="card curse ${i === battle.selectedHandIndex ? "selected" : ""}" data-desc="${cardDesc(card)}">☠${lv}</div>`;
    } else if (card.type === "mech") {
      const m = MECHANISMS[card.mech];
      div.innerHTML = `<div class="card mech ${card.mech && GREEN_MECHS && GREEN_MECHS.includes(card.mech) ? "green" : ""} ${i === battle.selectedHandIndex ? "selected" : ""}" data-desc="${cardDesc(card)}">${pxSvg(m.icon)}${lv}<div class="card-name">${m.name}</div></div>`;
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

  renderItems();
  renderMonsterBoard();
  updateBattleBars();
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
  const reduction = hasMonsterTrait("gargoyle") ? 3 : 0;
  const numbers = res.numbers.map(n => ({
    r: n.r,
    c: n.c,
    raw: n.raw,
    value: Math.max(1, Math.round(n.value) - reduction),
  }));
  const base = numbers.reduce((s, n) => s + n.value, 0) + (res.bonus || 0);
  const itemBonus = battle.roundBonus || 0;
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