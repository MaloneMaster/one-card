import { createInitialState } from "../engine/index.js";

const TOKEN_STORAGE_KEY = "onecard_player_token";
const ROOM_STORAGE_KEY = "onecard_room_code";
const NAME_STORAGE_KEY = "onecard_player_name";

function getOrCreatePlayerToken() {
  try {
    let token = localStorage.getItem(TOKEN_STORAGE_KEY);
    if (!token) {
      token =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `tok_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem(TOKEN_STORAGE_KEY, token);
    }
    return token;
  } catch {
    return `tok_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  }
}

export function createSocketTransport(options = {}) {
  const onAiPreDraw = options.onAiPreDraw || (() => {});
  const onActionError = options.onActionError || (() => {});
  const onRoomChange = options.onRoomChange || (() => {});

  const playerToken = getOrCreatePlayerToken();
  let roomCode = null;
  let seatId = null;
  let isHost = true;
  let turnSeq = -1;
  let connected = false;
  let members = [];
  let cachedView = null;
  const fallbackState = createInitialState(options.config, options.seats);
  const listeners = new Set();

  const socket = window.io({
    transports: ["websocket", "polling"],
    reconnection: true,
    reconnectionDelay: 600,
    reconnectionDelayMax: 4000,
  });

  function buildFallbackView() {
    return {
      phase: fallbackState.phase,
      roundNumber: 0,
      config: { ...fallbackState.config },
      seats: fallbackState.seats.map((s) => ({
        ...s,
        netProfit: 0,
        chipBreakdown: [],
        cardCount: 0,
        hand: [],
      })),
      activeSeats: fallbackState.activeSeats.slice(),
      turnIndex: 0,
      currentSeatId: null,
      direction: 1,
      drawPileCount: 0,
      discardCount: 0,
      topCard: null,
      activeSuit: null,
      activeColor: null,
      attackStack: 0,
      pendingSuitSeatId: null,
      pot: 0,
      potBreakdown: [],
      viewerSeatId: 0,
      isSpectator: false,
      isViewerTurn: false,
      playableCardIds: [],
      oneCardActionMode: null,
      canCallOneCard: false,
      catchTargetSeatIds: [],
      ledger: [],
      eventLog: [],
      lastEvent: null,
      lastRoundSummary: null,
    };
  }

  function saveRoomCode(code) {
    roomCode = code || null;
    try {
      if (roomCode) {
        sessionStorage.setItem(ROOM_STORAGE_KEY, roomCode);
        const url = new URL(window.location.href);
        url.searchParams.set("room", roomCode);
        window.history.replaceState({}, "", url.toString());
      } else {
        sessionStorage.removeItem(ROOM_STORAGE_KEY);
      }
    } catch {
      // ignore storage/history errors
    }
  }

  function notify(events = [], lastAction = null) {
    for (const listener of listeners) {
      listener({ events, lastAction });
    }
  }

  function emitRoomMeta() {
    onRoomChange({
      roomCode,
      seatId,
      isHost,
      turnSeq,
      connected,
      members,
    });
  }

  function applySnapshot(payload, events = [], lastAction = null) {
    if (typeof payload.turnSeq === "number" && payload.turnSeq < turnSeq && payload.roomCode === roomCode) {
      return;
    }
    if (payload.roomCode) saveRoomCode(payload.roomCode);
    if (payload.seatId !== undefined) seatId = payload.seatId;
    if (typeof payload.isHost === "boolean") isHost = payload.isHost;
    if (typeof payload.turnSeq === "number") turnSeq = payload.turnSeq;
    if (Array.isArray(payload.members)) members = payload.members;
    if (payload.view) cachedView = payload.view;
    emitRoomMeta();
    notify(events, lastAction);
  }

  socket.on("connect", () => {
    connected = true;
    emitRoomMeta();
    // Auto-rejoin room after reconnect (e.g. iOS Safari background resume)
    if (roomCode) {
      const savedName = (() => {
        try {
          return localStorage.getItem(NAME_STORAGE_KEY) || "You";
        } catch {
          return "You";
        }
      })();
      socket.emit("join_room", { roomCode, playerToken, playerName: savedName }, (res) => {
        if (res?.ok) {
          turnSeq = -1;
          applySnapshot(res, []);
        } else {
          saveRoomCode(null);
          emitRoomMeta();
        }
      });
    }
  });

  socket.on("disconnect", () => {
    connected = false;
    emitRoomMeta();
  });

  socket.on("state_update", (payload) => {
    applySnapshot(payload, payload.events || [], null);
  });

  socket.on("ai_pre_draw", (payload) => {
    onAiPreDraw(payload);
  });

  function createRoom({ playerName, config, seats } = {}) {
    const cleanName = String(playerName || "You").trim().slice(0, 14) || "You";
    try {
      localStorage.setItem(NAME_STORAGE_KEY, cleanName);
    } catch {
      // ignore
    }
    return new Promise((resolve) => {
      socket.emit(
        "create_room",
        { playerName: cleanName, playerToken, config, seats },
        (res) => {
          if (res?.ok) {
            turnSeq = -1;
            applySnapshot(res, []);
          }
          resolve(res || { ok: false, error: "방 생성에 실패했습니다." });
        }
      );
    });
  }

  function joinRoom({ roomCode: targetCode, playerName } = {}) {
    const cleanName = String(playerName || "Player").trim().slice(0, 14) || "Player";
    const cleanCode = String(targetCode || "").trim().toUpperCase();
    try {
      localStorage.setItem(NAME_STORAGE_KEY, cleanName);
    } catch {
      // ignore
    }
    return new Promise((resolve) => {
      socket.emit(
        "join_room",
        { roomCode: cleanCode, playerName: cleanName, playerToken },
        (res) => {
          if (res?.ok) {
            turnSeq = -1;
            applySnapshot(res, []);
          }
          resolve(res || { ok: false, error: "방 입장에 실패했습니다." });
        }
      );
    });
  }

  function dispatch(action) {
    if (!roomCode) {
      return { ok: false, error: "먼저 방을 만들거나 입장해주세요." };
    }
    socket.emit(
      "action",
      { roomCode, playerToken, action, clientTurnSeq: turnSeq },
      (res) => {
        if (res && !res.ok && res.error) {
          onActionError(res.error, action);
        }
      }
    );
    return { ok: true, pending: true };
  }

  function getView(_requestedSeatId = null) {
    return cachedView || buildFallbackView();
  }

  function getRoomInfo() {
    return {
      roomCode,
      seatId,
      isHost,
      turnSeq,
      connected,
      members,
      playerToken,
      isOnline: true,
    };
  }

  function subscribe(listener) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  function setSpeedMultiplier() {}
  function setPlaybackBusy() {}
  function reset() {}

  function destroy() {
    listeners.clear();
    socket.disconnect();
  }

  return {
    dispatch,
    getView,
    subscribe,
    setSpeedMultiplier,
    setPlaybackBusy,
    reset,
    destroy,
    createRoom,
    joinRoom,
    getRoomInfo,
    isOnline: () => true,
  };
}
