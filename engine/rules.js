import { PHASES, getJokerColor, getSuitColor } from "./constants.js";

export function resolveEffectiveController(controller, fillEmptyWithAI) {
  if (controller === "empty" && fillEmptyWithAI) {
    return "ai";
  }
  return controller;
}

export function computeActiveSeats(seats) {
  return seats
    .filter((seat) => seat.effectiveController !== "empty")
    .map((seat) => seat.id);
}

export function advanceTurnIndex(turnIndex, direction, steps, activeCount) {
  if (activeCount <= 0) return 0;
  return (((turnIndex + direction * steps) % activeCount) + activeCount) % activeCount;
}

export function getTopCard(state) {
  if (!state.discardPile || state.discardPile.length === 0) return null;
  return state.discardPile[state.discardPile.length - 1];
}

export function getCurrentSeatId(state) {
  if (!state.activeSeats || state.activeSeats.length === 0) return null;
  return state.activeSeats[state.turnIndex] ?? null;
}

export function resolveReferenceColor({ topCard, activeSuit, activeColor }) {
  if (activeColor === "black" || activeColor === "red") {
    return activeColor;
  }
  if (activeSuit) {
    const suitColor = getSuitColor(activeSuit);
    if (suitColor) return suitColor;
  }
  if (topCard && topCard.suit) {
    const topSuitColor = getSuitColor(topCard.suit);
    if (topSuitColor) return topSuitColor;
  }
  if (topCard && topCard.isJoker) {
    return getJokerColor(topCard.rank);
  }
  return null;
}

export function isShieldCardFor(card, _topCard, activeSuit) {
  return Boolean(card && card.rank === "2" && activeSuit !== null && card.suit === activeSuit);
}

export function canPlayCard(card, { topCard, activeSuit, activeColor, attackStack }) {
  if (!card || !topCard) return false;

  const refColor = resolveReferenceColor({ topCard, activeSuit, activeColor });

  if (attackStack > 0) {
    if (isShieldCardFor(card, topCard, activeSuit)) {
      return true;
    }
    if (card.attackDamage <= 0) {
      return false;
    }
    if (topCard.rank === "A") {
      if (card.rank === "A") return true;
      if (card.rank === "JOKER_BW") return refColor === "black";
      if (card.rank === "JOKER_COLOR") return refColor === "red";
      return false;
    }
    if (topCard.rank === "JOKER_BW") {
      return card.rank === "JOKER_COLOR";
    }
    if (topCard.rank === "JOKER_COLOR") {
      return false;
    }
    return false;
  }

  if (card.isJoker) {
    if (topCard.rank === "JOKER_BW") return true;
    if (card.rank === "JOKER_BW") return refColor === "black";
    if (card.rank === "JOKER_COLOR") return refColor === "red";
    return false;
  }

  if (activeSuit !== null) {
    return card.suit === activeSuit || card.rank === topCard.rank;
  }

  return getSuitColor(card.suit) === refColor;
}

export function validateComboPlay(cards, context) {
  if (!Array.isArray(cards) || cards.length === 0) {
    return { valid: false, error: "제출할 카드를 선택하세요." };
  }
  if (!canPlayCard(cards[0], context)) {
    return { valid: false, error: "현재 상황에 낼 수 없는 카드입니다." };
  }
  if (cards.length > 1) {
    if (cards[0].isJoker) {
      for (const card of cards) {
        if (!card.isJoker) {
          return { valid: false, error: "조커는 조커끼리만 연타로 제출할 수 있습니다." };
        }
      }
    } else {
      const baseRank = cards[0].rank;
      for (const card of cards) {
        if (card.isJoker) {
          return { valid: false, error: "조커는 조커끼리만 연타로 제출할 수 있습니다." };
        }
        if (card.rank !== baseRank) {
          return { valid: false, error: "같은 숫자의 카드만 연타로 제출할 수 있습니다." };
        }
      }
    }
  }
  return { valid: true };
}

export function getPlayableCardIds(hand, context) {
  if (!Array.isArray(hand)) return [];
  return hand.filter((card) => canPlayCard(card, context)).map((card) => card.id);
}

export function getCatchTargetSeatIds(state, callerSeatId) {
  if (state.phase !== PHASES.PLAYING) return [];
  return state.activeSeats.filter(
    (id) => id !== callerSeatId && state.seats[id].oneCardVulnerable
  );
}

export function canComboDownToOne(hand, context = null) {
  if (!Array.isArray(hand) || hand.length < 2) return false;
  if (hand.length === 2) {
    if (!context) return true;
    return hand.some((card) => canPlayCard(card, context));
  }
  const groups = {};
  for (const card of hand) {
    if (!card) continue;
    const key = card.isJoker ? "JOKER" : card.rank;
    if (!groups[key]) groups[key] = [];
    groups[key].push(card);
  }
  for (const group of Object.values(groups)) {
    if (group.length >= hand.length - 1) {
      if (!context || group.some((card) => canPlayCard(card, context))) {
        return true;
      }
    }
  }
  return false;
}

export function getOneCardActionMode(state, seatId) {
  if (state.phase !== PHASES.PLAYING) return null;
  const seat = state.seats[seatId];
  if (!seat || seat.effectiveController === "empty") return null;

  if (seat.hand.length === 1 && seat.oneCardVulnerable) {
    return "self_rescue";
  }

  const catchTargets = getCatchTargetSeatIds(state, seatId);
  if (catchTargets.length > 0) {
    return "catch";
  }

  const currentSeatId = getCurrentSeatId(state);
  if (seatId === currentSeatId && !seat.oneCardCalled) {
    const context = {
      topCard: getTopCard(state),
      activeSuit: state.activeSuit,
      activeColor: state.activeColor,
      attackStack: state.attackStack,
    };
    if (canComboDownToOne(seat.hand, context)) {
      return "self_pre";
    }
  }

  return null;
}
