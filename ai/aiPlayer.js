import { PHASES, SUITS } from "../engine/constants.js";

function pickMostFrequentSuit(hand, rng = Math.random) {
  const counts = { spades: 0, hearts: 0, diamonds: 0, clubs: 0 };
  for (const card of hand || []) {
    if (card && card.suit && counts[card.suit] !== undefined) {
      counts[card.suit] += 1;
    }
  }
  let bestCount = -1;
  let bestSuits = [];
  for (const suit of SUITS) {
    if (counts[suit] > bestCount) {
      bestCount = counts[suit];
      bestSuits = [suit];
    } else if (counts[suit] === bestCount) {
      bestSuits.push(suit);
    }
  }
  return bestSuits[Math.floor(rng() * bestSuits.length)] || "spades";
}

function chooseBestCard(view, playableCards, rng = Math.random) {
  const hand = view.seats[view.viewerSeatId]?.hand || [];

  // Under attack: defend with same-suit 2 when hand is large, otherwise lowest attack damage counter
  if (view.attackStack > 0) {
    const shields = playableCards.filter((c) => c.rank === "2");
    const counters = playableCards
      .filter((c) => c.attackDamage > 0)
      .sort((a, b) => a.attackDamage - b.attackDamage);

    if (shields.length > 0 && (hand.length >= 5 || counters.length === 0)) {
      return shields[0];
    }
    if (counters.length > 0) {
      return counters[0];
    }
    return playableCards[0];
  }

  // Winning move immediately if 1 card left
  if (playableCards.length === 1) {
    return playableCards[0];
  }

  const suitCounts = { spades: 0, hearts: 0, diamonds: 0, clubs: 0 };
  const rankCounts = {};
  for (const card of hand) {
    if (card.suit && suitCounts[card.suit] !== undefined) {
      suitCounts[card.suit] += 1;
    }
    if (!card.isJoker) {
      rankCounts[card.rank] = (rankCounts[card.rank] || 0) + 1;
    }
  }

  // Score cards strategically: reward combos, save Jokers/7 for emergencies unless hand <= 2
  const scored = playableCards.map((card) => {
    let score = 10;
    if (card.suit) {
      score += suitCounts[card.suit] * 2;
    }
    if (!card.isJoker && rankCounts[card.rank] > 1) {
      score += (rankCounts[card.rank] - 1) * 5;
    }
    if (card.rank === "J") score += view.activeSeats.length === 2 ? 11 : 6;
    else if (card.rank === "K") score += 7;
    else if (card.rank === "Q") score += 5;
    else if (card.rank === "A") score += 4;
    else if (card.rank === "7") score += hand.length <= 3 ? 6 : -6;
    else if (card.isJoker) score += hand.length <= 2 ? 12 : -10;
    score += rng() * 0.5;
    return { card, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored[0].card;
}

export function decideAiAction(view, options = {}) {
  const rng = options.rng || Math.random;
  const skipPreCall = Boolean(options.skipPreCall);
  const skipCatch = Boolean(options.skipCatch);
  const seatId = view.viewerSeatId;

  if (seatId === null || seatId === undefined) return null;
  const seat = view.seats[seatId];
  if (!seat || !Array.isArray(seat.hand)) return null;

  // Wild 7 suit selection
  if (view.phase === PHASES.AWAITING_SUIT && view.pendingSuitSeatId === seatId) {
    return {
      type: "selectSuit",
      seatId,
      suit: pickMostFrequentSuit(seat.hand, rng),
    };
  }

  if (view.phase !== PHASES.PLAYING) {
    return null;
  }

  // Self-rescue if vulnerable at 1 card
  if (view.oneCardActionMode === "self_rescue") {
    return { type: "callOneCard", seatId };
  }

  // Catch vulnerable opponent
  if (!skipCatch && view.oneCardActionMode === "catch" && view.catchTargetSeatIds.length > 0) {
    return {
      type: "callOneCard",
      seatId,
      targetSeatId: view.catchTargetSeatIds[0],
    };
  }

  if (!view.isViewerTurn) {
    return null;
  }

  const playableSet = new Set(view.playableCardIds || []);
  const playableCards = seat.hand.filter((card) => playableSet.has(card.id));
  if (playableCards.length === 0) {
    return { type: "drawCard", seatId };
  }

  const chosen = chooseBestCard(view, playableCards, rng);
  let plannedCardIds = null;
  let plannedCount = 1;
  if (!chosen.isJoker) {
    const restSameRank = seat.hand.filter(
      (c) => !c.isJoker && c.rank === chosen.rank && c.id !== chosen.id
    );
    if (restSameRank.length > 0) {
      plannedCardIds = [chosen.id, ...restSameRank.map((c) => c.id)];
      plannedCount = plannedCardIds.length;
    }
  }

  // Pre-call One Card ONLY when the planned play will leave exactly 1 card
  if (
    !skipPreCall &&
    view.oneCardActionMode === "self_pre" &&
    seat.hand.length - plannedCount === 1
  ) {
    if (rng() < 0.85) {
      return { type: "callOneCard", seatId };
    }
  }

  if (plannedCardIds) {
    return { type: "playCard", seatId, cardIds: plannedCardIds };
  }

  return {
    type: "playCard",
    seatId,
    cardId: chosen.id,
  };
}
