/** Server tuning constants. Durations are in milliseconds. */

/** Time a player has to draw their stroke. */
export const TURN_DURATION_MS = 20_000;
/** Number of times each player draws per round. */
export const LAPS_PER_ROUND = 2;
/** Time the room has to discuss and vote. */
export const VOTE_DURATION_MS = 45_000;
/** Time a caught Saboteur has to guess the word. */
export const GUESS_DURATION_MS = 20_000;
/** Grace period before an empty room is deleted. */
export const EMPTY_ROOM_TTL_MS = 60_000;

export const SCORE_SABOTEUR_ESCAPED = 3;
export const SCORE_SABOTEUR_STOLE = 2;
export const SCORE_ARTISTS_WIN = 2;
export const SCORE_CORRECT_VOTE = 1;

export const DEFAULT_PORT = 3000;
