import test from "node:test";
import assert from "node:assert/strict";
import {
  PHASES,
  createDeck,
  createInitialState,
  decomposeChips,
  dispatchAction,
  drawCards,
  getPlayerView,
  shuffle,
  advanceTurnIndex,
  canPlayCard,
  getAttackInfo,
  getSuitColor,
} from "../engine/index.js";
import { decideAiAction } from "../ai/aiPlayer.js";

function makeCard(suit, rank) {
  const isJoker = rank === "JOKER_BW" || rank === "JOKER_COLOR";
  const { damage, tier } = getAttackInfo(rank, suit);
  return {
    id: isJoker ? rank.toLowerCase() : `${suit}_${rank}`,
    suit: isJoker ? null : suit,
    rank,
    isJoker,
    attackDamage: damage,
    attackTier: tier,
  };
}

function makeSeededRng(seed = 42) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function assertLedgerInvariant(state, initialChipsBySeat) {
  for (const seat of state.seats) {
    const sumDeltas = state.ledger
      .filter((entry) => entry.seatId === seat.id)
      .reduce((acc, entry) => acc + entry.delta, 0);
    assert.equal(
      initialChipsBySeat[seat.id] + sumDeltas,
      seat.chips,
      `Ledger invariant failed for seat ${seat.id} (${seat.name})`
    );
  }
}

test("54-card deck integrity and house-rule attack values (A=3, BW=5, Color=7, 2=0)", () => {
  const deck = createDeck();
  assert.equal(deck.length, 54);
  const ids = new Set(deck.map((c) => c.id));
  assert.equal(ids.size, 54);

  assert.equal(deck.find((c) => c.id === "spades_A").attackDamage, 3);
  assert.equal(deck.find((c) => c.id === "hearts_A").attackDamage, 3);
  assert.equal(deck.find((c) => c.id === "diamonds_A").attackDamage, 3);
  assert.equal(deck.find((c) => c.id === "clubs_A").attackDamage, 3);
  assert.equal(deck.find((c) => c.id === "spades_2").attackDamage, 0);
  assert.equal(deck.find((c) => c.id === "joker_bw").attackDamage, 5);
  assert.equal(deck.find((c) => c.id === "joker_color").attackDamage, 7);

  const s1 = shuffle(deck, makeSeededRng(123));
  const s2 = shuffle(deck, makeSeededRng(123));
  assert.deepEqual(
    s1.map((c) => c.id),
    s2.map((c) => c.id)
  );
});

test("discard refill mid-draw and graceful stop when empty", () => {
  const state = createInitialState();
  state.drawPile = [makeCard("spades", "4")];
  state.discardPile = [
    makeCard("hearts", "5"),
    makeCard("clubs", "6"),
    makeCard("diamonds", "8"),
  ];
  const { cards, refilledCount } = drawCards(state, 3, makeSeededRng(7));
  assert.equal(cards.length, 3);
  assert.equal(refilledCount, 2);
  assert.equal(state.discardPile.length, 1);
  assert.equal(state.discardPile[0].id, "diamonds_8");

  const emptyDraw = drawCards(state, 5, makeSeededRng(7));
  assert.equal(emptyDraw.cards.length, 0);
  assert.equal(emptyDraw.refilledCount, 0);
});

test("seat configuration, fillEmptyWithAI toggle, and 1..4 activeSeats startability", () => {
  let state = createInitialState({}, [
    { id: 0, name: "Solo", controller: "human" },
    { id: 1, name: "S2", controller: "empty" },
    { id: 2, name: "S3", controller: "empty" },
    { id: 3, name: "S4", controller: "empty" },
  ]);
  assert.deepEqual(state.activeSeats, [0]);

  let res = dispatchAction(state, { type: "startRound" }, { rng: makeSeededRng(1) });
  assert.equal(res.ok, true);
  assert.equal(res.state.phase, PHASES.PLAYING);
  assert.equal(res.state.activeSeats.length, 1);

  state = createInitialState({}, [
    { id: 0, name: "Solo", controller: "human" },
    { id: 1, name: "S2", controller: "empty" },
    { id: 2, name: "S3", controller: "empty" },
    { id: 3, name: "S4", controller: "empty" },
  ]);
  res = dispatchAction(state, { type: "configureTable", fillEmptyWithAI: true });
  assert.equal(res.ok, true);
  assert.deepEqual(res.state.activeSeats, [0, 1, 2, 3]);
  assert.equal(res.state.seats[1].effectiveController, "ai");

  res = dispatchAction(res.state, {
    type: "configureTable",
    fillEmptyWithAI: false,
    seats: [{ id: 0, controller: "empty" }],
  });
  assert.equal(res.ok, true);
  assert.deepEqual(res.state.activeSeats, []);
  const startFail = dispatchAction(res.state, { type: "startRound" });
  assert.equal(startFail.ok, false);
});

