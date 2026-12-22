import {
  CONTROLLERS,
  DEFAULT_CONFIG,
  DEFAULT_SEAT_PRESETS,
  MAX_SEATS,
  PHASES,
  STARTER_RANKS,
  SUITS,
  SUIT_META,
  formatCardLabel,
  getSuitColor,
} from "./constants.js";
import { createDeck, drawCards, shuffle } from "./deck.js";
import { appendLedger, decomposeChips, settleRound } from "./chips.js";
import {
  advanceTurnIndex,
  canComboDownToOne,
  computeActiveSeats,
  getCatchTargetSeatIds,
  getCurrentSeatId,
  getOneCardActionMode,
  getPlayableCardIds,
  getTopCard,
  isShieldCardFor,
  resolveEffectiveController,
  validateComboPlay,
} from "./rules.js";

function cloneState(state) {
  return {
    ...state,
    config: { ...state.config },
    seats: state.seats.map((seat) => ({
      ...seat,
      hand: seat.hand.map((c) => ({ ...c })),
      stats: { ...seat.stats },
    })),
    activeSeats: state.activeSeats.slice(),
    drawPile: state.drawPile.map((c) => ({ ...c })),
    discardPile: state.discardPile.map((c) => ({ ...c })),
    ledger: state.ledger.map((l) => ({ ...l, meta: { ...l.meta } })),
    eventLog: state.eventLog.slice(),
    lastEvent: state.lastEvent ? { ...state.lastEvent } : null,
    lastRoundSummary: state.lastRoundSummary ? { ...state.lastRoundSummary } : null,
  };
}

function recordEvent(state, events, type, message, extra = {}) {
  const evt = {
    id: state.eventLog.length + 1,
    round: state.roundNumber,
    type,
    message,
    ...extra,
  };
  state.eventLog.push(evt);
  if (state.eventLog.length > 80) {
    state.eventLog.shift();
  }
  state.lastEvent = evt;
  events.push(evt);
  return evt;
}

function syncActiveSeats(state) {
  for (const seat of state.seats) {
    seat.effectiveController = resolveEffectiveController(
      seat.controller,
      state.config.fillEmptyWithAI
    );
  }
  state.activeSeats = computeActiveSeats(state.seats);
}

function fail(state, error) {
  return { ok: false, state, events: [], error };
}

function resolveSeatIdFromAction(state, seatId) {
  if (typeof seatId !== "number" || seatId < 0 || seatId >= MAX_SEATS) {
    return null;
  }
  const seat = state.seats[seatId];
  if (!seat || seat.effectiveController === "empty") {
    return null;
  }
  return seat;
}

function applyPenaltyDraw(state, seat, events, reason, rng, now) {
  const { cards, refilledCount } = drawCards(state, 1, rng);
  if (refilledCount > 0) {
    recordEvent(state, events, "deck_refill", `버림 더미 ${refilledCount}장을 셔플해 덱에 보충했습니다.`, {
      refilledCount,
    });
  }
  seat.hand.push(...cards);
  seat.oneCardVulnerable = false;
  seat.oneCardCalled = false;

  recordEvent(
    state,
    events,
    "one_card_penalty",
    `${seat.name}: 원카드 미선언 페널티! +${cards.length}장 (${reason})`,
    { seatId: seat.id, drawnCount: cards.length, reason }
  );

  return { roundEnded: false, drawnCount: cards.length };
}

function resolveBustWinner(state, bustedSeatId) {
  const others = state.activeSeats.filter((id) => id !== bustedSeatId);
  if (others.length === 0) return null;
  others.sort((a, b) => {
    const diff = state.seats[a].hand.length - state.seats[b].hand.length;
    return diff !== 0 ? diff : a - b;
  });
  return others[0];
}

function resolveLingeringVulnerabilities(state, actorSeatId, events, rng, now) {
  // Other vulnerable seats receive automatic penalty before actor moves
  for (const id of state.activeSeats) {
    if (id === actorSeatId) continue;
    const seat = state.seats[id];
    if (seat.oneCardVulnerable) {
      const { roundEnded } = applyPenaltyDraw(state, seat, events, "미선언 자동 적발", rng, now);
      if (roundEnded) return { roundEnded: true, actorBlocked: true };
    }
  }
  return { roundEnded: false, actorBlocked: false };
}

