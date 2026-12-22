import http from "node:http";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import express from "express";
import { Server } from "socket.io";
import { PHASES, MAX_SEATS, createInitialState, dispatchAction, getPlayerView } from "./engine/index.js";
import { decideAiAction } from "./ai/aiPlayer.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);

const AI_THINK_MIN_MS = 1100;
const AI_THINK_MAX_MS = 1600;
const AI_DRAW_THINK_MS = 950;
const AI_DECK_HIGHLIGHT_MS = 320;
const AI_CATCH_DELAY_MS = 1600;

const ROOM_CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

const app = express();
app.disable("x-powered-by");

app.use((req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

app.get("/health", (_req, res) => {
  res.json({ ok: true, rooms: rooms.size });
});

app.use(express.static(__dirname, { etag: false, lastModified: false }));

const httpServer = http.createServer(app);
const io = new Server(httpServer, {
  cors: { origin: true, credentials: true },
  pingInterval: 10000,
  pingTimeout: 20000,
});

const rooms = new Map();

function generateRoomCode() {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    let code = "";
    for (let i = 0; i < 6; i += 1) {
      code += ROOM_CODE_CHARS[crypto.randomInt(0, ROOM_CODE_CHARS.length)];
    }
    if (!rooms.has(code)) return code;
  }
  return crypto.randomBytes(3).toString("hex").toUpperCase();
}

function sanitizeRoomCode(raw) {
  return String(raw || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 8);
}

function sanitizeName(raw, fallback = "Player") {
  const s = String(raw || "").trim().slice(0, 14);
  return s || fallback;
}

function clearRoomTimers(room) {
  if (room.turnTimer) {
    clearTimeout(room.turnTimer);
    room.turnTimer = null;
  }
  if (room.preDrawTimer) {
    clearTimeout(room.preDrawTimer);
    room.preDrawTimer = null;
  }
  if (room.catchTimer) {
    clearTimeout(room.catchTimer);
    room.catchTimer = null;
  }
}

function broadcastRoomState(room, events = []) {
  for (const member of room.members.values()) {
    if (!member.connected || !member.socketId) continue;
    const sock = io.sockets.sockets.get(member.socketId);
    if (!sock) continue;
    sock.emit("state_update", {
      roomCode: room.code,
      turnSeq: room.turnSeq,
      seatId: member.seatId,
      isHost: member.token === room.hostToken,
      view: getPlayerView(room.state, member.seatId),
      events,
      members: serializeMembers(room),
    });
  }
}

function broadcastAiPreDraw(room, payload) {
  io.to(room.code).emit("ai_pre_draw", payload);
}

function serializeMembers(room) {
  return Array.from(room.members.values()).map((m) => ({
    seatId: m.seatId,
    name: m.name,
    isHost: m.token === room.hostToken,
    connected: m.connected,
  }));
}

function getAssignedSeatIds(room) {
  const assigned = new Set();
  for (const m of room.members.values()) {
    if (m.seatId !== null && m.seatId >= 0 && m.seatId < MAX_SEATS) {
      assigned.add(m.seatId);
    }
  }
  return assigned;
}

function findSeatForNewPlayer(room) {
  const assigned = getAssignedSeatIds(room);
  // 1. Prefer unassigned human slot
  for (const seat of room.state.seats) {
    if (!assigned.has(seat.id) && seat.controller === "human") {
      return seat.id;
    }
  }
  // 2. Prefer empty slot
  for (const seat of room.state.seats) {
    if (!assigned.has(seat.id) && seat.controller === "empty") {
      return seat.id;
    }
  }
  // 3. In LOBBY, allow taking over an unassigned AI seat
  if (room.state.phase === PHASES.LOBBY) {
    for (const seat of room.state.seats) {
      if (!assigned.has(seat.id) && seat.controller === "ai") {
        return seat.id;
      }
    }
  }
  return null;
}

function commitRoomAction(room, action) {
  const result = dispatchAction(room.state, action);
  if (!result.ok) {
    return result;
  }
  room.state = result.state;
  room.turnSeq += 1;
  if (action.type === "startRound") {
    room.skippedPreCallKeys.clear();
    room.skippedCatchKeys.clear();
  }
  broadcastRoomState(room, result.events);
  scheduleRoomAi(room);
  return result;
}

function scheduleRoomAi(room) {
  clearRoomTimers(room);
  const state = room.state;

  // 1. AI vulnerable One Card catch check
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
        if (!room.skippedCatchKeys.has(catchKey)) {
          room.catchTimer = setTimeout(() => {
            room.catchTimer = null;
            if (room.state.phase !== PHASES.PLAYING) return;
            if (!room.state.seats[targetId]?.oneCardVulnerable) return;
            if (Math.random() < 0.75) {
              commitRoomAction(room, {
                type: "callOneCard",
                seatId: catcherId,
                targetSeatId: targetId,
              });
            } else {
              room.skippedCatchKeys.add(catchKey);
            }
          }, AI_CATCH_DELAY_MS);
        }
      }
    }
  }

  // 2. Active AI turn
  let actorSeatId = null;
  if (state.phase === PHASES.AWAITING_SUIT) {
    actorSeatId = state.pendingSuitSeatId;
  } else if (state.phase === PHASES.PLAYING) {
    actorSeatId = state.activeSeats[state.turnIndex] ?? null;
  }

  if (actorSeatId === null) return;
  const actorSeat = state.seats[actorSeatId];
  if (!actorSeat || actorSeat.effectiveController !== "ai") return;

  const previewView = getPlayerView(state, actorSeatId);
  const previewAction = decideAiAction(previewView, {
    skipPreCall: true,
    skipCatch: true,
  });
  const isDrawDecision = previewAction && previewAction.type === "drawCard";
  const span = Math.max(0, AI_THINK_MAX_MS - AI_THINK_MIN_MS);
  const delayMs = isDrawDecision
    ? Math.max(AI_DRAW_THINK_MS, AI_THINK_MIN_MS)
    : AI_THINK_MIN_MS + Math.floor(Math.random() * (span + 1));

  room.turnTimer = setTimeout(() => {
    room.turnTimer = null;
    const currentState = room.state;
    const currentActor =
      currentState.phase === PHASES.AWAITING_SUIT
        ? currentState.pendingSuitSeatId
        : currentState.phase === PHASES.PLAYING
        ? currentState.activeSeats[currentState.turnIndex] ?? null
        : null;
    if (currentActor !== actorSeatId) return;
    const seatNow = currentState.seats[actorSeatId];
    if (!seatNow || seatNow.effectiveController !== "ai") return;

    const view = getPlayerView(currentState, actorSeatId);
    const preCallKey = `${currentState.roundNumber}:${currentState.turnIndex}:${actorSeatId}:${seatNow.hand.length}`;
    const skipPreCall = room.skippedPreCallKeys.has(preCallKey);
    const action = decideAiAction(view, {
      skipPreCall,
      skipCatch: true,
    });
    if (!action) return;

    if (view.oneCardActionMode === "self_pre" && action.type !== "callOneCard") {
      room.skippedPreCallKeys.add(preCallKey);
    }

    if (action.type === "drawCard") {
      broadcastAiPreDraw(room, {
        seatId: actorSeatId,
        active: true,
        isAttack: view.attackStack > 0,
      });
      room.preDrawTimer = setTimeout(() => {
        room.preDrawTimer = null;
        broadcastAiPreDraw(room, {
          seatId: actorSeatId,
          active: false,
          isAttack: false,
        });
        commitRoomAction(room, action);
      }, AI_DECK_HIGHLIGHT_MS);
      return;
    }

    commitRoomAction(room, action);
  }, delayMs);
}