test("2-player J -> Q chain (J keeps turn, followed immediately by Q reverse)", () => {
  let state = createInitialState({}, [
    { id: 0, name: "P1", controller: "human" },
    { id: 1, name: "P2", controller: "ai" },
    { id: 2, name: "E2", controller: "empty" },
    { id: 3, name: "E3", controller: "empty" },
  ]);
  state.phase = PHASES.PLAYING;
  state.turnIndex = 0;
  state.direction = 1;
  state.discardPile = [makeCard("spades", "5")];
  state.activeSuit = "spades";
  state.activeColor = "black";
  state.seats[0].hand = [
    makeCard("spades", "J"),
    makeCard("spades", "Q"),
    makeCard("spades", "9"),
  ];
  state.seats[1].hand = [makeCard("hearts", "9"), makeCard("clubs", "9")];

  // Seat 0 plays J -> 2-step skip in 2p keeps turn on Seat 0
  let res = dispatchAction(state, { type: "playCard", seatId: 0, cardId: "spades_J" });
  assert.equal(res.ok, true);
  assert.equal(res.state.turnIndex, 0);
  assert.equal(res.state.direction, 1);

  // Seat 0 immediately follows with Q -> reverses direction to -1 and passes turn to Seat 1
  res = dispatchAction(res.state, { type: "playCard", seatId: 0, cardId: "spades_Q" });
  assert.equal(res.ok, true);
  assert.equal(res.state.direction, -1);
  assert.equal(res.state.turnIndex, 1);
});

test("K 3-step skip, J 2-step skip, and Q reverse across 1, 2, 3, and 4 active seats", () => {
  assert.equal(advanceTurnIndex(0, 1, 3, 1), 0); // 1p K -> self
  assert.equal(advanceTurnIndex(0, 1, 3, 2), 1); // 2p K -> opponent
  assert.equal(advanceTurnIndex(0, 1, 3, 3), 0); // 3p K -> wraps to self!
  assert.equal(advanceTurnIndex(0, 1, 3, 4), 3); // 4p K -> skips 2 players, lands on seat 3
  assert.equal(advanceTurnIndex(0, -1, 3, 4), 1); // 4p CCW K -> lands on seat 1

  let state = createInitialState();
  state.phase = PHASES.PLAYING;
  state.activeSeats = [0, 1, 2, 3];
  state.turnIndex = 0;
  state.direction = 1;
  state.discardPile = [makeCard("spades", "5")];
  state.activeSuit = "spades";
  state.activeColor = "black";
  state.seats[0].hand = [makeCard("spades", "K"), makeCard("spades", "9"), makeCard("clubs", "9")];
  state.seats[3].hand = [makeCard("spades", "J"), makeCard("hearts", "9"), makeCard("clubs", "8")];
  state.seats[1].hand = [makeCard("spades", "Q"), makeCard("diamonds", "9"), makeCard("clubs", "7")];

  // Seat 0 plays K -> 3 steps CW -> Seat 3
  let res = dispatchAction(state, { type: "playCard", seatId: 0, cardId: "spades_K" });
  assert.equal(res.ok, true);
  assert.equal(res.state.turnIndex, 3);

  // Seat 3 plays J -> 2 steps CW -> Seat 1
  res = dispatchAction(res.state, { type: "playCard", seatId: 3, cardId: "spades_J" });
  assert.equal(res.ok, true);
  assert.equal(res.state.turnIndex, 1);

  // Seat 1 plays Q -> reverses to CCW -> 1 step CCW -> Seat 0
  res = dispatchAction(res.state, { type: "playCard", seatId: 1, cardId: "spades_Q" });
  assert.equal(res.ok, true);
  assert.equal(res.state.direction, -1);
  assert.equal(res.state.turnIndex, 0);
});

