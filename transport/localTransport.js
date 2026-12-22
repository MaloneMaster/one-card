import { PHASES, createInitialState, dispatchAction, getPlayerView } from "../engine/index.js";
import { decideAiAction } from "../ai/aiPlayer.js";

export function createLocalTransport(options = {}) {
  const rng = options.rng || Math.random;
  const now = options.now || Date.now;
  const aiThinkMinMs = options.aiThinkMinMs ?? 1100;
  const aiThinkMaxMs = options.aiThinkMaxMs ?? 1600;
  const aiDrawThinkMs = options.aiDrawThinkMs ?? 950;
  const aiDeckHighlightMs = options.aiDeckHighlightMs ?? 320;
  const aiCatchDelayMs = options.aiCatchDelayMs ?? 1600;
  const enableAiTimers = options.enableAiTimers ?? true;
  const onAiPreDraw = options.onAiPreDraw || (() => {});

  let speedMultiplier = options.speedMultiplier ?? 1.0;
  let playbackBusy = false;
  let state = createInitialState(options.config, options.seats, { rng, now });
  const listeners = new Set();
  const skippedPreCallKeys = new Set();
  const skippedCatchKeys = new Set();
  let turnTimer = null;
  let preDrawTimer = null;
  let catchTimer = null;

  function scaledMs(baseMs) {
    return Math.max(40, Math.round(baseMs * speedMultiplier));
  }

  function clearTimers() {
    if (turnTimer !== null) {
      clearTimeout(turnTimer);
      turnTimer = null;
    }
    if (preDrawTimer !== null) {
      clearTimeout(preDrawTimer);
      preDrawTimer = null;
    }
    if (catchTimer !== null) {
      clearTimeout(catchTimer);
      catchTimer = null;
    }
  }

  function notify(events = [], lastAction = null) {
    for (const listener of listeners) {
      listener({ events, lastAction });
    }
  }

  function scheduleAi() {
    clearTimers();
    if (!enableAiTimers || playbackBusy) return;

    // 1. Check if any AI wants to catch a vulnerable opponent
    if (state.phase === PHASES.PLAYING) {
      const vulnerableIds = state.activeSeats.filter(
        (id) => state.seats[id].oneCardVulnerable
      );
      if (vulnerableIds.length > 0) {
        const aiCatchers = state.activeSeats.filter(
          (id) =>
            state.seats[id].effectiveController === "ai" &&
            !vulnerableIds.includes(id)
        );
        if (aiCatchers.length > 0) {
          const catcherId = aiCatchers[0];
          const targetId = vulnerableIds[0];
          const catchKey = `${state.roundNumber}:${state.eventLog.length}:${catcherId}:${targetId}`;
          if (!skippedCatchKeys.has(catchKey)) {
            catchTimer = setTimeout(() => {
              catchTimer = null;
              if (playbackBusy || state.phase !== PHASES.PLAYING) return;
              if (!state.seats[targetId]?.oneCardVulnerable) return;
              if (rng() < 0.75) {
                dispatch({ type: "callOneCard", seatId: catcherId, targetSeatId: targetId });
              } else {
                skippedCatchKeys.add(catchKey);
              }
            }, scaledMs(aiCatchDelayMs));
          }
        }
      }
    }

    // 2. Check if active actor is AI
    let actorSeatId = null;
    if (state.phase === PHASES.AWAITING_SUIT) {
      actorSeatId = state.pendingSuitSeatId;
    } else if (state.phase === PHASES.PLAYING) {
      actorSeatId = state.activeSeats[state.turnIndex] ?? null;
    }

    if (actorSeatId === null) return;
    const actorSeat = state.seats[actorSeatId];
    if (!actorSeat || actorSeat.effectiveController !== "ai") return;

    // Compute think delay upfront (guaranteed >= 950ms on draw, 1100..1600ms on normal play)
    const previewView = getPlayerView(state, actorSeatId);
    const previewAction = decideAiAction(previewView, {
      rng: () => 0.5,
      skipPreCall: true,
      skipCatch: true,
    });
    const isDrawDecision = previewAction && previewAction.type === "drawCard";
    const span = Math.max(0, aiThinkMaxMs - aiThinkMinMs);
    const baseDelay = isDrawDecision
      ? Math.max(aiDrawThinkMs, aiThinkMinMs)
      : aiThinkMinMs + Math.floor(rng() * (span + 1));

    turnTimer = setTimeout(() => {
      turnTimer = null;
      if (playbackBusy) return;

      const view = getPlayerView(state, actorSeatId);
      const preCallKey = `${state.roundNumber}:${state.turnIndex}:${actorSeatId}:${actorSeat.hand.length}`;
      const skipPreCall = skippedPreCallKeys.has(preCallKey);
      const action = decideAiAction(view, {
        rng,
        skipPreCall,
        skipCatch: true,
      });

      if (!action) return;
      if (view.oneCardActionMode === "self_pre" && action.type !== "callOneCard") {
        skippedPreCallKeys.add(preCallKey);
      }

      if (action.type === "drawCard") {
        onAiPreDraw({
          seatId: actorSeatId,
          active: true,
          isAttack: view.attackStack > 0,
        });
        preDrawTimer = setTimeout(() => {
          preDrawTimer = null;
          onAiPreDraw({ seatId: actorSeatId, active: false, isAttack: false });
          if (playbackBusy) return;
          dispatch(action);
        }, scaledMs(aiDeckHighlightMs));
        return;
      }

      dispatch(action);
    }, scaledMs(baseDelay));
  }

  function setSpeedMultiplier(mult) {
    if (Number.isFinite(mult) && mult > 0) {
      speedMultiplier = mult;
    }
  }

  function setPlaybackBusy(busy) {
    const nextBusy = Boolean(busy);
    if (playbackBusy === nextBusy) return;
    playbackBusy = nextBusy;
    if (playbackBusy) {
      clearTimers();
      onAiPreDraw({ seatId: null, active: false, isAttack: false });
    } else {
      scheduleAi();
    }
  }

  function dispatch(action) {
    const result = dispatchAction(state, action, { rng, now });
    if (!result.ok) {
      return result;
    }
    state = result.state;
    if (action.type === "startRound") {
      skippedPreCallKeys.clear();
      skippedCatchKeys.clear();
    }
    notify(result.events, action);
    if (!playbackBusy) {
      scheduleAi();
    }
    return result;
  }

  function getView(viewerSeatId = null) {
    return getPlayerView(state, viewerSeatId);
  }

  function subscribe(listener) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  function reset(config, seats) {
    clearTimers();
    onAiPreDraw({ seatId: null, active: false, isAttack: false });
    skippedPreCallKeys.clear();
    skippedCatchKeys.clear();
    playbackBusy = false;
    state = createInitialState(config, seats, { rng, now });
    notify([], { type: "reset" });
  }

  function destroy() {
    clearTimers();
    listeners.clear();
  }

  return {
    dispatch,
    getView,
    subscribe,
    setSpeedMultiplier,
    setPlaybackBusy,
    reset,
    destroy,
  };
}
