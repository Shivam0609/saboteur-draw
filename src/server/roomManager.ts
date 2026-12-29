import { randomInt } from "node:crypto";

import { ROOM_CODE_LENGTH } from "../shared/protocol.js";
import { EMPTY_ROOM_TTL_MS } from "./config.js";
import { Room } from "./room.js";

/** Letters without look-alikes (no I, O) so codes are easy to read aloud. */
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const MAX_CODE_ATTEMPTS = 50;

export class RoomManager {
  private readonly rooms = new Map<string, Room>();
  private readonly cleanupTimers = new Map<string, NodeJS.Timeout>();

  createRoom(): Room {
    for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt++) {
      const code = this.randomCode();
      if (!this.rooms.has(code)) {
        const room = new Room(code);
        this.rooms.set(code, room);
        return room;
      }
    }
    throw new Error("Could not allocate a room code");
  }

  getRoom(code: string): Room | undefined {
    return this.rooms.get(code.trim().toUpperCase());
  }

  /** Cancels any pending deletion, for example after a player rejoins. */
  keepAlive(room: Room): void {
    const timer = this.cleanupTimers.get(room.code);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.cleanupTimers.delete(room.code);
    }
  }

  /** Schedules deletion of the room if nobody is connected after a grace period. */
  scheduleCleanupIfEmpty(room: Room): void {
    if (!room.isEmpty() || this.cleanupTimers.has(room.code)) {
      return;
    }
    const timer = setTimeout(() => {
      this.cleanupTimers.delete(room.code);
      if (room.isEmpty()) {
        room.dispose();
        this.rooms.delete(room.code);
      }
    }, EMPTY_ROOM_TTL_MS);
    this.cleanupTimers.set(room.code, timer);
  }

  private randomCode(): string {
    let code = "";
    for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
      code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
    }
    return code;
  }
}
