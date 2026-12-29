/**
 * Wire protocol shared by the server and the browser client.
 * Every type that crosses the Socket.IO boundary is defined here.
 */

export const MIN_PLAYERS = 3;
export const MAX_PLAYERS = 8;
export const MAX_NAME_LENGTH = 16;
export const MAX_CHAT_LENGTH = 140;
export const MAX_GUESS_LENGTH = 40;
export const ROOM_CODE_LENGTH = 4;

/** Maximum points a single stroke may contain. */
export const MAX_POINTS_PER_STROKE = 600;
/** Maximum points accepted in one `draw:points` message. */
export const MAX_POINTS_PER_MESSAGE = 64;

export const PLAYER_COLORS = [
  "#e6194b",
  "#3cb44b",
  "#4363d8",
  "#f58231",
  "#911eb4",
  "#0ab5b5",
  "#d4a017",
  "#f032e6",
] as const;

export type Phase = "lobby" | "drawing" | "voting" | "guessing" | "reveal";

export type Outcome = "saboteur-escaped" | "saboteur-stole" | "artists-win";

/** A canvas position normalised to the range 0..1 on both axes. */
export interface Point {
  x: number;
  y: number;
}

export interface Stroke {
  playerId: string;
  color: string;
  points: Point[];
}

export interface PlayerView {
  id: string;
  name: string;
  color: string;
  score: number;
  connected: boolean;
}

export interface TurnView {
  playerId: string;
  /** 1-based index of the current turn within the round. */
  number: number;
  total: number;
}

export interface VoteView {
  voterId: string;
  targetId: string;
}

export interface RevealView {
  saboteurId: string;
  word: string;
  /** The player the room accused, or null when the vote tied. */
  accusedId: string | null;
  saboteurGuess: string | null;
  outcome: Outcome;
  votes: VoteView[];
  scoreDeltas: Record<string, number>;
}

/** Per-player snapshot of a room. Secret information is already filtered. */
export interface RoomView {
  code: string;
  phase: Phase;
  selfId: string;
  hostId: string;
  players: PlayerView[];
  round: number;
  category: string | null;
  /** The secret word, or null for the Saboteur and outside of a round. */
  word: string | null;
  /** Whether the viewer is the Saboteur, or null outside of a round. */
  isSaboteur: boolean | null;
  turn: TurnView | null;
  strokes: Stroke[];
  /** Epoch milliseconds at which the current phase ends, if timed. */
  deadline: number | null;
  serverTime: number;
  votedIds: string[];
  selfVote: string | null;
  reveal: RevealView | null;
}

export interface LiveStrokeMessage {
  playerId: string;
  color: string;
  /** True for the first chunk of a new stroke. */
  begin: boolean;
  points: Point[];
}

export interface ChatMessage {
  playerId: string;
  name: string;
  color: string;
  text: string;
}

export type JoinResult =
  | { ok: true; code: string; token: string }
  | { ok: false; error: string };

export interface ClientToServerEvents {
  "room:create": (
    payload: { name: string },
    ack: (result: JoinResult) => void,
  ) => void;
  "room:join": (
    payload: { code: string; name: string; token: string | null },
    ack: (result: JoinResult) => void,
  ) => void;
  "game:start": () => void;
  "game:next": () => void;
  "game:lobby": () => void;
  "draw:points": (payload: { points: Point[]; begin: boolean }) => void;
  "draw:end": () => void;
  "vote:cast": (payload: { targetId: string }) => void;
  "saboteur:guess": (payload: { word: string }) => void;
  "chat:send": (payload: { text: string }) => void;
}

export interface ServerToClientEvents {
  state: (view: RoomView) => void;
  "draw:live": (message: LiveStrokeMessage) => void;
  chat: (message: ChatMessage) => void;
  notice: (text: string) => void;
}