export function createInitialState(customConfig = {}, customSeats = null, _deps = {}) {
  const config = { ...DEFAULT_CONFIG, ...customConfig };
  const seatPresets = Array.isArray(customSeats) && customSeats.length === MAX_SEATS
    ? customSeats
    : DEFAULT_SEAT_PRESETS;

  const seats = seatPresets.map((preset, idx) => {
    const controller = CONTROLLERS.includes(preset.controller) ? preset.controller : "empty";
    const effectiveController = resolveEffectiveController(controller, config.fillEmptyWithAI);
    return {
      id: idx,
      name: preset.name || `Seat ${idx + 1}`,
      controller,
      effectiveController,
      chips: config.startingChips,
      totalBuyIn: config.startingChips,
      hand: [],
      oneCardCalled: false,
      oneCardVulnerable: false,
      busted: false,
      stats: { wins: 0, roundsPlayed: 0 },
    };
  });

  const state = {
    phase: PHASES.LOBBY,
    roundNumber: 0,
    config,
    seats,
    activeSeats: computeActiveSeats(seats),
    turnIndex: 0,
    direction: 1,
    drawPile: [],
    discardPile: [],
    activeSuit: null,
    activeColor: null,
    attackStack: 0,
    pendingSuitSeatId: null,
    pot: 0,
    ledger: [],
    eventLog: [],
    lastEvent: null,
    lastRoundSummary: null,
  };

  return state;
}

function handleConfigureTable(state, action, events) {
  if (state.phase !== PHASES.LOBBY && state.phase !== PHASES.ROUND_OVER) {
    return fail(state, "진행 중인 라운드에서는 테이블 설정을 변경할 수 없습니다.");
  }

  const prevStartingChips = state.config.startingChips;
  if (action.config && typeof action.config === "object") {
    const nextCfg = action.config;
    if (typeof nextCfg.fillEmptyWithAI === "boolean") {
      state.config.fillEmptyWithAI = nextCfg.fillEmptyWithAI;
    }
    if (Number.isFinite(nextCfg.startingChips) && nextCfg.startingChips >= 50) {
      state.config.startingChips = Math.floor(nextCfg.startingChips);
    }
    if (Number.isFinite(nextCfg.roundStake) && nextCfg.roundStake >= 1) {
      state.config.roundStake = Math.floor(nextCfg.roundStake);
    } else if (Number.isFinite(nextCfg.ante) && nextCfg.ante >= 1) {
      state.config.roundStake = Math.floor(nextCfg.ante);
    }
    if (Number.isFinite(nextCfg.soloClearBonusMultiplier) && nextCfg.soloClearBonusMultiplier >= 0) {
      state.config.soloClearBonusMultiplier = Number(nextCfg.soloClearBonusMultiplier);
    }
  }

  if (typeof action.fillEmptyWithAI === "boolean") {
    state.config.fillEmptyWithAI = action.fillEmptyWithAI;
  }

  if (Array.isArray(action.seats)) {
    for (const update of action.seats) {
      if (!update || typeof update.id !== "number") continue;
      const seat = state.seats[update.id];
      if (!seat) continue;
      if (typeof update.name === "string" && update.name.trim()) {
        seat.name = update.name.trim().slice(0, 14);
      }
      if (CONTROLLERS.includes(update.controller)) {
        seat.controller = update.controller;
      }
    }
  }

  if (
    action.resetChips ||
    (state.phase === PHASES.LOBBY &&
      prevStartingChips !== state.config.startingChips &&
      state.roundNumber === 0)
  ) {
    state.phase = PHASES.LOBBY;
    state.roundNumber = 0;
    state.pot = 0;
    state.attackStack = 0;
    state.pendingSuitSeatId = null;
    state.drawPile = [];
    state.discardPile = [];
    state.ledger = [];
    state.lastRoundSummary = null;
    for (const seat of state.seats) {
      seat.chips = state.config.startingChips;
      seat.totalBuyIn = state.config.startingChips;
      seat.hand = [];
      seat.oneCardCalled = false;
      seat.oneCardVulnerable = false;
      seat.busted = false;
      seat.stats = { wins: 0, roundsPlayed: 0 };
    }
  }

  syncActiveSeats(state);
  recordEvent(state, events, "configure", `테이블 설정 업데이트 (활성 좌석 ${state.activeSeats.length}명)`);
  return { ok: true, state, events };
}