test("joker color matching, preserved reference color, black->color counter, and color->black block", () => {
  // Normal state (attackStack = 0)
  const blackCtx = { topCard: makeCard("spades", "5"), activeSuit: "spades", activeColor: "black", attackStack: 0 };
  assert.equal(canPlayCard(makeCard(null, "JOKER_BW"), blackCtx), true);
  assert.equal(canPlayCard(makeCard(null, "JOKER_COLOR"), blackCtx), false);

  const redCtx = { topCard: makeCard("hearts", "5"), activeSuit: "hearts", activeColor: "red", attackStack: 0 };
  assert.equal(canPlayCard(makeCard(null, "JOKER_COLOR"), redCtx), true);
  assert.equal(canPlayCard(makeCard(null, "JOKER_BW"), redCtx), false);

  // Exception: Black Joker (+5) -> Color Joker (+7) counter allowed even with black activeColor!
  let state = createInitialState();
  state.phase = PHASES.PLAYING;
  state.activeSeats = [0, 1, 2, 3];
  state.turnIndex = 0;
  state.discardPile = [makeCard("spades", "5")];
  state.activeSuit = "spades";
  state.activeColor = "black";
  state.drawPile = Array.from({ length: 30 }, (_, i) => makeCard("clubs", i % 2 === 0 ? "4" : "6"));

  state.seats[0].hand = [makeCard("spades", "A"), makeCard("clubs", "9")];
  state.seats[1].hand = [makeCard(null, "JOKER_BW"), makeCard("clubs", "8")];
  state.seats[2].hand = [makeCard(null, "JOKER_COLOR"), makeCard("hearts", "8")];
  state.seats[3].hand = [makeCard("spades", "2"), makeCard("spades", "A"), makeCard("hearts", "2")];

  // Seat 0: spades A (+3)
  let res = dispatchAction(state, { type: "playCard", seatId: 0, cardId: "spades_A" });
  assert.equal(res.ok, true);
  assert.equal(res.state.attackStack, 3);
  assert.equal(res.state.activeColor, "black");

  // Seat 1: JOKER_BW (+5 -> 8), activeColor remains "black", activeSuit becomes null
  res = dispatchAction(res.state, { type: "playCard", seatId: 1, cardId: "joker_bw" });
  assert.equal(res.ok, true);
  assert.equal(res.state.attackStack, 8);
  assert.equal(res.state.activeSuit, null);
  assert.equal(res.state.activeColor, "black");

  // Seat 2: JOKER_COLOR (+7 -> 15) counters JOKER_BW despite black activeColor!
  res = dispatchAction(res.state, { type: "playCard", seatId: 2, cardId: "joker_color" });
  assert.equal(res.ok, true);
  assert.equal(res.state.attackStack, 15);
  assert.equal(res.state.activeSuit, null);
  assert.equal(res.state.activeColor, "black"); // preserved reference color!

  // Restriction: under JOKER_COLOR (+7), NOTHING can block or counter (BW Joker, A, 2 all blocked)
  const colorAtkCtxBlack = {
    topCard: makeCard(null, "JOKER_COLOR"),
    activeSuit: null,
    activeColor: "black",
    attackStack: 15,
  };
  assert.equal(canPlayCard(makeCard(null, "JOKER_BW"), colorAtkCtxBlack), false);
  assert.equal(canPlayCard(makeCard("spades", "A"), colorAtkCtxBlack), false);
  assert.equal(canPlayCard(makeCard("spades", "2"), colorAtkCtxBlack), false);
  assert.equal(canPlayCard(makeCard("hearts", "2"), colorAtkCtxBlack), false);

  const colorAtkCtxRed = { ...colorAtkCtxBlack, activeColor: "red" };
  assert.equal(canPlayCard(makeCard(null, "JOKER_BW"), colorAtkCtxRed), false);
  assert.equal(canPlayCard(makeCard("hearts", "A"), colorAtkCtxRed), false);
  assert.equal(canPlayCard(makeCard("hearts", "2"), colorAtkCtxRed), false);

  // After absorbing Joker attack, activeSuit is null and activeColor restricts playable cards
  let absorbed = createInitialState();
  absorbed.phase = PHASES.PLAYING;
  absorbed.activeSeats = [0, 1];
  absorbed.turnIndex = 0;
  absorbed.discardPile = [makeCard("spades", "5"), makeCard(null, "JOKER_BW")];
  absorbed.activeSuit = null;
  absorbed.activeColor = "black";
  absorbed.attackStack = 5;
  absorbed.drawPile = [makeCard("diamonds", "4"), makeCard("diamonds", "5"), makeCard("diamonds", "6"), makeCard("diamonds", "8"), makeCard("diamonds", "9")];
  absorbed.seats[0].hand = [makeCard("clubs", "9"), makeCard("hearts", "9")];
  absorbed.seats[1].hand = [makeCard("clubs", "10"), makeCard("hearts", "10")];

  const drawRes = dispatchAction(absorbed, { type: "drawCard", seatId: 0 });
  assert.equal(drawRes.ok, true);
  assert.equal(drawRes.state.attackStack, 0);
  assert.equal(drawRes.state.turnIndex, 1); // turn ended immediately after drawing attack stack
  const seat1View = getPlayerView(drawRes.state, 1);
  assert.deepEqual(seat1View.playableCardIds, ["clubs_10"]); // only black card matches preserved activeColor!
});

test("joker rule split: BW cannot block COLOR attack, while COLOR is allowed on BW in normal turn", () => {
  // (a) Attack defense (attackStack > 0): BW Joker cannot block/counter COLOR Joker attack
  const atkState = createInitialState();
  atkState.phase = PHASES.PLAYING;
  atkState.activeSeats = [0, 1];
  atkState.turnIndex = 0;
  atkState.discardPile = [makeCard("hearts", "5"), makeCard(null, "JOKER_COLOR")];
  atkState.activeSuit = null;
  atkState.activeColor = "red";
  atkState.attackStack = 7;
  atkState.seats[0].hand = [makeCard(null, "JOKER_BW"), makeCard("hearts", "9")];

  assert.equal(
    canPlayCard(makeCard(null, "JOKER_BW"), {
      topCard: makeCard(null, "JOKER_COLOR"),
      activeSuit: null,
      activeColor: "red",
      attackStack: 7,
    }),
    false
  );
  const blockedRes = dispatchAction(atkState, {
    type: "playCard",
    seatId: 0,
    cardId: "joker_bw",
  });
  assert.equal(blockedRes.ok, false);

  // (b) Normal turn (attackStack === 0): COLOR Joker is allowed on top of BW Joker even when activeColor is black
  const normalState = createInitialState();
  normalState.phase = PHASES.PLAYING;
  normalState.activeSeats = [0, 1];
  normalState.turnIndex = 0;
  normalState.discardPile = [makeCard("spades", "5"), makeCard(null, "JOKER_BW")];
  normalState.activeSuit = null;
  normalState.activeColor = "black";
  normalState.attackStack = 0;
  normalState.seats[0].hand = [makeCard(null, "JOKER_COLOR"), makeCard("clubs", "9")];
  normalState.seats[1].hand = [makeCard("clubs", "10"), makeCard("hearts", "10")];

  assert.equal(
    canPlayCard(makeCard(null, "JOKER_COLOR"), {
      topCard: makeCard(null, "JOKER_BW"),
      activeSuit: null,
      activeColor: "black",
      attackStack: 0,
    }),
    true
  );
  const allowedRes = dispatchAction(normalState, {
    type: "playCard",
    seatId: 0,
    cardId: "joker_color",
  });
  assert.equal(allowedRes.ok, true);
  assert.equal(allowedRes.state.attackStack, 7);
  assert.equal(allowedRes.state.activeColor, "black");
});

