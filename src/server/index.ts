import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import express from "express";
import { Server, type Socket } from "socket.io";

import type {
  ClientToServerEvents,
  JoinResult,
  Point,
  ServerToClientEvents,
} from "../shared/protocol.js";
import { DEFAULT_PORT } from "./config.js";
import { Room, RoomError, type Connection } from "./room.js";
import { RoomManager } from "./roomManager.js";

type GameSocket = Socket<ClientToServerEvents, ServerToClientEvents>;

interface Session {
  room: Room;
  playerId: string;
  connection: Connection;
}

const port = Number(process.env["PORT"] ?? DEFAULT_PORT);
const clientDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../dist/client",
);

const app = express();
app.disable("x-powered-by");
app.use(express.static(clientDir));
app.get("/healthz", (_req, res) => {
  res.json({ status: "ok" });
});

const httpServer = createServer(app);
const io = new Server<ClientToServerEvents, ServerToClientEvents>(httpServer);
const manager = new RoomManager();

function toConnection(socket: GameSocket): Connection {
  return {
    sendState: (view) => socket.emit("state", view),
    sendLive: (message) => socket.emit("draw:live", message),
    sendChat: (message) => socket.emit("chat", message),
    sendNotice: (text) => socket.emit("notice", text),
  };
}

function isPointList(value: unknown): value is Point[] {
  return (
    Array.isArray(value) &&
    value.every(
      (p) =>
        typeof p === "object" &&
        p !== null &&
        typeof (p as Point).x === "number" &&
        typeof (p as Point).y === "number",
    )
  );
}

function failure(error: unknown): JoinResult {
  if (error instanceof RoomError) {
    return { ok: false, error: error.message };
  }
  console.error(error);
  return { ok: false, error: "Something went wrong." };
}

io.on("connection", (socket: GameSocket) => {
  let session: Session | null = null;

  /** Runs a game action, reporting rule violations back to the player. */
  const act = (action: (current: Session) => void): void => {
    if (session === null) {
      return;
    }
    try {
      action(session);
    } catch (error) {
      if (error instanceof RoomError) {
        socket.emit("notice", error.message);
      } else {
        console.error(error);
      }
    }
  };

  socket.on("room:create", (payload, ack) => {
    const room = manager.createRoom();
    try {
      const connection = toConnection(socket);
      const player = room.addPlayer(String(payload?.name ?? ""), connection);
      session = { room, playerId: player.id, connection };
      ack({ ok: true, code: room.code, token: player.token });
    } catch (error) {
      ack(failure(error));
    } finally {
      manager.scheduleCleanupIfEmpty(room);
    }
  });

  socket.on("room:join", (payload, ack) => {
    const room = manager.getRoom(String(payload?.code ?? ""));
    if (room === undefined) {
      ack({ ok: false, error: "No room with that code." });
      return;
    }
    try {
      const connection = toConnection(socket);
      const token = typeof payload.token === "string" ? payload.token : null;
      const returning = token === null ? null : room.reconnect(token, connection);
      const player = returning ?? room.addPlayer(String(payload.name ?? ""), connection);
      manager.keepAlive(room);
      session = { room, playerId: player.id, connection };
      ack({ ok: true, code: room.code, token: player.token });
    } catch (error) {
      ack(failure(error));
    }
  });

  socket.on("game:start", () => act((s) => s.room.startRound(s.playerId)));
  socket.on("game:next", () => act((s) => s.room.startRound(s.playerId)));
  socket.on("game:lobby", () => act((s) => s.room.returnToLobby(s.playerId)));

  socket.on("draw:points", (payload) =>
    act((s) => {
      if (isPointList(payload?.points)) {
        s.room.receivePoints(s.playerId, payload.points, payload.begin === true);
      }
    }),
  );
  socket.on("draw:end", () => act((s) => s.room.finishStroke(s.playerId)));

  socket.on("vote:cast", (payload) =>
    act((s) => s.room.castVote(s.playerId, String(payload?.targetId ?? ""))),
  );
  socket.on("saboteur:guess", (payload) =>
    act((s) => s.room.submitGuess(s.playerId, String(payload?.word ?? ""))),
  );
  socket.on("chat:send", (payload) =>
    act((s) => s.room.chat(s.playerId, String(payload?.text ?? ""))),
  );

  socket.on("disconnect", () => {
    if (session === null) {
      return;
    }
    session.room.disconnect(session.playerId, session.connection);
    manager.scheduleCleanupIfEmpty(session.room);
    session = null;
  });
});

httpServer.listen(port, () => {
  console.log(`Saboteur Draw listening on http://localhost:${port}`);
});