function handleStartRound(state, events, rng, now) {
  if (state.phase !== PHASES.LOBBY && state.phase !== PHASES.ROUND_OVER) {
    return fail(state, "현재 라운드가 진행 중입니다.");
  }
  if (state.lastRoundSummary?.isGameOver) {
    return fail(state, "게임이 종료되었습니다. 새 게임을 시작해주세요.");
  }

  syncActiveSeats(state);
  const stake = state.config.roundStake;
  for (const id of state.activeSeats) {
    state.seats[id].busted = state.seats[id].chips < stake;
  }
  state.activeSeats = state.activeSeats.filter((id) => state.seats[id].chips >= stake);
  if (state.activeSeats.length < 1) {
    return fail(state, "판돈을 낼 수 있는 활성 좌석이 없습니다. 새 게임을 시작하거나 판돈을 낮춰주세요.");
  }

  state.roundNumber += 1;
  state.direction = 1;
  state.attackStack = 0;
  state.pendingSuitSeatId = null;
  state.pot = 0;
  state.lastRoundSummary = null;

  for (const seat of state.seats) {
    seat.hand = [];
    seat.oneCardCalled = false;
    seat.oneCardVulnerable = false;
    seat.busted = seat.effectiveController !== "empty" && seat.chips < stake;
  }

  const deck = shuffle(createDeck(), rng);
  state.drawPile = deck;
  state.discardPile = [];

  // Deal initial hands to activeSeats
  for (let i = 0; i < state.config.initialHandSize; i += 1) {
    for (const id of state.activeSeats) {
      if (state.drawPile.length > 0) {
        state.seats[id].hand.push(state.drawPile.pop());
      }
    }
  }

  // Pick a non-special starter card
  let starterIndex = -1;
  for (let i = state.drawPile.length - 1; i >= 0; i -= 1) {
    const card = state.drawPile[i];
    if (!card.isJoker && STARTER_RANKS.includes(card.rank)) {
      starterIndex = i;
      break;
    }
  }
  const starterCard = starterIndex >= 0
    ? state.drawPile.splice(starterIndex, 1)[0]
    : state.drawPile.pop();
  state.discardPile.push(starterCard);
  state.activeSuit = starterCard.suit;
  state.activeColor = getSuitColor(starterCard.suit);

  // Collect round stake from every active seat into pot
  for (const id of state.activeSeats) {
    const seat = state.seats[id];
    seat.chips -= stake;
    state.pot += stake;
    seat.stats.roundsPlayed += 1;
    appendLedger(
      state,
      {
        type: "stake",
        seatId: seat.id,
        counterparty: "pot",
        delta: -stake,
        amount: stake,
        balanceAfter: seat.chips,
        meta: { roundStake: stake },
      },
      now
    );
  }

  state.turnIndex = (state.roundNumber - 1) % state.activeSeats.length;
  state.phase = PHASES.PLAYING;

  const firstSeat = state.seats[getCurrentSeatId(state)];
  recordEvent(
    state,
    events,
    "round_start",
    `라운드 #${state.roundNumber} 시작! 시작 카드 ${formatCardLabel(starterCard)} · 팟 ${state.pot}칩 · 선: ${firstSeat.name}`,
    {
      round: state.roundNumber,
      starterCard,
      pot: state.pot,
      firstSeatId: firstSeat.id,
    }
  );

  return { ok: true, state, events };
}