function createRoom({ hostToken, hostName, socketId, config, seats }) {
  const code = generateRoomCode();
  const initialSeats = Array.isArray(seats) && seats.length === MAX_SEATS
    ? seats.map((s, idx) => ({
        id: idx,
        name: sanitizeName(s.name, idx === 0 ? hostName : `Seat ${idx + 1}`),
        controller: s.controller,
      }))
    : null;
  if (initialSeats) {
    initialSeats[0].controller = "human";
    initialSeats[0].name = hostName;
  }

  const state = createInitialState(config || {}, initialSeats || undefined);
  if (!initialSeats) {
    state.seats[0].controller = "human";
    state.seats[0].effectiveController = "human";
    state.seats[0].name = hostName;
  }

  const room = {
    code,
    hostToken,
    state,
    turnSeq: 0,
    members: new Map(),
    skippedPreCallKeys: new Set(),
    skippedCatchKeys: new Set(),
    turnTimer: null,
    preDrawTimer: null,
    catchTimer: null,
    createdAt: Date.now(),
    lastActivityAt: Date.now(),
  };

  room.members.set(hostToken, {
    token: hostToken,
    socketId,
    seatId: 0,
    name: hostName,
    connected: true,
  });

  rooms.set(code, room);
  return room;
}

function detachSocketFromOtherRooms(socket, exceptRoomCode) {
  if (socket.data.roomCode && socket.data.roomCode !== exceptRoomCode) {
    const prev = rooms.get(socket.data.roomCode);
    if (prev && socket.data.playerToken) {
      const m = prev.members.get(socket.data.playerToken);
      if (m && m.socketId === socket.id) {
        m.connected = false;
      }
      broadcastRoomState(prev, []);
    }
    socket.leave(socket.data.roomCode);
  }
}