test("joker combo (BW + COLOR) deals +12 damage, preserves activeColor, and rejects joker+normal mix", () => {
  // 1. BW -> COLOR on black suit
  let blackState = createInitialState();
  blackState.phase = PHASES.PLAYING;
  blackState.activeSeats = [0, 1];
  blackState.turnIndex = 0;
  blackState.discardPile = [makeCard("spades", "5")];
  blackState.activeSuit = "spades";
  blackState.activeColor = "black";
  blackState.seats[0].hand = [
    makeCard(null, "JOKER_BW"),
    makeCard(null, "JOKER_COLOR"),
    makeCard("clubs", "9"),
  ];
  blackState.seats[1].hand = [makeCard("spades", "9"), makeCard("hearts", "9")];

  // One Card pre-call should recognize 3 cards -> 2-joker combo -> 1 card left
  const view0 = getPlayerView(blackState, 0);
  assert.equal(view0.oneCardActionMode, "self_pre");
  const called = dispatchAction(blackState, { type: "callOneCard", seatId: 0 });
  assert.equal(called.ok, true);

  // Reject mixing joker with normal card
  const mixedRes = dispatchAction(called.state, {
    type: "playCards",
    seatId: 0,
    cardIds: ["joker_bw", "clubs_9"],
  });
  assert.equal(mixedRes.ok, false);

  // Allow BW + COLOR combo -> +5 + +7 = +12 attack stack, preserves black activeColor
  const bwColorRes = dispatchAction(called.state, {
    type: "playCards",
    seatId: 0,
    cardIds: ["joker_bw", "joker_color"],
  });
  assert.equal(bwColorRes.ok, true);
  assert.equal(bwColorRes.state.attackStack, 12);
  assert.equal(bwColorRes.state.activeSuit, null);
  assert.equal(bwColorRes.state.activeColor, "black");
  assert.equal(bwColorRes.state.seats[0].hand.length, 1);

  // 2. COLOR -> BW on red suit
  let redState = createInitialState();
  redState.phase = PHASES.PLAYING;
  redState.activeSeats = [0, 1];
  redState.turnIndex = 0;
  redState.discardPile = [makeCard("hearts", "5")];
  redState.activeSuit = "hearts";
  redState.activeColor = "red";
  redState.seats[0].hand = [
    makeCard(null, "JOKER_COLOR"),
    makeCard(null, "JOKER_BW"),
    makeCard("hearts", "9"),
    makeCard("diamonds", "8"),
  ];
  const colorBwRes = dispatchAction(redState, {
    type: "playCards",
    seatId: 0,
    cardIds: ["joker_color", "joker_bw"],
  });
  assert.equal(colorBwRes.ok, true);
  assert.equal(colorBwRes.state.attackStack, 12);
  assert.equal(colorBwRes.state.activeSuit, null);
  assert.equal(colorBwRes.state.activeColor, "red");
});

test("A + A stacking, matching-color joker counter on A, and mismatched joker rejection", () => {
  let state = createInitialState();
  state.phase = PHASES.PLAYING;
  state.activeSeats = [0, 1, 2];
  state.turnIndex = 0;
  state.discardPile = [makeCard("spades", "5")];
  state.activeSuit = "spades";
  state.activeColor = "black";
  state.seats[0].hand = [makeCard("spades", "A"), makeCard("clubs", "9")];
  state.seats[1].hand = [makeCard("hearts", "A"), makeCard(null, "JOKER_COLOR")];
  state.seats[2].hand = [makeCard(null, "JOKER_COLOR"), makeCard(null, "JOKER_BW")];

  // Seat 0: spades A (+3)
  let res = dispatchAction(state, { type: "playCard", seatId: 0, cardId: "spades_A" });
  assert.equal(res.ok, true);
  assert.equal(res.state.attackStack, 3);

  // Seat 1 cannot counter black A with COLOR joker
  const badJoker = dispatchAction(res.state, { type: "playCard", seatId: 1, cardId: "joker_color" });
  assert.equal(badJoker.ok, false);

  // Seat 1 counters with hearts A -> 3 + 3 = 6, activeColor shifts to "red"
  res = dispatchAction(res.state, { type: "playCard", seatId: 1, cardId: "hearts_A" });
  assert.equal(res.ok, true);
  assert.equal(res.state.attackStack, 6);
  assert.equal(res.state.activeColor, "red");

  // Seat 2 cannot counter red A with BW joker
  const badBw = dispatchAction(res.state, { type: "playCard", seatId: 2, cardId: "joker_bw" });
  assert.equal(badBw.ok, false);

  // Seat 2 counters red A with COLOR joker -> 6 + 7 = 13
  res = dispatchAction(res.state, { type: "playCard", seatId: 2, cardId: "joker_color" });
  assert.equal(res.ok, true);
  assert.equal(res.state.attackStack, 13);
});