function handlePlayCard(state, action, events, rng, now) {
  if (state.phase !== PHASES.PLAYING) {
    return fail(state, "지금은 카드를 낼 수 없는 상태입니다.");
  }
  const seat = resolveSeatIdFromAction(state, action.seatId);
  if (!seat) {
    return fail(state, "유효하지 않은 좌석입니다.");
  }
  const currentSeatId = getCurrentSeatId(state);
  if (seat.id !== currentSeatId) {
    return fail(state, "현재 턴이 아닙니다.");
  }

  const rawIds = Array.isArray(action.cardIds)
    ? action.cardIds
    : action.cardId !== undefined
    ? [action.cardId]
    : [];

  if (rawIds.length === 0) {
    return fail(state, "제출할 카드를 선택하세요.");
  }

  const seenIds = new Set();
  const selectedCards = [];
  for (const id of rawIds) {
    if (typeof id !== "string" || seenIds.has(id)) {
      return fail(state, "중복되거나 유효하지 않은 카드가 포함되어 있습니다.");
    }
    seenIds.add(id);
    const found = seat.hand.find((c) => c.id === id);
    if (!found) {
      return fail(state, "보유하지 않은 카드입니다.");
    }
    selectedCards.push(found);
  }

  const topCard = getTopCard(state);
  const comboCheck = validateComboPlay(selectedCards, {
    topCard,
    activeSuit: state.activeSuit,
    activeColor: state.activeColor,
    attackStack: state.attackStack,
  });
  if (!comboCheck.valid) {
    return fail(state, comboCheck.error);
  }

  // Resolve lingering One Card vulnerabilities on other seats first
  const lingering = resolveLingeringVulnerabilities(state, seat.id, events, rng, now);
  if (lingering.roundEnded) {
    return { ok: true, state, events };
  }

  // If actor itself forgot to call One Card at 1 card, draw 1 penalty and block play
  if (seat.oneCardVulnerable) {
    applyPenaltyDraw(state, seat, events, "미선언 상태에서 카드 제출 시도", rng, now);
    return { ok: true, state, events };
  }

  // Commit playing the card(s) in chosen order
  const playedCards = [];
  for (const id of rawIds) {
    const idx = seat.hand.findIndex((c) => c.id === id);
    const [removed] = seat.hand.splice(idx, 1);
    playedCards.push(removed);
    state.discardPile.push(removed);
  }

  const count = playedCards.length;
  const firstCard = playedCards[0];
  const lastCard = playedCards[count - 1];
  const label = playedCards.map(formatCardLabel).join(" + ");
  const isCombo = count > 1;

  // Check win condition immediately (even if played card is 7/Joker/Attack)
  if (seat.hand.length === 0) {
    seat.oneCardCalled = false;
    seat.oneCardVulnerable = false;
    if (lastCard.isJoker) {
      state.activeSuit = null;
    } else {
      state.activeSuit = lastCard.suit;
      state.activeColor = getSuitColor(lastCard.suit);
    }
    const { summary } = settleRound(state, { winnerSeatId: seat.id, reason: "empty_hand", now });
    recordEvent(
      state,
      events,
      "round_over",
      `${seat.name}가 마지막 카드 ${label}로 승리했습니다!`,
      { winnerSeatId: seat.id, card: lastCard, cards: playedCards, summary }
    );
    return { ok: true, state, events };
  }

  // Update One Card status based on remaining hand size
  if (seat.hand.length === 1) {
    if (!seat.oneCardCalled) {
      seat.oneCardVulnerable = true;
      recordEvent(
        state,
        events,
        "one_card_vulnerable",
        `${seat.name}: 1장 남음! (원카드 미선언)`,
        { seatId: seat.id }
      );
    }
  } else {
    seat.oneCardCalled = false;
    seat.oneCardVulnerable = false;
  }

  // Apply card effect and unified modulo turn progression
  const activeCount = state.activeSeats.length;

  // Shield: same-suit 2 cancels current attack stack
  if (state.attackStack > 0 && isShieldCardFor(firstCard, topCard, state.activeSuit)) {
    const blockedAmount = state.attackStack;
    state.attackStack = 0;
    state.activeSuit = lastCard.suit;
    state.activeColor = getSuitColor(lastCard.suit);
    state.turnIndex = advanceTurnIndex(state.turnIndex, state.direction, 1, activeCount);
    recordEvent(
      state,
      events,
      "shield",
      `${seat.name}: ${label} 방어! 누적 공격 +${blockedAmount}장 무효화`,
      { seatId: seat.id, card: lastCard, cards: playedCards, blockedAmount }
    );
    return { ok: true, state, events };
  }

  // Joker attack: preserve activeColor (reference color), clear activeSuit
  if (lastCard.isJoker) {
    const prevAttackStack = state.attackStack;
    const isJokerCounter = Boolean(
      topCard && topCard.rank === "JOKER_BW" && lastCard.rank === "JOKER_COLOR"
    );
    const addedDamage = playedCards.reduce((sum, c) => sum + (c.attackDamage || 0), 0);
    state.activeSuit = null;
    state.attackStack += addedDamage;
    state.turnIndex = advanceTurnIndex(state.turnIndex, state.direction, 1, activeCount);
    recordEvent(
      state,
      events,
      "attack",
      `${seat.name}: ${label} 공격! (누적 +${state.attackStack}장)`,
      {
        seatId: seat.id,
        card: lastCard,
        cards: playedCards,
        attackStack: state.attackStack,
        addedDamage,
        prevAttackStack,
        isJokerCounter,
      }
    );
    return { ok: true, state, events };
  }

  // A attack (+3 per card in combo)
  if (lastCard.attackDamage > 0) {
    const prevAttackStack = state.attackStack;
    const addedDamage = lastCard.attackDamage * count;
    state.activeSuit = lastCard.suit;
    state.activeColor = getSuitColor(lastCard.suit);
    state.attackStack += addedDamage;
    state.turnIndex = advanceTurnIndex(state.turnIndex, state.direction, 1, activeCount);
    recordEvent(
      state,
      events,
      "attack",
      `${seat.name}: ${label}${isCombo ? ` (${count}연타)` : ""} 공격! (누적 +${state.attackStack}장)`,
      {
        seatId: seat.id,
        card: lastCard,
        cards: playedCards,
        attackStack: state.attackStack,
        addedDamage,
        prevAttackStack,
        isJokerCounter: false,
      }
    );
    return { ok: true, state, events };
  }

  // Wild 7
  if (lastCard.rank === "7") {
    state.activeSuit = lastCard.suit;
    state.activeColor = getSuitColor(lastCard.suit);
    state.phase = PHASES.AWAITING_SUIT;
    state.pendingSuitSeatId = seat.id;
    recordEvent(
      state,
      events,
      "awaiting_suit",
      `${seat.name}: ${label}${isCombo ? ` (${count}연타)` : ""} 사용! 문양을 선택하세요.`,
      { seatId: seat.id, card: lastCard, cards: playedCards }
    );
    return { ok: true, state, events };
  }

  // J: 2-step skip per card (in 2-player, 1 J keeps turn!)
  if (lastCard.rank === "J") {
    state.activeSuit = lastCard.suit;
    state.activeColor = getSuitColor(lastCard.suit);
    const steps = 2 * count;
    const prevSeatId = seat.id;
    state.turnIndex = advanceTurnIndex(state.turnIndex, state.direction, steps, activeCount);
    const nextSeatId = state.activeSeats[state.turnIndex];
    const message =
      nextSeatId === prevSeatId
        ? `${seat.name}: ${label} (${steps}칸 점프 — 내 턴 유지!)`
        : `${seat.name}: ${label} (${steps}칸 건너뛰기 → ${state.seats[nextSeatId].name})`;
    recordEvent(state, events, "skip", message, {
      seatId: seat.id,
      card: lastCard,
      cards: playedCards,
      cardRank: lastCard.rank,
      steps,
      nextSeatId,
    });
    return { ok: true, state, events };
  }

  // K: 3-step skip per card
  if (lastCard.rank === "K") {
    state.activeSuit = lastCard.suit;
    state.activeColor = getSuitColor(lastCard.suit);
    const steps = 3 * count;
    const prevSeatId = seat.id;
    state.turnIndex = advanceTurnIndex(state.turnIndex, state.direction, steps, activeCount);
    const nextSeatId = state.activeSeats[state.turnIndex];
    const message =
      nextSeatId === prevSeatId
        ? `${seat.name}: ${label} (${steps}칸 점프 — 내 턴 유지!)`
        : `${seat.name}: ${label} (${steps}칸 건너뛰기 → ${state.seats[nextSeatId].name})`;
    recordEvent(state, events, "skip", message, {
      seatId: seat.id,
      card: lastCard,
      cards: playedCards,
      cardRank: lastCard.rank,
      steps,
      nextSeatId,
    });
    return { ok: true, state, events };
  }

  // Q: reverse direction (odd count flips direction)
  if (lastCard.rank === "Q") {
    state.activeSuit = lastCard.suit;
    state.activeColor = getSuitColor(lastCard.suit);
    if (count % 2 === 1) {
      state.direction = state.direction === 1 ? -1 : 1;
    }
    state.turnIndex = advanceTurnIndex(state.turnIndex, state.direction, 1, activeCount);
    recordEvent(
      state,
      events,
      "reverse",
      `${seat.name}: ${label}${isCombo ? ` (${count}연타)` : ""} 리버스! 진행 방향 ${state.direction === 1 ? "시계" : "반시계"}`,
      { seatId: seat.id, card: lastCard, cards: playedCards, direction: state.direction }
    );
    return { ok: true, state, events };
  }

  // Normal card(s)
  state.activeSuit = lastCard.suit;
  state.activeColor = getSuitColor(lastCard.suit);
  state.turnIndex = advanceTurnIndex(state.turnIndex, state.direction, 1, activeCount);
  recordEvent(
    state,
    events,
    "play_card",
    `${seat.name}: ${label}${isCombo ? ` (${count}연타)` : ""}`,
    { seatId: seat.id, card: lastCard, cards: playedCards }
  );
  return { ok: true, state, events };
}