io.on("connection", (socket) => {
  socket.on("create_room", (payload = {}, ack = () => {}) => {
    const playerToken = String(payload.playerToken || crypto.randomUUID());
    const playerName = sanitizeName(payload.playerName, "You");

    detachSocketFromOtherRooms(socket, null);

    const room = createRoom({
      hostToken: playerToken,
      hostName: playerName,
      socketId: socket.id,
      config: payload.config,
      seats: payload.seats,
    });

    socket.data.roomCode = room.code;
    socket.data.playerToken = playerToken;
    socket.join(room.code);

    const response = {
      ok: true,
      roomCode: room.code,
      playerToken,
      seatId: 0,
      isHost: true,
      turnSeq: room.turnSeq,
      view: getPlayerView(room.state, 0),
      members: serializeMembers(room),
    };
    ack(response);
  });

  socket.on("join_room", (payload = {}, ack = () => {}) => {
    const code = sanitizeRoomCode(payload.roomCode);
    const room = rooms.get(code);
    if (!room) {
      ack({ ok: false, error: `방 코드(${code || "?"})를 찾을 수 없습니다.` });
      return;
    }

    const playerToken = String(payload.playerToken || crypto.randomUUID());
    const playerName = sanitizeName(payload.playerName, "Player");
    room.lastActivityAt = Date.now();

    detachSocketFromOtherRooms(socket, room.code);

    let member = room.members.get(playerToken);
    let stateChanged = false;

    if (member) {
      // Reconnect (e.g. iOS Safari background resume)
      member.socketId = socket.id;
      member.connected = true;
      if (payload.playerName && member.seatId !== null && room.state.phase === PHASES.LOBBY) {
        member.name = playerName;
        room.state.seats[member.seatId].name = playerName;
        stateChanged = true;
      }
    } else {
      const openSeatId = findSeatForNewPlayer(room);
      member = {
        token: playerToken,
        socketId: socket.id,
        seatId: openSeatId,
        name: playerName,
        connected: true,
      };
      room.members.set(playerToken, member);

      if (openSeatId !== null) {
        const seat = room.state.seats[openSeatId];
        seat.controller = "human";
        seat.effectiveController = "human";
        seat.name = playerName;
        room.state.activeSeats = room.state.seats
          .filter((s) => s.effectiveController !== "empty")
          .map((s) => s.id);
        stateChanged = true;
      }
    }

    socket.data.roomCode = room.code;
    socket.data.playerToken = playerToken;
    socket.join(room.code);

    if (stateChanged) {
      room.turnSeq += 1;
      broadcastRoomState(room, []);
    } else {
      broadcastRoomState(room, []);
    }

    ack({
      ok: true,
      roomCode: room.code,
      playerToken,
      seatId: member.seatId,
      isHost: member.token === room.hostToken,
      turnSeq: room.turnSeq,
      view: getPlayerView(room.state, member.seatId),
      members: serializeMembers(room),
    });
  });

  socket.on("action", (payload = {}, ack = () => {}) => {
    const code = sanitizeRoomCode(payload.roomCode || socket.data.roomCode);
    const room = rooms.get(code);
    if (!room) {
      ack({ ok: false, error: "방이 존재하지 않습니다." });
      return;
    }

    const playerToken = socket.data.playerToken || payload.playerToken;
    const member = room.members.get(playerToken);
    if (!member) {
      ack({ ok: false, error: "방 참가자가 아닙니다." });
      return;
    }

    const rawAction = payload.action;
    if (!rawAction || typeof rawAction.type !== "string") {
      ack({ ok: false, error: "잘못된 액션입니다." });
      return;
    }

    const isHost = member.token === room.hostToken;
    room.lastActivityAt = Date.now();

    if (rawAction.type === "configureTable" || rawAction.type === "startRound") {
      if (!isHost) {
        ack({ ok: false, error: "방장만 테이블 설정 및 라운드 시작을 할 수 있습니다." });
        return;
      }
      let nextAction = rawAction;
      if (rawAction.type === "configureTable" && Array.isArray(rawAction.seats)) {
        const assignedSeats = getAssignedSeatIds(room);
        nextAction = {
          ...rawAction,
          seats: rawAction.seats.map((s, idx) => {
            const id = typeof s?.id === "number" ? s.id : idx;
            if (assignedSeats.has(id)) {
              const memberForSeat = Array.from(room.members.values()).find((m) => m.seatId === id);
              return {
                ...s,
                id,
                controller: "human",
                name: memberForSeat ? memberForSeat.name : s.name,
              };
            }
            return s;
          }),
        };
      }
      const res = commitRoomAction(room, nextAction);
      ack({
        ok: res.ok,
        error: res.ok ? null : res.error,
        turnSeq: room.turnSeq,
        view: getPlayerView(room.state, member.seatId),
      });
      return;
    }

    // Player actions always bind to the socket member's authoritative seatId
    if (member.seatId === null) {
      ack({ ok: false, error: "관전자는 액션을 실행할 수 없습니다." });
      return;
    }

    const authoritativeAction = {
      ...rawAction,
      seatId: member.seatId,
    };
    const res = commitRoomAction(room, authoritativeAction);
    ack({
      ok: res.ok,
      error: res.ok ? null : res.error,
      turnSeq: room.turnSeq,
      view: getPlayerView(room.state, member.seatId),
    });
  });

  socket.on("disconnect", () => {
    const code = socket.data.roomCode;
    const token = socket.data.playerToken;
    if (!code || !token) return;
    const room = rooms.get(code);
    if (!room) return;
    const member = room.members.get(token);
    if (!member || member.socketId !== socket.id) return;
    member.connected = false;
    room.lastActivityAt = Date.now();
    broadcastRoomState(room, []);
  });
});

// Periodically clean up abandoned rooms older than 6 hours with zero connected sockets
setInterval(() => {
  const cutoff = Date.now() - 6 * 60 * 60 * 1000;
  for (const [code, room] of rooms.entries()) {
    const anyConnected = Array.from(room.members.values()).some((m) => m.connected);
    if (!anyConnected && room.lastActivityAt < cutoff) {
      clearRoomTimers(room);
      rooms.delete(code);
    }
  }
}, 10 * 60 * 1000).unref();

httpServer.listen(PORT, "0.0.0.0", () => {
  console.log(`Casino One Card multiplayer server running at http://localhost:${PORT}`);
});
