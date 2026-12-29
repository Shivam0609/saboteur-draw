# Saboteur Draw

A multiplayer browser drawing game for 3 to 8 players. Everyone draws one
secret word together, one stroke at a time. One player, the Saboteur, only
knows the category and has to blend in. After the drawing, the room votes on
who the Saboteur is. A caught Saboteur gets one guess at the word to steal the
win.

## Run it

Requires Node.js 20 or later.

```bash
npm install
npm run dev        # server on :3000, client with hot reload on http://localhost:5173
```

Production-style run (one port):

```bash
npm run build
npm start          # serves the built client and the game on http://localhost:3000
```

Set `PORT` to change the server port. `GET /healthz` returns `{"status":"ok"}`.

To play with others on your network, open the app from another device using
your machine's IP address, then share the room code or the invite link (click
the room code in the top bar).

## Deploy to Render (free)

The repo includes a `render.yaml` Blueprint. In the Render dashboard, choose
**New > Blueprint**, select this repository, and apply. Render builds the
client, starts the server on the free plan, and checks `/healthz`.

The free instance sleeps after 15 minutes without traffic and takes about a
minute to wake, so open the link a couple of minutes before playing. Open
rooms are lost when the instance sleeps or redeploys.

## Rules and scoring

| Result | Points |
|---|---|
| Saboteur not caught (wrong player accused, or a tied vote) | Saboteur +3 |
| Saboteur caught but guesses the word | Saboteur +2 |
| Saboteur caught and guesses wrong or runs out of time | Every artist +2 |
| Voting for the real Saboteur | +1 to that voter |

Each player draws 2 strokes per round, with 20 seconds per stroke. Voting lasts
45 seconds, and the Saboteur's guess lasts 20 seconds. Chat is disabled while
drawing. These values are in `src/server/config.ts`.

## Layout

```
src/shared/protocol.ts   Socket.IO event and payload types shared by both sides
src/server/index.ts      Express + Socket.IO entry point, input validation
src/server/room.ts       Room state machine: lobby, drawing, voting, guessing, reveal
src/server/roomManager.ts Room codes and cleanup of empty rooms
src/server/words.ts      Word bank by category
src/client/              Vite app: canvas board, panels, session resume
```

The server is authoritative. Each player receives a filtered view of the room,
so the Saboteur's browser never receives the secret word. Rooms live in memory
and are lost when the server restarts. A refreshed page rejoins its room
through a token stored in `localStorage`.