function handleSelectSuit(state, action, events) {
  if (state.phase !== PHASES.AWAITING_SUIT) {
    return fail(state, "문양을 선택하는 단계가 아닙니다.");
  }
  const seat = resolveSeatIdFromAction(state, action.seatId);
  if (!seat || seat.id !== state.pendingSuitSeatId) {
    return fail(state, "문양을 선택할 권한이 없는 좌석입니다.");
  }
  if (!SUITS.includes(action.suit)) {
    return fail(state, "유효하지 않은 문양입니다.");
  }

  state.activeSuit = action.suit;
  state.activeColor = getSuitColor(action.suit);
  state.pendingSuitSeatId = null;
  state.phase = PHASES.PLAYING;
  state.turnIndex = advanceTurnIndex(state.turnIndex, state.direction, 1, state.activeSeats.length);

  const meta = SUIT_META[action.suit];
  recordEvent(
    state,
    events,
    "select_suit",
    `${seat.name}: ${meta.symbol} ${meta.label}(으)로 문양 변경!`,
    { seatId: seat.id, suit: action.suit }
  );
  return { ok: true, state, events };
}

function handleDrawCard(state, action, events, rng, now) {
  if (state.phase !== PHASES.PLAYING) {
    return fail(state, "지금은 카드를 뽑을 수 없는 상태입니다.");
  }
  const seat = resolveSeatIdFromAction(state, action.seatId);
  if (!seat) {
    return fail(state, "유효하지 않은 좌석입니다.");
  }
  if (seat.id !== getCurrentSeatId(state)) {
    return fail(state, "현재 턴이 아닙니다.");
  }

  const lingering = resolveLingeringVulnerabilities(state, seat.id, events, rng, now);
  if (lingering.roundEnded) {
    return { ok: true, state, events };
  }

  const wasAttack = state.attackStack > 0;
  const drawCount = wasAttack ? state.attackStack : 1;
  const { cards, refilledCount } = drawCards(state, drawCount, rng);

  if (refilledCount > 0) {
    recordEvent(state, events, "deck_refill", `버림 더미 ${refilledCount}장을 셔플해 덱에 보충했습니다.`, {
      refilledCount,
    });
  }

  seat.hand.push(...cards);
  state.attackStack = 0;

  if (seat.hand.length > 1) {
    seat.oneCardCalled = false;
    seat.oneCardVulnerable = false;
  }

  if (wasAttack) {
    recordEvent(
      state,
      events,
      "draw_attack",
      `${seat.name}: 공격 피격! +${cards.length}장 드로우`,
      { seatId: seat.id, drawnCount: cards.length }
    );
  } else {
    recordEvent(
      state,
      events,
      "draw_card",
      `${seat.name}: 카드 ${cards.length}장 드로우`,
      { seatId: seat.id, drawnCount: cards.length }
    );
  }

  state.turnIndex = advanceTurnIndex(state.turnIndex, state.direction, 1, state.activeSeats.length);
  return { ok: true, state, events };
}

