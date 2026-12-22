import { SUITS, RANKS, getAttackInfo } from "./constants.js";

export function createDeck() {
  const deck = [];

  for (const suit of SUITS) {
    for (const rank of RANKS) {
      const { damage, tier } = getAttackInfo(rank, suit);
      deck.push({
        id: `${suit}_${rank}`,
        suit,
        rank,
        isJoker: false,
        attackDamage: damage,
        attackTier: tier,
      });
    }
  }

  const bw = getAttackInfo("JOKER_BW", null);
  deck.push({
    id: "joker_bw",
    suit: null,
    rank: "JOKER_BW",
    isJoker: true,
    attackDamage: bw.damage,
    attackTier: bw.tier,
  });

  const color = getAttackInfo("JOKER_COLOR", null);
  deck.push({
    id: "joker_color",
    suit: null,
    rank: "JOKER_COLOR",
    isJoker: true,
    attackDamage: color.damage,
    attackTier: color.tier,
  });

  return deck;
}

export function shuffle(cards, rng = Math.random) {
  const arr = cards.slice();
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

export function refillDrawPile(state, rng = Math.random) {
  if (state.discardPile.length <= 1) {
    return { refilledCount: 0 };
  }
  const topCard = state.discardPile[state.discardPile.length - 1];
  const recyclable = state.discardPile.slice(0, -1);
  const shuffled = shuffle(recyclable, rng);
  state.drawPile = state.drawPile.concat(shuffled);
  state.discardPile = [topCard];
  return { refilledCount: shuffled.length };
}

export function drawCards(state, count, rng = Math.random) {
  const drawn = [];
  let totalRefilled = 0;

  for (let i = 0; i < count; i += 1) {
    if (state.drawPile.length === 0) {
      const { refilledCount } = refillDrawPile(state, rng);
      totalRefilled += refilledCount;
    }
    if (state.drawPile.length === 0) {
      break;
    }
    drawn.push(state.drawPile.pop());
  }

  return { cards: drawn, refilledCount: totalRefilled };
}
