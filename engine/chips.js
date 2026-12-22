import { CHIP_DENOMINATIONS, PHASES } from "./constants.js";

export function decomposeChips(amount) {
  let remaining = Math.max(0, Math.floor(Number(amount) || 0));
  const result = [];
  for (const denom of CHIP_DENOMINATIONS) {
    if (remaining >= denom.value) {
      const count = Math.floor(remaining / denom.value);
      remaining -= count * denom.value;
      result.push({
        value: denom.value,
        name: denom.name,
        label: denom.label,
        count,
      });
    }
  }
  return result;
}

export function appendLedger(state, entry, now = Date.now) {
  const record = {
    id: state.ledger.length + 1,
    round: state.roundNumber,
    type: entry.type,
    seatId: entry.seatId,
    counterparty: entry.counterparty,
    delta: entry.delta,
    amount: entry.amount ?? Math.abs(entry.delta),
    balanceAfter: entry.balanceAfter,
    meta: entry.meta || {},
    timestamp: typeof now === "function" ? now() : now,
  };
  state.ledger.push(record);
  return record;
}

export function settleRound(state, { winnerSeatId, reason, now = Date.now }) {
  const activeIds = state.activeSeats.slice();
  const isSolo = activeIds.length === 1;
  const potAtStart = state.pot;
  const penalties = [];
  const ledgerEntries = [];
  let potAwarded = 0;
  let clearBonus = 0;
  let forfeitedPot = 0;

  if (isSolo) {
    const soloSeat = state.seats[activeIds[0]];
    if (winnerSeatId !== null && winnerSeatId === soloSeat.id) {
      soloSeat.chips += potAtStart;
      potAwarded = potAtStart;
      state.pot = 0;
      ledgerEntries.push(
        appendLedger(
          state,
          {
            type: "payout",
            seatId: soloSeat.id,
            counterparty: "pot",
            delta: potAtStart,
            amount: potAtStart,
            balanceAfter: soloSeat.chips,
            meta: { reason: "솔로 클리어 팟 회수" },
          },
          now
        )
      );

      clearBonus = Math.round(state.config.roundStake * state.config.soloClearBonusMultiplier);
      if (clearBonus > 0) {
        soloSeat.chips += clearBonus;
        ledgerEntries.push(
          appendLedger(
            state,
            {
              type: "payout",
              seatId: soloSeat.id,
              counterparty: "house",
              delta: clearBonus,
              amount: clearBonus,
              balanceAfter: soloSeat.chips,
              meta: { reason: "솔로 클리어 보너스" },
            },
            now
          )
        );
      }
      soloSeat.stats.wins += 1;
    } else {
      forfeitedPot = potAtStart;
      state.pot = 0;
      ledgerEntries.push(
        appendLedger(
          state,
          {
            type: "penalty",
            seatId: soloSeat.id,
            counterparty: "house",
            delta: 0,
            amount: forfeitedPot,
            balanceAfter: soloSeat.chips,
            meta: { reason: "판돈 소멸", cause: reason },
          },
          now
        )
      );
    }
    soloSeat.busted = soloSeat.chips < state.config.roundStake;
  } else {
    const winner = winnerSeatId !== null ? state.seats[winnerSeatId] : null;
    if (winner) {
      if (potAtStart > 0) {
        winner.chips += potAtStart;
        potAwarded = potAtStart;
        state.pot = 0;
        ledgerEntries.push(
          appendLedger(
            state,
            {
              type: "payout",
              seatId: winner.id,
              counterparty: "pot",
              delta: potAtStart,
              amount: potAtStart,
              balanceAfter: winner.chips,
              meta: { reason: "라운드 우승 팟 독식" },
            },
            now
          )
        );
      } else {
        state.pot = 0;
      }

      winner.stats.wins += 1;
    }

    for (const id of activeIds) {
      const seat = state.seats[id];
      seat.busted = seat.chips < state.config.roundStake;
    }
  }

  const bustedSeatIds = activeIds.filter((id) => state.seats[id].busted);
  const nonEmpty = state.seats.filter((s) => s.effectiveController !== "empty");
  const eligible = nonEmpty.filter((s) => s.chips >= state.config.roundStake);
  const isGameOver = eligible.length === 0 || (!isSolo && eligible.length <= 1);
  const gameOverReason =
    eligible.length === 0
      ? "all_busted"
      : !isSolo && eligible.length <= 1
      ? "last_survivor"
      : null;

  const seatSnapshots = activeIds.map((id) => {
    const s = state.seats[id];
    return {
      seatId: s.id,
      name: s.name,
      effectiveController: s.effectiveController,
      cardCount: s.hand.length,
      chips: s.chips,
      totalBuyIn: s.totalBuyIn,
      netProfit: s.chips - s.totalBuyIn,
      busted: s.busted,
      isWinner: winnerSeatId === s.id,
    };
  });

  state.phase = PHASES.ROUND_OVER;
  state.pendingSuitSeatId = null;
  state.attackStack = 0;

  const summary = {
    round: state.roundNumber,
    winnerSeatId,
    winnerName: winnerSeatId !== null ? state.seats[winnerSeatId].name : null,
    reason,
    isSolo,
    isGameOver,
    gameOverReason,
    potAwarded,
    clearBonus,
    forfeitedPot,
    penalties,
    seatSnapshots,
    bustedSeatIds,
    ledgerCount: ledgerEntries.length,
  };

  state.lastRoundSummary = summary;
  return { summary, ledgerEntries };
}