function handleCallOneCard(state, action, events, rng, now) {
  if (state.phase !== PHASES.PLAYING) {
    return fail(state, "지금은 원카드를 선언할 수 없습니다.");
  }
  const seat = resolveSeatIdFromAction(state, action.seatId);
  if (!seat) {
    return fail(state, "유효하지 않은 좌석입니다.");
  }

  // Self-rescue: caller has 1 card and is vulnerable
  if (seat.hand.length === 1 && seat.oneCardVulnerable) {
    seat.oneCardCalled = true;
    seat.oneCardVulnerable = false;
    recordEvent(
      state,
      events,
      "one_card_called",
      `${seat.name}: ONE CARD! 선언 (방어 성공)`,
      { seatId: seat.id, mode: "self_rescue" }
    );
    return { ok: true, state, events };
  }

  // Catch opponent: if another seat is vulnerable
  const catchTargets = getCatchTargetSeatIds(state, seat.id);
  if (catchTargets.length > 0) {
    const preferredTarget =
      typeof action.targetSeatId === "number" && catchTargets.includes(action.targetSeatId)
        ? action.targetSeatId
        : catchTargets[0];
    const targetSeat = state.seats[preferredTarget];
    applyPenaltyDraw(
      state,
      targetSeat,
      events,
      `${seat.name} 적발`,
      rng,
      now
    );
    return { ok: true, state, events };
  }

  // Self pre-call: caller can legally reduce hand down to 1 card on their own turn (single or combo)
  const playContext = {
    topCard: getTopCard(state),
    activeSuit: state.activeSuit,
    activeColor: state.activeColor,
    attackStack: state.attackStack,
  };
  if (
    seat.id === getCurrentSeatId(state) &&
    !seat.oneCardCalled &&
    canComboDownToOne(seat.hand, playContext)
  ) {
    seat.oneCardCalled = true;
    recordEvent(
      state,
      events,
      "one_card_called",
      `${seat.name}: ONE CARD! 사전 선언`,
      { seatId: seat.id, mode: "self_pre" }
    );
    return { ok: true, state, events };
  }

  return fail(state, "현재 원카드 선언이나 적발 대상이 없습니다.");
}

