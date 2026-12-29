import { io, type Socket } from "socket.io-client";

import type {
  ClientToServerEvents,
  JoinResult,
  Phase,
  RoomView,
  ServerToClientEvents,
} from "../shared/protocol.js";
import { Board } from "./board.js";
import { byId, colorDot, el } from "./dom.js";
import { renderActions, type PanelActions } from "./panels.js";
import { clearSession, loadSession, saveSession } from "./session.js";

type GameSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

const TIMER_TICK_MS = 100;
const TOAST_DURATION_MS = 3000;
const MAX_CHAT_LINES = 100;

const PHASE_LABELS: Record<Phase, string> = {
  lobby: "Lobby",
  drawing: "Drawing",
  voting: "Voting",
  guessing: "Last chance",
  reveal: "Results",
};

const socket: GameSocket = io();

const homeScreen = byId<HTMLElement>("home");
const gameScreen = byId<HTMLElement>("game");
const homeError = byId<HTMLElement>("home-error");
const nameInput = byId<HTMLInputElement>("name-input");
const codeInput = byId<HTMLInputElement>("code-input");
const banner = byId<HTMLElement>("banner");
const phaseLabel = byId<HTMLElement>("phase-label");
const playersList = byId<HTMLElement>("players");
const actionsPanel = byId<HTMLElement>("actions");
const chatLog = byId<HTMLElement>("chat-log");
const chatInput = byId<HTMLInputElement>("chat-input");
const copyLink = byId<HTMLButtonElement>("copy-link");
const timerBar = byId<HTMLElement>("timer-bar");
const timerText = byId<HTMLElement>("timer-text");
const toast = byId<HTMLElement>("toast");

const board = new Board(byId<HTMLCanvasElement>("board"), {
  onPoints: (points, begin) => socket.emit("draw:points", { points, begin }),
  onStrokeEnd: () => socket.emit("draw:end"),
});

const actions: PanelActions = {
  start: () => socket.emit("game:start"),
  next: () => socket.emit("game:next"),
  backToLobby: () => socket.emit("game:lobby"),
  vote: (targetId) => socket.emit("vote:cast", { targetId }),
  guess: (word) => socket.emit("saboteur:guess", { word }),
};

let view: RoomView | null = null;
let strokeKey = "";
let clockOffsetMs = 0;
let timerDeadline: number | null = null;
let timerTotalMs = 1;
let toastTimeout: number | undefined;

// ------------------------------------------------------------------ helpers

function showToast(text: string): void {
  toast.textContent = text;
  toast.classList.add("visible");
  window.clearTimeout(toastTimeout);
  toastTimeout = window.setTimeout(() => toast.classList.remove("visible"), TOAST_DURATION_MS);
}

function showHome(error = ""): void {
  view = null;
  homeScreen.classList.remove("hidden");
  gameScreen.classList.add("hidden");
  homeError.textContent = error;
}

function inviteLink(code: string): string {
  return `${window.location.origin}/?room=${code}`;
}

// ------------------------------------------------------------------ joining

function handleJoinResult(name: string, result: JoinResult): void {
  if (!result.ok) {
    clearSession();
    showHome(result.error);
    return;
  }
  saveSession({ code: result.code, token: result.token, name });
  window.history.replaceState(null, "", `/?room=${result.code}`);
}

function createRoom(): void {
  const name = nameInput.value.trim();
  socket.emit("room:create", { name }, (result) => handleJoinResult(name, result));
}

function joinRoom(code: string, name: string, token: string | null): void {
  socket.emit("room:join", { code, name, token }, (result) => handleJoinResult(name, result));
}

function joinFromForm(): void {
  const name = nameInput.value.trim();
  const code = codeInput.value.trim().toUpperCase();
  const saved = loadSession();
  joinRoom(code, name, saved?.code === code ? saved.token : null);
}

/** Rejoins the saved room after a page load or a dropped connection. */
function resumeSession(): void {
  const saved = loadSession();
  const requested = new URLSearchParams(window.location.search).get("room")?.toUpperCase();
  if (saved === null || (requested !== undefined && requested !== saved.code)) {
    return;
  }
  joinRoom(saved.code, saved.name, saved.token);
}

// ---------------------------------------------------------------- rendering