test("same-suit 2 shield defense (replaces old 3 shield) and draw immediately ends turn", () => {
  let state = createInitialState();
  state.phase = PHASES.PLAYING;
  state.activeSeats = [0, 1];
  state.turnIndex = 0;
  state.discardPile = [makeCard("spades", "A")];
  state.activeSuit = "spades";
  state.activeColor = "black";
  state.attackStack = 3;
  state.seats[0].hand = [
    makeCard("spades", "2"),
    makeCard("hearts", "2"),
    makeCard("spades", "3"),
    makeCard("clubs", "8"),
  ];
  state.seats[1].hand = [makeCard("clubs", "9"), makeCard("diamonds", "9")];

  // Wrong-suit 2 rejected
  assert.equal(dispatchAction(state, { type: "playCard", seatId: 0, cardId: "hearts_2" }).ok, false);
  // Old shield rank 3 rejected
  assert.equal(dispatchAction(state, { type: "playCard", seatId: 0, cardId: "spades_3" }).ok, false);
  // Same-suit 2 cancels attack stack and passes turn
  const shieldRes = dispatchAction(state, { type: "playCard", seatId: 0, cardId: "spades_2" });
  assert.equal(shieldRes.ok, true);
  assert.equal(shieldRes.state.attackStack, 0);
  assert.equal(shieldRes.state.activeSuit, "spades");
  assert.equal(shieldRes.state.activeColor, "black");
  assert.equal(shieldRes.state.turnIndex, 1);

  // Normal 1-card draw ends turn immediately
  state.attackStack = 0;
  state.drawPile = [makeCard("spades", "9")];
  const drawRes = dispatchAction(state, { type: "drawCard", seatId: 0 });
  assert.equal(drawRes.ok, true);
  assert.equal(drawRes.state.seats[0].hand.length, 5);
  assert.equal(drawRes.state.turnIndex, 1);
});

test("same-rank combo (연타) for normal, A attack, 2 shield, and invalid combo rejection", () => {
  let state = createInitialState();
  state.phase = PHASES.PLAYING;
  state.activeSeats = [0, 1, 2, 3];
  state.turnIndex = 0;
  state.discardPile = [makeCard("spades", "5")];
  state.activeSuit = "spades";
  state.activeColor = "black";
  state.seats[0].hand = [
    makeCard("spades", "8"),
    makeCard("hearts", "8"),
    makeCard("diamonds", "8"),
    makeCard("clubs", "9"),
  ];
  state.seats[1].hand = [makeCard("diamonds", "A"), makeCard("clubs", "A"), makeCard("hearts", "4")];
  state.seats[2].hand = [makeCard("clubs", "2"), makeCard("hearts", "2"), makeCard("hearts", "5")];

  // Mixed rank rejected
  assert.equal(
    dispatchAction(state, { type: "playCard", seatId: 0, cardIds: ["spades_8", "clubs_9"] }).ok,
    false
  );
  // Invalid first card rejected
  assert.equal(
    dispatchAction(state, { type: "playCard", seatId: 0, cardIds: ["hearts_8", "spades_8"] }).ok,
    false
  );

  // Valid 3-card combo 8S + 8H + 8D -> top is 8D, suit diamonds, color red
  let res = dispatchAction(state, {
    type: "playCard",
    seatId: 0,
    cardIds: ["spades_8", "hearts_8", "diamonds_8"],
  });
  assert.equal(res.ok, true);
  assert.equal(res.state.activeSuit, "diamonds");
  assert.equal(res.state.activeColor, "red");
  assert.equal(res.state.turnIndex, 1);
  assert.equal(res.state.seats[0].oneCardVulnerable, true); // 4 - 3 = 1 card left!

  // Seat 1 plays 2-card A combo (diamonds_A + clubs_A) -> +6 attack, suit clubs
  res = dispatchAction(res.state, {
    type: "playCard",
    seatId: 1,
    cardIds: ["diamonds_A", "clubs_A"],
  });
  assert.equal(res.ok, true);
  assert.equal(res.state.attackStack, 6);
  assert.equal(res.state.activeSuit, "clubs");
  assert.equal(res.state.activeColor, "black");
  assert.equal(res.state.turnIndex, 2);

  // Seat 2 defends with 2-card shield combo (clubs_2 + hearts_2) -> cancels +6, suit hearts, color red
  res = dispatchAction(res.state, {
    type: "playCard",
    seatId: 2,
    cardIds: ["clubs_2", "hearts_2"],
  });
  assert.equal(res.ok, true);
  assert.equal(res.state.attackStack, 0);
  assert.equal(res.state.activeSuit, "hearts");
  assert.equal(res.state.activeColor, "red");
  assert.equal(res.state.turnIndex, 3);
});

test("wild 7 suit selection updates activeColor and winning with 7 directly settles", () => {
  let state = createInitialState();
  state.phase = PHASES.PLAYING;
  state.activeSeats = [0, 1];
  state.discardPile = [makeCard("spades", "5")];
  state.activeSuit = "spades";
  state.activeColor = "black";
  state.seats[0].hand = [makeCard("spades", "7"), makeCard("clubs", "9")];
  state.seats[1].hand = [makeCard("diamonds", "9"), makeCard("clubs", "4")];

  let res = dispatchAction(state, { type: "playCard", seatId: 0, cardId: "spades_7" });
  assert.equal(res.ok, true);
  assert.equal(res.state.phase, PHASES.AWAITING_SUIT);

  res = dispatchAction(res.state, { type: "selectSuit", seatId: 0, suit: "diamonds" });
  assert.equal(res.ok, true);
  assert.equal(res.state.activeSuit, "diamonds");
  assert.equal(res.state.activeColor, getSuitColor("diamonds"));
  assert.equal(res.state.turnIndex, 1);

  state.seats[0].hand = [makeCard("spades", "7")];
  state.seats[0].oneCardCalled = true;
  state.turnIndex = 0;
  res = dispatchAction(state, { type: "playCard", seatId: 0, cardId: "spades_7" });
  assert.equal(res.ok, true);
  assert.equal(res.state.phase, PHASES.ROUND_OVER);
  assert.equal(res.state.lastRoundSummary.winnerSeatId, 0);
});