function handleForfeitRound(state, action, events, now) {
  if (state.phase !== PHASES.PLAYING && state.phase !== PHASES.AWAITING_SUIT) {
    return fail(state, "진행 중인 라운드가 없습니다.");
  }
  const seat = resolveSeatIdFromAction(state, action.seatId);
  if (!seat) {
    return fail(state, "유효하지 않은 좌석입니다.");
  }

  const winnerSeatId = resolveBustWinner(state, seat.id);
  const { summary } = settleRound(state, { winnerSeatId, reason: "forfeit", now });
  recordEvent(
    state,
    events,
    "round_over",
    winnerSeatId !== null
      ? `${seat.name} 기권! ${state.seats[winnerSeatId].name} 승리!`
      : `${seat.name} 기권! 판돈 소멸.`,
    { winnerSeatId, forfeitSeatId: seat.id, summary }
  );
  return { ok: true, state, events };
}

export function dispatchAction(state, action, deps = {}) {
  const rng = deps.rng || Math.random;
  const now = deps.now || Date.now;

  if (!action || typeof action.type !== "string") {
    return fail(state, "액션 형식이 올바르지 않습니다.");
  }

  const next = cloneState(state);
  const events = [];

  switch (action.type) {
    case "configureTable":
      return handleConfigureTable(next, action, events);
    case "startRound":
      return handleStartRound(next, events, rng, now);
    case "playCard":
    case "playCards":
      return handlePlayCard(next, action, events, rng, now);
    case "selectSuit":
      return handleSelectSuit(next, action, events);
    case "drawCard":
      return handleDrawCard(next, action, events, rng, now);
    case "callOneCard":
      return handleCallOneCard(next, action, events, rng, now);
    case "forfeitRound":
      return handleForfeitRound(next, action, events, now);
    default:
      return fail(state, `알 수 없는 액션 타입: ${action.type}`);
  }
}

