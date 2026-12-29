/** Remembers the player's identity so a refresh or dropped connection can rejoin. */

const STORAGE_KEY = "saboteur-draw:session";

export interface SavedSession {
  code: string;
  token: string;
  name: string;
}

export function loadSession(): SavedSession | null {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (raw === null) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      typeof (parsed as SavedSession).code === "string" &&
      typeof (parsed as SavedSession).token === "string" &&
      typeof (parsed as SavedSession).name === "string"
    ) {
      return parsed as SavedSession;
    }
  } catch {
    // Corrupt entry: fall through and discard it.
  }
  clearSession();
  return null;
}

export function saveSession(session: SavedSession): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
}

export function clearSession(): void {
  localStorage.removeItem(STORAGE_KEY);
}