test("One Card pre-call (including combo down to 1), rescue, catch, and missed-call block", () => {
  let state = createInitialState();
  state.phase = PHASES.PLAYING;
  state.activeSeats = [0, 1];
  state.discardPile = [makeCard("spades", "5")];
  state.activeSuit = "spades";
  state.activeColor = "black";
  state.drawPile = [makeCard("clubs", "4"), makeCard("clubs", "6"), makeCard("clubs", "8")];
  state.seats[0].hand = [makeCard("spades", "8"), makeCard("spades", "9")];
  state.seats[1].hand = [makeCard("spades", "4"), makeCard("hearts", "4")];

  let res = dispatchAction(state, { type: "callOneCard", seatId: 0 });
  assert.equal(res.ok, true);
  assert.equal(res.state.seats[0].oneCardCalled, true);

  res = dispatchAction(res.state, { type: "playCard", seatId: 0, cardId: "spades_8" });
  assert.equal(res.ok, true);
  assert.equal(res.state.seats[0].oneCardVulnerable, false);

  // Combo pre-call: 3 cards with a pair can pre-call One Card and combo down to 1 safely
  let comboPre = createInitialState();
  comboPre.phase = PHASES.PLAYING;
  comboPre.activeSeats = [0, 1];
  comboPre.turnIndex = 0;
  comboPre.discardPile = [makeCard("spades", "5")];
  comboPre.activeSuit = "spades";
  comboPre.activeColor = "black";
  comboPre.seats[0].hand = [makeCard("spades", "8"), makeCard("hearts", "8"), makeCard("clubs", "9")];
  comboPre.seats[1].hand = [makeCard("diamonds", "9"), makeCard("hearts", "4")];
  let comboRes = dispatchAction(comboPre, { type: "callOneCard", seatId: 0 });
  assert.equal(comboRes.ok, true);
  comboRes = dispatchAction(comboRes.state, { type: "playCard", seatId: 0, cardIds: ["spades_8", "hearts_8"] });
  assert.equal(comboRes.ok, true);
  assert.equal(comboRes.state.seats[0].hand.length, 1);
  assert.equal(comboRes.state.seats[0].oneCardVulnerable, false);

  // Missed-call -> opponent catch
  state.seats[0].oneCardCalled = false;
  state.seats[0].oneCardVulnerable = false;
  state.seats[0].hand = [makeCard("spades", "8"), makeCard("spades", "9")];
  state.turnIndex = 0;

  res = dispatchAction(state, { type: "playCard", seatId: 0, cardId: "spades_8" });
  assert.equal(res.ok, true);
  assert.equal(res.state.seats[0].oneCardVulnerable, true);

  const catchRes = dispatchAction(res.state, { type: "callOneCard", seatId: 1 });
  assert.equal(catchRes.ok, true);
  assert.equal(catchRes.state.seats[0].hand.length, 2);
  assert.equal(catchRes.state.seats[0].oneCardVulnerable, false);

  // Solo missed-call block
  let solo = createInitialState({}, [
    { id: 0, name: "Solo", controller: "human" },
    { id: 1, name: "E1", controller: "empty" },
    { id: 2, name: "E2", controller: "empty" },
    { id: 3, name: "E3", controller: "empty" },
  ]);
  solo = dispatchAction(solo, { type: "startRound" }, { rng: makeSeededRng(3) }).state;
  solo.discardPile = [makeCard("spades", "5")];
  solo.activeSuit = "spades";
  solo.activeColor = "black";
  solo.seats[0].hand = [makeCard("spades", "9")];
  solo.seats[0].oneCardVulnerable = true;
  solo.seats[0].oneCardCalled = false;
  const blocked = dispatchAction(solo, { type: "playCard", seatId: 0, cardId: "spades_9" });
  assert.equal(blocked.ok, true);
  assert.equal(blocked.state.phase, PHASES.PLAYING);
  assert.equal(blocked.state.seats[0].hand.length, 2);
  assert.equal(blocked.state.seats[0].oneCardVulnerable, false);
});

test("One Card pre-call requires a legally playable card/combo (prevents AI callOneCard then draw)", () => {
  // 2 unplayable cards -> disabled button & rejected action & AI draws directly
  let state = createInitialState();
  state.phase = PHASES.PLAYING;
  state.activeSeats = [0, 1];
  state.turnIndex = 0;
  state.discardPile = [makeCard("spades", "5")];
  state.activeSuit = "spades";
  state.activeColor = "black";
  state.attackStack = 0;
  state.seats[0].hand = [makeCard("hearts", "9"), makeCard("diamonds", "10")];
  state.seats[1].hand = [makeCard("clubs", "4"), makeCard("clubs", "6")];

  const unplayableView = getPlayerView(state, 0);
  assert.equal(unplayableView.oneCardActionMode, null);
  assert.equal(unplayableView.canCallOneCard, false);
  assert.equal(dispatchAction(state, { type: "callOneCard", seatId: 0 }).ok, false);
  const aiAction = decideAiAction(unplayableView, { rng: () => 0.1 });
  assert.deepEqual(aiAction, { type: "drawCard", seatId: 0 });

  // 2 cards WITH a playable card -> enabled
  state.seats[0].hand = [makeCard("spades", "9"), makeCard("diamonds", "10")];
  const playableView = getPlayerView(state, 0);
  assert.equal(playableView.oneCardActionMode, "self_pre");
  assert.equal(playableView.canCallOneCard, true);
  assert.equal(dispatchAction(state, { type: "callOneCard", seatId: 0 }).ok, true);

  // 3 cards with an UNPLAYABLE pair -> disabled
  state.seats[0].hand = [makeCard("hearts", "8"), makeCard("diamonds", "8"), makeCard("clubs", "9")];
  const badPairView = getPlayerView(state, 0);
  assert.equal(badPairView.oneCardActionMode, null);
  assert.equal(badPairView.canCallOneCard, false);
  assert.equal(dispatchAction(state, { type: "callOneCard", seatId: 0 }).ok, false);

  // 3 cards with a PLAYABLE pair -> enabled
  state.seats[0].hand = [makeCard("spades", "8"), makeCard("hearts", "8"), makeCard("clubs", "9")];
  const goodPairView = getPlayerView(state, 0);
  assert.equal(goodPairView.oneCardActionMode, "self_pre");
  assert.equal(goodPairView.canCallOneCard, true);
  assert.equal(dispatchAction(state, { type: "callOneCard", seatId: 0 }).ok, true);
});