export function getPlayerView(state, viewerSeatId = null) {
  const viewerSeat =
    typeof viewerSeatId === "number" && viewerSeatId >= 0 && viewerSeatId < MAX_SEATS
      ? state.seats[viewerSeatId]
      : null;
  const isSpectator =
    viewerSeat !== null &&
    (viewerSeat.busted ||
      (state.phase !== PHASES.LOBBY && !state.activeSeats.includes(viewerSeat.id)));
  const revealAllHands = state.phase === PHASES.ROUND_OVER || isSpectator;
  const currentSeatId = getCurrentSeatId(state);
  const topCard = getTopCard(state);

  const seats = state.seats.map((seat) => {
    const canSeeHand = revealAllHands || seat.id === viewerSeatId;
    return {
      id: seat.id,
      name: seat.name,
      controller: seat.controller,
      effectiveController: seat.effectiveController,
      chips: seat.chips,
      totalBuyIn: seat.totalBuyIn,
      netProfit: seat.chips - seat.totalBuyIn,
      chipBreakdown: decomposeChips(seat.chips),
      cardCount: seat.hand.length,
      hand: canSeeHand ? seat.hand.map((c) => ({ ...c })) : null,
      oneCardCalled: seat.oneCardCalled,
      oneCardVulnerable: seat.oneCardVulnerable,
      busted: seat.busted,
      stats: { ...seat.stats },
    };
  });

  const isViewerTurn =
    viewerSeat !== null &&
    state.phase === PHASES.PLAYING &&
    viewerSeat.id === currentSeatId;

  const playableCardIds =
    viewerSeat && isViewerTurn
      ? getPlayableCardIds(viewerSeat.hand, {
          topCard,
          activeSuit: state.activeSuit,
          activeColor: state.activeColor,
          attackStack: state.attackStack,
        })
      : [];

  const oneCardActionMode = viewerSeat
    ? getOneCardActionMode(state, viewerSeat.id)
    : null;
  const catchTargetSeatIds = viewerSeat
    ? getCatchTargetSeatIds(state, viewerSeat.id)
    : [];

  return {
    phase: state.phase,
    roundNumber: state.roundNumber,
    config: { ...state.config },
    seats,
    activeSeats: state.activeSeats.slice(),
    turnIndex: state.turnIndex,
    currentSeatId,
    direction: state.direction,
    drawPileCount: state.drawPile.length,
    discardCount: state.discardPile.length,
    topCard: topCard ? { ...topCard } : null,
    activeSuit: state.activeSuit,
    activeColor: state.activeColor,
    attackStack: state.attackStack,
    pendingSuitSeatId: state.pendingSuitSeatId,
    pot: state.pot,
    potBreakdown: decomposeChips(state.pot),
    viewerSeatId,
    isSpectator,
    isViewerTurn,
    playableCardIds,
    oneCardActionMode,
    canCallOneCard: oneCardActionMode !== null,
    catchTargetSeatIds,
    ledger: state.ledger.slice(-200),
    eventLog: state.eventLog.slice(-40),
    lastEvent: state.lastEvent ? { ...state.lastEvent } : null,
    lastRoundSummary: state.lastRoundSummary ? { ...state.lastRoundSummary } : null,
  };
}
