import { randomBytes, randomUUID } from "node:crypto";

import {
  MAX_CHAT_LENGTH,
  MAX_GUESS_LENGTH,
  MAX_NAME_LENGTH,
  MAX_PLAYERS,
  MAX_POINTS_PER_MESSAGE,
  MAX_POINTS_PER_STROKE,
  MIN_PLAYERS,
  PLAYER_COLORS,
} from "../shared/protocol.js";
import type {
  ChatMessage,
  LiveStrokeMessage,
  Outcome,
  Phase,
  PlayerView,
  Point,
  RevealView,
  RoomView,
  Stroke,
  VoteView,
} from "../shared/protocol.js";
import {
  GUESS_DURATION_MS,
  LAPS_PER_ROUND,
  SCORE_ARTISTS_WIN,
  SCORE_CORRECT_VOTE,
  SCORE_SABOTEUR_ESCAPED,
  SCORE_SABOTEUR_STOLE,
  TURN_DURATION_MS,
  VOTE_DURATION_MS,
} from "./config.js";
import { pickWord } from "./words.js";

/** Outbound channel to one player's browser. */
export interface Connection {
  sendState(view: RoomView): void;
  sendLive(message: LiveStrokeMessage): void;
  sendChat(message: ChatMessage): void;
  sendNotice(text: string): void;
}

interface Player {
  id: string;
  token: string;
  name: string;
  color: string;
  score: number;
  connection: Connection | null;
}

export class RoomError extends Error {}

