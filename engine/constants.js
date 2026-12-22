export const SUITS = ["spades", "hearts", "diamonds", "clubs"];

export const SUIT_META = {
  spades: { symbol: "♠", label: "스페이드", color: "black" },
  hearts: { symbol: "♥", label: "하트", color: "red" },
  diamonds: { symbol: "♦", label: "다이아", color: "red" },
  clubs: { symbol: "♣", label: "클로버", color: "black" },
};

export const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];

export const JOKER_RANKS = ["JOKER_BW", "JOKER_COLOR"];

export const STARTER_RANKS = ["4", "5", "6", "8", "9", "10"];

export const CONTROLLERS = ["human", "ai", "empty"];

export const PHASES = {
  LOBBY: "lobby",
  PLAYING: "playing",
  AWAITING_SUIT: "awaiting_suit",
  ROUND_OVER: "round_over",
};

export const CHIP_DENOMINATIONS = [
  { value: 500, name: "purple", label: "500" },
  { value: 100, name: "black", label: "100" },
  { value: 25, name: "green", label: "25" },
  { value: 5, name: "red", label: "5" },
  { value: 1, name: "white", label: "1" },
];

export const DEFAULT_CONFIG = {
  fillEmptyWithAI: false,
  startingChips: 500,
  roundStake: 25,
  initialHandSize: 7,
  soloClearBonusMultiplier: 1,
};

export const DEFAULT_SEAT_PRESETS = [
  { id: 0, name: "You", controller: "human" },
  { id: 1, name: "Aria", controller: "ai" },
  { id: 2, name: "Viper", controller: "ai" },
  { id: 3, name: "Duke", controller: "ai" },
];

export const MAX_SEATS = 4;

export function getSuitColor(suit) {
  if (suit === "spades" || suit === "clubs") return "black";
  if (suit === "hearts" || suit === "diamonds") return "red";
  return null;
}

export function getJokerColor(rank) {
  if (rank === "JOKER_BW") return "black";
  if (rank === "JOKER_COLOR") return "red";
  return null;
}

export function getAttackInfo(rank, _suit) {
  if (rank === "A") return { damage: 3, tier: 1 };
  if (rank === "JOKER_BW") return { damage: 5, tier: 2 };
  if (rank === "JOKER_COLOR") return { damage: 7, tier: 3 };
  return { damage: 0, tier: 0 };
}

export function formatCardLabel(card) {
  if (!card) return "";
  if (card.rank === "JOKER_BW") return "흑백 조커";
  if (card.rank === "JOKER_COLOR") return "컬러 조커";
  const meta = SUIT_META[card.suit];
  return `${meta ? meta.symbol : ""}${card.rank}`;
}
