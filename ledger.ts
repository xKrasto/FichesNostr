import { beginHand, bet, type Hand } from "./poker.ts";

export type Move = {
  room: string;
  id: string;
  revision: number;
  kind: "put" | "transfer" | "award" | "adjust" | "rebuy" | "pass" | "ordered" | "free" |
    "poker" | "deal" | "check" | "call" | "raise" | "fold" | "undo";
  small?: number;
  big?: number;
  onBehalf?: string;
  target?: string;
  amount?: number;
  recipients?: string[];
};
export function create(
  room: string,
  host: string,
  name: string,
  stack: number,
) {
  if (!Number.isSafeInteger(stack) || stack < 1)
    throw Error("Choose a positive whole stack.");
  return {
    table: {
      room,
      host,
      stack,
      total: stack,
      funding: [stack],
      canUndo: false,
      revision: 0,
      started: false,
      turn: null as number | null,
      poker: null as { dealer: number; hand: Hand | null } | null,
      pot: 0,
      seats: [{ id: host, name, balance: stack }],
      history: [] as string[],
    },
    receipts: new Map<string, number>(),
  };
}
export type Table = ReturnType<typeof create>["table"];
export type Ledger = ReturnType<typeof create> & { previous?: Table };

export function approve(t: Table, id: string, name: string) {
  if (t.started || t.seats.some((s) => s.id === id))
    throw Error("Seat unavailable.");
  if (!Number.isSafeInteger(t.stack * (t.seats.length + 1)))
    throw Error("Total too large.");
  t.seats.push({ id, name, balance: t.stack });
  t.total = t.stack * t.seats.length;
  t.revision++;
}
export function start(t: Table, solo = false, mode = "free", stack = t.stack) {
  if (t.started || (!solo && t.seats.length < 2)) throw Error("Approve a friend first.");
  if (!Number.isSafeInteger(stack) || stack < 1 || !Number.isSafeInteger(stack * t.seats.length))
    throw Error("Choose a positive whole starting stack within the table limit.");
  if (mode === "poker" && t.seats.length < 2) throw Error("Add another player for poker.");
  t.stack = stack;
  t.total = stack * t.seats.length;
  t.funding = t.seats.map(() => stack);
  for (const seat of t.seats) seat.balance = stack;
  t.turn = mode === "ordered" ? 0 : null;
  t.poker = mode === "poker" ? { dealer: -1, hand: null } : null;
  t.started = true;
  t.revision++;
}
export function payout(amount: number, count: number) {
  return { share: Math.floor(amount / count), remainder: amount % count };
}
export function move(ledger: Ledger, actor: string, m: Move) {
  const { table: t, receipts } = ledger;
  let seat = t.seats.find((s) => s.id === actor);
  if (
    !seat ||
    !t.started ||
    m.room !== t.room ||
    typeof m.id !== "string" ||
    !m.id ||
    m.id.length > 64
  )
    throw Error("Invalid move.");
  const key = JSON.stringify([actor, m.id]);
  const prior = receipts.get(key);
  if (prior !== undefined) return prior;
  if (m.revision !== t.revision)
    throw Error("Table changed. Check balances and try again.");
  if (m.kind === "undo") {
    if (actor !== t.host || !ledger.previous || !t.canUndo)
      throw Error("No move available to undo.");
    const revision = t.revision + 1;
    const undone = t.history[0];
    Object.assign(t, ledger.previous, { revision, canUndo: false });
    t.history = ["Undid: " + undone, ...t.history.slice(0, 19)];
    delete ledger.previous;
    // Keep all receipts so retries cannot replay the reversed move.
    receipts.set(key, revision);
    return revision;
  }
  const previous = structuredClone(t);
  const label = (s: Table["seats"][number]) =>
    s.name + " #" + (t.seats.indexOf(s) + 1);
  // Tables saved before rebuys had a fixed supply.
  const total = t.total ?? t.stack * t.seats.length;
  const betting = ["check", "call", "raise", "fold"].includes(m.kind);
  const plays = betting || m.kind === "put" || m.kind === "transfer" || m.kind === "pass";
  const turn = t.turn ?? null;
  if (m.onBehalf !== undefined) {
    if (!plays || actor !== t.host || turn === null || t.seats[turn].id !== m.onBehalf)
      throw Error("Cannot take over this turn.");
    seat = t.seats[turn];
  }
  if (plays && turn !== null && seat !== t.seats[turn])
    throw Error("Wait for your turn.");
  let entry: string;
  const hand = t.poker?.hand;
  if (t.poker && plays && !betting) throw Error("Use poker actions.");
  if (betting) {
    if (!hand || turn === null) throw Error("Betting is closed.");
    entry = label(seat) + " " + bet(t, hand, turn, m);
    if (t.turn === null && !t.pot) t.poker!.hand = null;
  } else if (m.kind === "deal") {
    if (actor !== t.host || !t.poker || hand) throw Error("Cannot start a hand.");
    entry = beginHand(t, t.poker, m.small ?? 0, m.big ?? 0);
  } else if (m.kind === "ordered" || m.kind === "free" || m.kind === "poker") {
    if (actor !== t.host || (m.kind === "poker" && (t.poker || t.pot)))
      throw Error("Award the pot before starting poker.");
    if (!t.poker && m.kind !== "poker" && (m.kind === "ordered") === (turn !== null))
      throw Error("Cannot change play mode.");
    t.poker = m.kind === "poker" ? { dealer: -1, hand: null } : null;
    t.turn = m.kind === "ordered" ? 0 : null;
    entry = t.poker ? "Poker selected" : m.kind === "ordered" ? "Ordered turns started" : "Free play resumed";
  } else if (m.kind === "pass") {
    if (turn === null) throw Error("No turn to pass.");
    entry = label(seat) + " passed";
  } else if (m.kind === "put" || m.kind === "transfer") {
    const n = m.amount;
    if (!n || !Number.isSafeInteger(n) || n < 1 || n > seat.balance)
      throw Error("Choose a whole number within your balance.");
    if (m.kind === "transfer") {
      const recipient = t.seats.find((s) => s.id === m.target);
      if (!recipient || recipient === seat)
        throw Error("Choose another player.");
      seat.balance -= n;
      recipient.balance += n;
      entry = label(seat) + " sent " + n + " to " + label(recipient);
    } else {
      seat.balance -= n;
      t.pot += n;
      entry = label(seat) + " added " + n;
    }
  } else if (m.kind === "adjust" || m.kind === "rebuy") {
    if (hand) throw Error("Change stacks between hands.");
    const target = t.seats.find((s) => s.id === m.target);
    if (actor !== t.host || !target)
      throw Error("Only the host can change a seated player's stack.");
    const delta = m.amount;
    if (!delta || !Number.isSafeInteger(delta) || (m.kind === "rebuy" && delta < 0))
      throw Error("Invalid chip amount.");
    if (target.balance + delta < 0)
      throw Error("Cannot remove more than the player's stack.");
    if (!Number.isSafeInteger(total + delta))
      throw Error("Total too large.");
    const index = t.seats.indexOf(target);
    if (t.funding) {
      const funded = t.funding[index] + delta;
      if (!Number.isSafeInteger(funded)) throw Error("Adjustment too large.");
      t.funding[index] = funded;
    }
    const before = target.balance;
    target.balance += delta;
    t.total = total + delta;
    const action = m.kind === "rebuy" ? "rebuy" : "adjustment";
    entry = label(target) + " · " + action + " " + (delta > 0 ? "+" : "") +
      delta + " (" + before + " → " + target.balance + ")";
  } else if (m.kind === "award") {
    if (t.poker && !hand) throw Error("Odd chips carry into the next hand.");
    const pot = hand?.pots?.[0];
    const eligible = pot?.eligible ?? hand?.live;
    if (eligible && (turn !== null || m.recipients?.some(id => !eligible.includes(t.seats.findIndex(s => s.id === id)))))
      throw Error("Choose remaining players after betting ends.");
    const winners = m.recipients?.map((id) => t.seats.find((s) => s.id === id));
    if (
      actor !== t.host ||
      !t.pot ||
      !winners?.length ||
      winners.some((s) => !s) ||
      new Set(m.recipients ?? []).size !== m.recipients?.length
    )
      throw Error("Cannot award this pot.");
    const amount = pot?.amount ?? t.pot;
    const { share, remainder } = payout(amount, winners.length);
    winners.forEach((winner) => {
      winner!.balance += share;
    });
    entry = winners.length === 1 ? label(winners[0]!) + " won " + amount :
      winners.map((winner) => label(winner!)).join(", ") +
      " split " + amount + (winners.length > 1 ? " (" + share + " each" +
        (remainder ? ", " + remainder + " left in pot" : "") + ")" : "");
    if (pot) {
      entry = pot.name + " · " + entry;
      hand!.pots.shift();
    }
    t.pot -= amount - remainder;
    if (t.poker && !hand?.pots?.length) t.poker.hand = null;
  } else throw Error("Unknown move.");
  if (
    t.pot < 0 ||
    t.seats.some((s) => s.balance < 0) ||
    t.seats.reduce((sum, s) => sum + s.balance, t.pot) !==
      (t.total ?? total)
  )
    throw Error("Invalid total.");
  if (plays && !betting && turn !== null) t.turn = (turn + 1) % t.seats.length;
  if (m.onBehalf !== undefined) entry += " (by host)";
  t.history = [entry, ...t.history.slice(0, 19)];
  ledger.previous = previous;
  t.canUndo = true;
  receipts.set(key, ++t.revision);
  return t.revision;
}