/** Lower-cases and strips everything except letters and digits. */
export function normaliseGuess(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function shuffle<T>(items: readonly T[], random: () => number): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    const a = result[i] as T;
    result[i] = result[j] as T;
    result[j] = a;
  }
  return result;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export class Room {
  readonly code: string;

  private readonly players = new Map<string, Player>();
  private readonly random: () => number;
  private hostId = "";
  private phase: Phase = "lobby";
  private round = 0;

  private participants: string[] = [];
  private saboteurId = "";
  private word = "";
  private category = "";
  private turnIndex = 0;
  private strokes: Stroke[] = [];
  private currentStroke: Stroke | null = null;
  private votes = new Map<string, string>();
  private saboteurGuess: string | null = null;
  private reveal: RevealView | null = null;

  private deadline: number | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(code: string, random: () => number = Math.random) {
    this.code = code;
    this.random = random;
  }

  /** True when no player has a live connection. */
  isEmpty(): boolean {
    return this.connectedPlayers().length === 0;
  }

  dispose(): void {
    this.clearTimer();
  }

  // ---------------------------------------------------------------- joining

  /** Adds a new player. Only allowed between rounds. */
  addPlayer(rawName: string, connection: Connection): Player {
    if (this.phase !== "lobby" && this.phase !== "reveal") {
      throw new RoomError("A round is in progress. Try again when it ends.");
    }
    if (this.players.size >= MAX_PLAYERS) {
      throw new RoomError("This room is full.");
    }
    const name = this.validateName(rawName);
    const player: Player = {
      id: randomUUID(),
      token: randomBytes(16).toString("hex"),
      name,
      color: this.nextFreeColor(),
      score: 0,
      connection,
    };
    this.players.set(player.id, player);
    if (this.hostId === "") {
      this.hostId = player.id;
    }
    this.broadcast();
    return player;
  }

  /** Re-attaches a returning player identified by their secret token. */
  reconnect(token: string, connection: Connection): Player | null {
    const player = [...this.players.values()].find((p) => p.token === token);
    if (player === undefined) {
      return null;
    }
    player.connection = connection;
    this.ensureHost();
    this.broadcast();
    return player;
  }

  /**
   * Detaches a connection. Ignored when the player has already re-attached
   * through a newer connection, so a stale socket cannot evict it.
   */
  disconnect(playerId: string, connection: Connection): void {
    const player = this.players.get(playerId);
    if (player === undefined || player.connection !== connection) {
      return;
    }
    player.connection = null;
    if (this.phase === "lobby") {
      this.players.delete(playerId);
    }
    this.ensureHost();
    this.handleLostPlayer(playerId);
    this.broadcast();
  }

  // -------------------------------------------------------- game lifecycle

  startRound(playerId: string): void {
    this.requireHost(playerId);
    if (this.phase !== "lobby" && this.phase !== "reveal") {
      throw new RoomError("A round is already running.");
    }
    this.pruneDisconnected();
    const ready = this.connectedPlayers();
    if (ready.length < MIN_PLAYERS) {
      throw new RoomError(`At least ${MIN_PLAYERS} players are needed.`);
    }

    const { category, word } = pickWord(this.random);
    this.category = category;
    this.word = word;
    this.participants = shuffle(
      ready.map((p) => p.id),
      this.random,
    );
    this.saboteurId = this.participants[
      Math.floor(this.random() * this.participants.length)
    ] as string;
    this.round += 1;
    this.strokes = [];
    this.currentStroke = null;
    this.votes = new Map();
    this.saboteurGuess = null;
    this.reveal = null;
    this.turnIndex = 0;
    this.phase = "drawing";
    this.beginTurn();
    this.broadcast();
  }

  returnToLobby(playerId: string): void {
    this.requireHost(playerId);
    if (this.phase !== "reveal") {
      throw new RoomError("The round has not finished yet.");
    }
    this.resetRoundState();
    this.broadcast();
  }

  // ---------------------------------------------------------------- drawing

  receivePoints(playerId: string, rawPoints: Point[], begin: boolean): void {
    if (this.phase !== "drawing" || this.currentTurnPlayerId() !== playerId) {
      return;
    }
    const player = this.players.get(playerId);
    if (player === undefined || rawPoints.length > MAX_POINTS_PER_MESSAGE) {
      return;
    }
    if (begin) {
      this.currentStroke = { playerId, color: player.color, points: [] };
    }
    const stroke = this.currentStroke;
    if (stroke === null) {
      return;
    }
    const accepted = rawPoints
      .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
      .map((p) => ({ x: clamp01(p.x), y: clamp01(p.y) }))
      .slice(0, MAX_POINTS_PER_STROKE - stroke.points.length);
    stroke.points.push(...accepted);
    this.broadcastLive({
      playerId,
      color: player.color,
      begin,
      points: accepted,
    });
  }

  finishStroke(playerId: string): void {
    if (this.phase !== "drawing" || this.currentTurnPlayerId() !== playerId) {
      return;
    }
    if (this.currentStroke === null || this.currentStroke.points.length === 0) {
      return;
    }
    this.advanceTurn();
  }

  // ----------------------------------------------------------------- voting

  castVote(voterId: string, targetId: string): void {
    if (this.phase !== "voting") {
      throw new RoomError("Voting is not open.");
    }
    if (!this.participants.includes(voterId)) {
      throw new RoomError("You are not in this round.");
    }
    if (!this.participants.includes(targetId) || targetId === voterId) {
      throw new RoomError("Pick another player.");
    }
    this.votes.set(voterId, targetId);
    if (this.allVotesIn()) {
      this.resolveVotes();
    }
    this.broadcast();
  }

  submitGuess(playerId: string, rawGuess: string): void {
    if (this.phase !== "guessing" || playerId !== this.saboteurId) {
      return;
    }
    const guess = rawGuess.trim().slice(0, MAX_GUESS_LENGTH);
    this.saboteurGuess = guess;
    const correct = normaliseGuess(guess) === normaliseGuess(this.word);
    this.finishRound(correct ? "saboteur-stole" : "artists-win");
    this.broadcast();
  }

  // ------------------------------------------------------------------- chat

  chat(playerId: string, rawText: string): void {
    const player = this.players.get(playerId);
    if (player === undefined) {
      return;
    }
    if (this.phase === "drawing" || this.phase === "guessing") {
      player.connection?.sendNotice("The table is silent while drawing.");
      return;
    }
    const text = rawText.trim().slice(0, MAX_CHAT_LENGTH);
    if (text === "") {
      return;
    }
    const message: ChatMessage = {
      playerId,
      name: player.name,
      color: player.color,
      text,
    };
    for (const p of this.connectedPlayers()) {
      p.connection?.sendChat(message);
    }
  }

  // --------------------------------------------------------- phase internals

  private beginTurn(): void {
    const total = this.participants.length * LAPS_PER_ROUND;
    while (this.turnIndex < total && !this.isParticipantConnected(this.currentTurnPlayerId())) {
      this.turnIndex += 1;
    }
    if (this.turnIndex >= total) {
      this.beginVoting();
      return;
    }
    this.currentStroke = null;
    this.setTimer(TURN_DURATION_MS, () => this.advanceTurn());
  }

  private advanceTurn(): void {
    const stroke = this.currentStroke;
    if (stroke !== null && stroke.points.length > 0) {
      this.strokes.push(stroke);
    }
    this.currentStroke = null;
    this.turnIndex += 1;
    this.beginTurn();
    this.broadcast();
  }

  private beginVoting(): void {
    this.phase = "voting";
    this.votes = new Map();
    this.setTimer(VOTE_DURATION_MS, () => {
      this.resolveVotes();
      this.broadcast();
    });
  }

  private resolveVotes(): void {
    if (this.computeAccused() === this.saboteurId) {
      this.phase = "guessing";
      this.setTimer(GUESS_DURATION_MS, () => {
        this.finishRound("artists-win");
        this.broadcast();
      });
      return;
    }
    this.finishRound("saboteur-escaped");
  }

  private finishRound(outcome: Outcome): void {
    this.clearTimer();
    const accusedId = this.computeAccused();
    const deltas: Record<string, number> = {};
    const add = (id: string, points: number): void => {
      deltas[id] = (deltas[id] ?? 0) + points;
    };

    for (const id of this.participants) {
      deltas[id] = 0;
    }
    for (const [voter, target] of this.votes) {
      if (target === this.saboteurId) {
        add(voter, SCORE_CORRECT_VOTE);
      }
    }
    if (outcome === "saboteur-escaped") {
      add(this.saboteurId, SCORE_SABOTEUR_ESCAPED);
    } else if (outcome === "saboteur-stole") {
      add(this.saboteurId, SCORE_SABOTEUR_STOLE);
    } else {
      for (const id of this.participants) {
        if (id !== this.saboteurId) {
          add(id, SCORE_ARTISTS_WIN);
        }
      }
    }
    for (const [id, delta] of Object.entries(deltas)) {
      const player = this.players.get(id);
      if (player !== undefined) {
        player.score += delta;
      }
    }

    const votes: VoteView[] = [...this.votes].map(([voterId, targetId]) => ({
      voterId,
      targetId,
    }));
    this.reveal = {
      saboteurId: this.saboteurId,
      word: this.word,
      accusedId,
      saboteurGuess: this.saboteurGuess,
      outcome,
      votes,
      scoreDeltas: deltas,
    };
    this.phase = "reveal";
    this.deadline = null;
  }

  /** The player with a unique plurality of votes, or null on a tie. */
  private computeAccused(): string | null {
    const tally = new Map<string, number>();
    for (const target of this.votes.values()) {
      tally.set(target, (tally.get(target) ?? 0) + 1);
    }
    const top = Math.max(0, ...tally.values());
    const leaders = [...tally.entries()].filter(([, n]) => n === top && top > 0);
    return leaders.length === 1 ? (leaders[0]?.[0] ?? null) : null;
  }

  /** Reacts to a participant leaving mid-round. */
  private handleLostPlayer(playerId: string): void {
    if (this.phase === "lobby" || this.phase === "reveal") {
      return;
    }
    if (!this.participants.includes(playerId)) {
      return;
    }
    const stillHere = this.participants.filter((id) => this.isParticipantConnected(id));
    if (stillHere.length < MIN_PLAYERS) {
      this.broadcastNotice("Too many players left. Back to the lobby.");
      this.resetRoundState();
      return;
    }
    if (this.phase === "drawing" && this.currentTurnPlayerId() === playerId) {
      this.advanceTurn();
    } else if (this.phase === "voting" && this.allVotesIn()) {
      this.resolveVotes();
    }
  }

  private resetRoundState(): void {
    this.clearTimer();
    this.pruneDisconnected();
    this.phase = "lobby";
    this.participants = [];
    this.saboteurId = "";
    this.word = "";
    this.category = "";
    this.strokes = [];
    this.currentStroke = null;
    this.votes = new Map();
    this.saboteurGuess = null;
    this.reveal = null;
    this.turnIndex = 0;
    this.deadline = null;
  }

  // --------------------------------------------------------------- helpers

  private currentTurnPlayerId(): string {
    if (this.participants.length === 0) {
      return "";
    }
    return this.participants[this.turnIndex % this.participants.length] ?? "";
  }

  private allVotesIn(): boolean {
    return this.participants
      .filter((id) => this.isParticipantConnected(id))
      .every((id) => this.votes.has(id));
  }

  private isParticipantConnected(playerId: string): boolean {
    return this.players.get(playerId)?.connection != null;
  }

  private connectedPlayers(): Player[] {
    return [...this.players.values()].filter((p) => p.connection !== null);
  }

  private pruneDisconnected(): void {
    for (const [id, player] of this.players) {
      if (player.connection === null) {
        this.players.delete(id);
      }
    }
    this.ensureHost();
  }

  private ensureHost(): void {
    const host = this.players.get(this.hostId);
    if (host?.connection != null) {
      return;
    }
    this.hostId = this.connectedPlayers()[0]?.id ?? this.hostId;
  }

  private requireHost(playerId: string): void {
    if (playerId !== this.hostId) {
      throw new RoomError("Only the host can do that.");
    }
  }

  private validateName(rawName: string): string {
    const name = rawName.trim().replace(/\s+/g, " ").slice(0, MAX_NAME_LENGTH);
    if (name === "") {
      throw new RoomError("Please enter a nickname.");
    }
    const taken = [...this.players.values()].some(
      (p) => p.name.toLowerCase() === name.toLowerCase(),
    );
    if (taken) {
      throw new RoomError("That nickname is taken in this room.");
    }
    return name;
  }

  private nextFreeColor(): string {
    const used = new Set([...this.players.values()].map((p) => p.color));
    return PLAYER_COLORS.find((c) => !used.has(c)) ?? PLAYER_COLORS[0];
  }

  private setTimer(durationMs: number, onExpire: () => void): void {
    this.clearTimer();
    this.deadline = Date.now() + durationMs;
    this.timer = setTimeout(onExpire, durationMs);
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  // ------------------------------------------------------------- outbound

  private broadcast(): void {
    for (const player of this.connectedPlayers()) {
      player.connection?.sendState(this.viewFor(player.id));
    }
  }

  private broadcastLive(message: LiveStrokeMessage): void {
    for (const player of this.connectedPlayers()) {
      if (player.id !== message.playerId) {
        player.connection?.sendLive(message);
      }
    }
  }

  private broadcastNotice(text: string): void {
    for (const player of this.connectedPlayers()) {
      player.connection?.sendNotice(text);
    }
  }

  private viewFor(playerId: string): RoomView {
    const inRound = this.phase !== "lobby";
    const isSaboteur = inRound ? playerId === this.saboteurId : null;
    const players: PlayerView[] = [...this.players.values()].map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      score: p.score,
      connected: p.connection !== null,
    }));
    const showWord = inRound && isSaboteur === false;

    return {
      code: this.code,
      phase: this.phase,
      selfId: playerId,
      hostId: this.hostId,
      players,
      round: this.round,
      category: inRound ? this.category : null,
      word: showWord ? this.word : null,
      isSaboteur,
      turn:
        this.phase === "drawing"
          ? {
              playerId: this.currentTurnPlayerId(),
              number: this.turnIndex + 1,
              total: this.participants.length * LAPS_PER_ROUND,
            }
          : null,
      strokes: this.strokes,
      deadline: this.deadline,
      serverTime: Date.now(),
      votedIds: this.phase === "voting" ? [...this.votes.keys()] : [],
      selfVote: this.votes.get(playerId) ?? null,
      reveal: this.phase === "reveal" ? this.reveal : null,
    };
  }
}