function bannerFor(state: RoomView): { text: string; tone: string } {
  const name = (id: string): string => state.players.find((p) => p.id === id)?.name ?? "Someone";
  switch (state.phase) {
    case "lobby":
      return { text: "Waiting for players to gather", tone: "neutral" };
    case "drawing": {
      const secret = state.isSaboteur
        ? `You are the SABOTEUR. Category: ${state.category}. Blend in!`
        : `The word is "${state.word}". Show you know it, but stay subtle.`;
      const turn = state.turn;
      const status =
        turn === null
          ? ""
          : turn.playerId === state.selfId
            ? " It's YOUR turn: draw one stroke."
            : ` ${name(turn.playerId)} is drawing.`;
      return { text: secret + status, tone: state.isSaboteur ? "danger" : "info" };
    }
    case "voting":
      return { text: "Drawing complete. Discuss, then vote.", tone: "neutral" };
    case "guessing":
      return { text: "The Saboteur was caught and is guessing the word.", tone: "danger" };
    case "reveal":
      return { text: "Round over", tone: "neutral" };
  }
}

function renderPlayers(state: RoomView): void {
  playersList.replaceChildren();
  const drawerId = state.turn?.playerId;
  for (const player of state.players) {
    const item = el("li", player.id === drawerId ? "active" : null);
    item.classList.toggle("offline", !player.connected);
    item.append(colorDot(player.color), el("span", "name", player.name));
    if (player.id === state.hostId) {
      item.append(el("span", "tag", "host"));
    }
    if (player.id === state.selfId) {
      item.append(el("span", "tag", "you"));
    }
    item.append(el("span", "score", String(player.score)));
    playersList.append(item);
  }
}

function renderBoard(state: RoomView): void {
  const self = state.players.find((p) => p.id === state.selfId);
  board.setIdentity(state.selfId, self?.color ?? "#000");
  const key = `${state.round}:${state.phase}:${state.strokes.length}`;
  if (key !== strokeKey) {
    strokeKey = key;
    board.setStrokes(state.strokes);
  }
  board.setDrawingEnabled(state.phase === "drawing" && state.turn?.playerId === state.selfId);
}

function renderTimer(state: RoomView): void {
  clockOffsetMs = state.serverTime - Date.now();
  if (state.deadline !== timerDeadline) {
    timerDeadline = state.deadline;
    timerTotalMs = state.deadline === null ? 1 : Math.max(1, state.deadline - state.serverTime);
  }
}

function tickTimer(): void {
  if (timerDeadline === null) {
    timerBar.style.width = "0%";
    timerText.textContent = "";
    return;
  }
  const remaining = Math.max(0, timerDeadline - (Date.now() + clockOffsetMs));
  timerBar.style.width = `${Math.min(100, (remaining / timerTotalMs) * 100)}%`;
  timerText.textContent = `${Math.ceil(remaining / 1000)}s`;
}

function render(state: RoomView): void {
  homeScreen.classList.add("hidden");
  gameScreen.classList.remove("hidden");
  copyLink.textContent = state.code;
  phaseLabel.textContent = PHASE_LABELS[state.phase];

  const { text, tone } = bannerFor(state);
  banner.textContent = text;
  banner.dataset["tone"] = tone;

  renderPlayers(state);
  renderBoard(state);
  renderTimer(state);
  renderActions(actionsPanel, state, actions);
}

// ------------------------------------------------------------------- events

socket.on("state", (next) => {
  view = next;
  render(next);
});
socket.on("draw:live", (message) => board.applyLive(message));
socket.on("notice", showToast);
socket.on("chat", (message) => {
  const line = el("li", null, colorDot(message.color), el("strong", null, `${message.name}: `), message.text);
  chatLog.append(line);
  while (chatLog.children.length > MAX_CHAT_LINES) {
    chatLog.firstElementChild?.remove();
  }
  chatLog.scrollTop = chatLog.scrollHeight;
});
socket.on("connect", resumeSession);

byId<HTMLFormElement>("home-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (codeInput.value.trim() === "") {
    createRoom();
  } else {
    joinFromForm();
  }
});
byId("create-button").addEventListener("click", createRoom);
byId("join-button").addEventListener("click", () => {
  if (codeInput.value.trim() === "") {
    homeError.textContent = "Enter a room code to join.";
    return;
  }
  joinFromForm();
});
byId<HTMLFormElement>("chat-form").addEventListener("submit", (event) => {
  event.preventDefault();
  socket.emit("chat:send", { text: chatInput.value });
  chatInput.value = "";
});
copyLink.addEventListener("click", () => {
  if (view === null) {
    return;
  }
  void navigator.clipboard
    .writeText(inviteLink(view.code))
    .then(() => showToast("Invite link copied"))
    .catch(() => showToast(`Share this code: ${view?.code ?? ""}`));
});

const savedSession = loadSession();
const requestedRoom = new URLSearchParams(window.location.search).get("room");
if (requestedRoom !== null) {
  codeInput.value = requestedRoom.toUpperCase();
}
if (savedSession !== null) {
  nameInput.value = savedSession.name;
}
window.setInterval(tickTimer, TIMER_TICK_MS);
