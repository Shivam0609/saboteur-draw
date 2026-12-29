import { MIN_PLAYERS } from "../shared/protocol.js";
import type { PlayerView, RevealView, RoomView } from "../shared/protocol.js";
import { button, colorDot, el } from "./dom.js";

export interface PanelActions {
  start(): void;
  next(): void;
  backToLobby(): void;
  vote(targetId: string): void;
  guess(word: string): void;
}

/** Text typed into the Saboteur's guess box, kept across re-renders. */
let guessDraft = "";

function findPlayer(view: RoomView, id: string): PlayerView | undefined {
  return view.players.find((p) => p.id === id);
}

function nameOf(view: RoomView, id: string): string {
  return findPlayer(view, id)?.name ?? "Someone";
}

function playerChip(player: PlayerView | undefined): HTMLElement {
  const chip = el("span", "chip");
  if (player !== undefined) {
    chip.append(colorDot(player.color), player.name);
  }
  return chip;
}

/** Fills the action panel for the current phase. */
export function renderActions(
  container: HTMLElement,
  view: RoomView,
  actions: PanelActions,
): void {
  container.replaceChildren();
  switch (view.phase) {
    case "lobby":
      container.append(...lobbyPanel(view, actions));
      break;
    case "drawing":
      container.append(...drawingPanel(view));
      break;
    case "voting":
      container.append(...votingPanel(view, actions));
      break;
    case "guessing":
      container.append(...guessingPanel(view, actions));
      break;
    case "reveal":
      container.append(...revealPanel(view, actions));
      break;
  }
}

function lobbyPanel(view: RoomView, actions: PanelActions): Node[] {
  const connected = view.players.filter((p) => p.connected).length;
  const isHost = view.selfId === view.hostId;
  const nodes: Node[] = [
    el("h2", null, "Lobby"),
    el("p", "hint", "Share the room code or invite link. You need 3 to 8 players."),
  ];
  if (isHost) {
    const start = button("Start round", actions.start, "primary");
    start.disabled = connected < MIN_PLAYERS;
    nodes.push(start);
    if (connected < MIN_PLAYERS) {
      nodes.push(el("p", "hint", `Waiting for ${MIN_PLAYERS - connected} more player(s).`));
    }
  } else {
    nodes.push(el("p", "hint", `Waiting for ${nameOf(view, view.hostId)} to start.`));
  }
  return nodes;
}

function drawingPanel(view: RoomView): Node[] {
  const turn = view.turn;
  const nodes: Node[] = [el("h2", null, `Round ${view.round}`)];
  if (turn === null) {
    return nodes;
  }
  nodes.push(el("p", null, `Stroke ${turn.number} of ${turn.total}`));
  nodes.push(
    el(
      "p",
      "hint",
      turn.playerId === view.selfId
        ? "One stroke only. Lift the pen to pass the turn."
        : "Watch closely. Who is drawing like they don't know the word?",
    ),
  );
  return nodes;
}

function votingPanel(view: RoomView, actions: PanelActions): Node[] {
  const nodes: Node[] = [
    el("h2", null, "Who is the Saboteur?"),
    el("p", "hint", `${view.votedIds.length} of ${view.players.length} voted. Talk it out in chat.`),
  ];
  const list = el("div", "vote-list");
  for (const player of view.players) {
    if (player.id === view.selfId) {
      continue;
    }
    const choice = button("", () => actions.vote(player.id), "vote");
    choice.append(colorDot(player.color), player.name);
    choice.classList.toggle("selected", view.selfVote === player.id);
    list.append(choice);
  }
  nodes.push(list);
  return nodes;
}

function guessingPanel(view: RoomView, actions: PanelActions): Node[] {
  if (!view.isSaboteur) {
    return [
      el("h2", null, "Saboteur caught!"),
      el("p", "hint", "They get one chance to guess the word and steal the win. Stay quiet."),
    ];
  }
  const input = el("input", null);
  input.maxLength = 40;
  input.placeholder = "Type your guess";
  input.value = guessDraft;
  input.addEventListener("input", () => {
    guessDraft = input.value;
  });
  const form = el("form", "guess-form", input, button("Guess", () => submit(), "primary"));
  const submit = (): void => {
    actions.guess(input.value);
    guessDraft = "";
  };
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    submit();
  });
  return [
    el("h2", null, "You were caught!"),
    el("p", "hint", `Category: ${view.category ?? "?"}. Guess the word to steal the win.`),
    form,
  ];
}

function describeOutcome(view: RoomView, reveal: RevealView): string {
  const saboteur = nameOf(view, reveal.saboteurId);
  const accused = reveal.accusedId === null ? null : nameOf(view, reveal.accusedId);
  switch (reveal.outcome) {
    case "saboteur-escaped":
      return accused === null
        ? `The vote was tied, so ${saboteur} slipped away.`
        : `The room accused ${accused}, but the Saboteur was ${saboteur}.`;
    case "saboteur-stole":
      return `${saboteur} was caught but guessed "${reveal.saboteurGuess}" and stole the win.`;
    case "artists-win":
      return reveal.saboteurGuess === null
        ? `${saboteur} was caught and ran out of time. The artists win.`
        : `${saboteur} was caught and guessed "${reveal.saboteurGuess}". Wrong. The artists win.`;
  }
}

function revealPanel(view: RoomView, actions: PanelActions): Node[] {
  const reveal = view.reveal;
  if (reveal === null) {
    return [];
  }
  const nodes: Node[] = [
    el("h2", null, "Round results"),
    el("p", "result", describeOutcome(view, reveal)),
    el("p", null, "The word was ", el("strong", null, reveal.word)),
  ];
  const scores = el("ul", "deltas");
  const ranked = [...view.players].sort((a, b) => b.score - a.score);
  for (const player of ranked) {
    const delta = reveal.scoreDeltas[player.id] ?? 0;
    const label = delta > 0 ? `+${delta}` : "";
    scores.append(
      el(
        "li",
        null,
        playerChip(player),
        el("span", "delta", label),
        el("span", "score", String(player.score)),
      ),
    );
  }
  nodes.push(scores);
  if (view.selfId === view.hostId) {
    nodes.push(button("Next round", actions.next, "primary"));
    nodes.push(button("Back to lobby", actions.backToLobby));
  } else {
    nodes.push(el("p", "hint", `Waiting for ${nameOf(view, view.hostId)}...`));
  }
  return nodes;
}