test("chip decomposition, winner-take-all pot settlement, bankruptcy game-over/reset, and solo settlement ledger invariants", () => {
  assert.deepEqual(decomposeChips(687), [
    { value: 500, name: "purple", label: "500", count: 1 },
    { value: 100, name: "black", label: "100", count: 1 },
    { value: 25, name: "green", label: "25", count: 3 },
    { value: 5, name: "red", label: "5", count: 2 },
    { value: 1, name: "white", label: "1", count: 2 },
  ]);

  let state = createInitialState(
    { startingChips: 100, roundStake: 25 },
    [
      { id: 0, name: "A", controller: "human" },
      { id: 1, name: "B", controller: "ai" },
      { id: 2, name: "E2", controller: "empty" },
      { id: 3, name: "E3", controller: "empty" },
    ]
  );
  const initialChips = state.seats.map((s) => s.chips);
  state.seats[1].chips = 30;
  const initialWithAdjust = initialChips.slice();
  initialWithAdjust[1] = 30;

  state = dispatchAction(state, { type: "startRound" }, { rng: makeSeededRng(10) }).state;
  assert.equal(state.pot, 50);
  assert.equal(state.seats[0].chips, 75);
  assert.equal(state.seats[1].chips, 5);
  state.discardPile = [makeCard("spades", "5")];
  state.activeSuit = "spades";
  state.activeColor = "black";
  state.turnIndex = 0;
  state.seats[0].hand = [makeCard("spades", "9")];
  state.seats[0].oneCardCalled = true;
  state.seats[1].hand = [
    makeCard("hearts", "4"),
    makeCard("hearts", "5"),
    makeCard("hearts", "6"),
    makeCard("hearts", "8"),
  ];

  // Winner takes the entire pot (50); loser keeps remaining 5 (< roundStake 25) -> game over (last_survivor)
  let res = dispatchAction(state, { type: "playCard", seatId: 0, cardId: "spades_9" });
  assert.equal(res.ok, true);
  assert.equal(res.state.seats[0].chips, 125);
  assert.equal(res.state.seats[1].chips, 5);
  assert.equal(res.state.seats[1].busted, true);
  assert.equal(res.state.lastRoundSummary.potAwarded, 50);
  assert.equal(res.state.lastRoundSummary.penalties.length, 0);
  assert.equal(res.state.lastRoundSummary.isGameOver, true);
  assert.equal(res.state.lastRoundSummary.gameOverReason, "last_survivor");
  assertLedgerInvariant(res.state, initialWithAdjust);

  // Starting another round after game over is blocked
  const blockedStart = dispatchAction(res.state, { type: "startRound" }, { rng: makeSeededRng(13) });
  assert.equal(blockedStart.ok, false);

  // configureTable with resetChips cleanly resets for a new game
  const resetRes = dispatchAction(res.state, { type: "configureTable", resetChips: true });
  assert.equal(resetRes.ok, true);
  assert.equal(resetRes.state.phase, PHASES.LOBBY);
  assert.equal(resetRes.state.roundNumber, 0);
  assert.equal(resetRes.state.seats[0].chips, 100);
  assert.equal(resetRes.state.seats[1].chips, 100);
  assert.equal(resetRes.state.seats[1].busted, false);
  assert.equal(resetRes.state.lastRoundSummary, null);

  const newGameStart = dispatchAction(resetRes.state, { type: "startRound" }, { rng: makeSeededRng(14) });
  assert.equal(newGameStart.ok, true);
  assert.deepEqual(newGameStart.state.activeSeats, [0, 1]);

  let solo = createInitialState(
    { startingChips: 100, roundStake: 25, soloClearBonusMultiplier: 1 },
    [
      { id: 0, name: "Solo", controller: "human" },
      { id: 1, name: "E1", controller: "empty" },
      { id: 2, name: "E2", controller: "empty" },
      { id: 3, name: "E3", controller: "empty" },
    ]
  );
  const soloInit = solo.seats.map((s) => s.chips);
  solo = dispatchAction(solo, { type: "startRound" }, { rng: makeSeededRng(11) }).state;
  solo.discardPile = [makeCard("clubs", "5")];
  solo.activeSuit = "clubs";
  solo.activeColor = "black";
  solo.seats[0].hand = [makeCard("clubs", "9")];
  solo.seats[0].oneCardCalled = true;
  const soloClear = dispatchAction(solo, { type: "playCard", seatId: 0, cardId: "clubs_9" });
  assert.equal(soloClear.state.seats[0].chips, 125);
  assertLedgerInvariant(soloClear.state, soloInit);

  let solo2 = dispatchAction(soloClear.state, { type: "startRound" }, { rng: makeSeededRng(12) }).state;
  const soloForfeit = dispatchAction(solo2, { type: "forfeitRound", seatId: 0 });
  assert.equal(soloForfeit.state.seats[0].chips, 100);
  assert.equal(soloForfeit.state.lastRoundSummary.forfeitedPot, 25);
  assertLedgerInvariant(soloForfeit.state, soloInit);
});

test("3-player bust turns busted human into spectator who sees all remaining hands", () => {
  let state = createInitialState(
    { startingChips: 100, roundStake: 25 },
    [
      { id: 0, name: "Human", controller: "human" },
      { id: 1, name: "AI-1", controller: "ai" },
      { id: 2, name: "AI-2", controller: "ai" },
      { id: 3, name: "Empty", controller: "empty" },
    ]
  );
  state.seats[0].chips = 25; // exact roundStake -> 0 after round starts

  state = dispatchAction(state, { type: "startRound" }, { rng: makeSeededRng(77) }).state;
  assert.equal(state.seats[0].chips, 0);
  state.discardPile = [makeCard("spades", "5")];
  state.activeSuit = "spades";
  state.activeColor = "black";
  state.turnIndex = 1;
  state.seats[1].hand = [makeCard("spades", "9")];
  state.seats[1].oneCardCalled = true;

  // Seat 1 wins; seat 0 busts (0 < 25), seats 1 and 2 remain -> NOT game over
  const roundEnd = dispatchAction(state, { type: "playCard", seatId: 1, cardId: "spades_9" });
  assert.equal(roundEnd.ok, true);
  assert.equal(roundEnd.state.seats[0].busted, true);
  assert.equal(roundEnd.state.lastRoundSummary.isGameOver, false);

  // Next round starts with only seats [1, 2]; seat 0 is excluded as spectator
  const nextRound = dispatchAction(roundEnd.state, { type: "startRound" }, { rng: makeSeededRng(78) });
  assert.equal(nextRound.ok, true);
  assert.deepEqual(nextRound.state.activeSeats, [1, 2]);
  assert.equal(nextRound.state.seats[0].hand.length, 0);

  // Spectator view (seat 0) sees all remaining players' hands
  const specView = getPlayerView(nextRound.state, 0);
  assert.equal(specView.isSpectator, true);
  assert.ok(Array.isArray(specView.seats[1].hand) && specView.seats[1].hand.length > 0);
  assert.ok(Array.isArray(specView.seats[2].hand) && specView.seats[2].hand.length > 0);

  // Active player view (seat 1) still cannot see seat 2's hand
  const activeView = getPlayerView(nextRound.state, 1);
  assert.equal(activeView.isSpectator, false);
  assert.ok(Array.isArray(activeView.seats[1].hand));
  assert.equal(activeView.seats[2].hand, null);
});

test("AI player consumes only sanitized getPlayerView and finishes full rounds for 1, 2, 3, and 4 seats", () => {
  for (const seatCount of [1, 2, 3, 4]) {
    const presets = [0, 1, 2, 3].map((id) => ({
      id,
      name: `AI-${id + 1}`,
      controller: id < seatCount ? "ai" : "empty",
    }));
    const rng = makeSeededRng(2000 + seatCount * 53);
    let state = createInitialState({ startingChips: 500, roundStake: 25 }, presets);
    const initialChips = state.seats.map((s) => s.chips);

    for (let round = 0; round < 3; round += 1) {
      let res = dispatchAction(state, { type: "startRound" }, { rng });
      assert.equal(res.ok, true);
      state = res.state;

      let steps = 0;
      const skippedPre = new Set();
      while (state.phase !== PHASES.ROUND_OVER && steps < 400) {
        steps += 1;
        const actorId =
          state.phase === PHASES.AWAITING_SUIT
            ? state.pendingSuitSeatId
            : state.activeSeats[state.turnIndex];
        const view = getPlayerView(state, actorId);

        for (const seatView of view.seats) {
          if (seatView.id !== actorId) {
            assert.equal(seatView.hand, null);
          }
        }
        assert.equal("drawPile" in view, false);

        const preKey = `${state.roundNumber}:${state.turnIndex}:${actorId}:${state.seats[actorId].hand.length}`;
        const action = decideAiAction(view, {
          rng,
          skipPreCall: skippedPre.has(preKey),
        });
        assert.ok(action, `AI returned null action at step ${steps} for ${seatCount} seats`);
        if (view.oneCardActionMode === "self_pre" && action.type !== "callOneCard") {
          skippedPre.add(preKey);
        }

        const stepRes = dispatchAction(state, action, { rng });
        assert.equal(stepRes.ok, true, `AI emitted invalid action: ${JSON.stringify(action)} -> ${stepRes.error}`);
        state = stepRes.state;
      }

      assert.equal(state.phase, PHASES.ROUND_OVER, `Round did not finish within 400 steps for ${seatCount} seats`);
      assertLedgerInvariant(state, initialChips);

      if (state.lastRoundSummary?.isGameOver) {
        break;
      }
    }
  }
});
