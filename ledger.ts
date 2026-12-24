import { beginHand, bet, type Hand } from "./poker.ts";

export type Move = {
  room: string;
  id: string;
  revision: number;
  kind: "put" | "transfer" | "award" | "reset" | "adjust" | "rebuy" | "pass" | "ordered" | "free" |
    "poker" | "deal" | "check" | "call" | "raise" | "fold" | "reorder" | "afk" | "undo";
  small?: number;
  big?: number;
  onBehalf?: string;
  target?: string;
  amount?: number;
  recipients?: string[];
  order?: string[];
  afk?: boolean;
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
      funding: [stack] as (number | null)[],
      blocked: [] as string[],
      lateLocked: false,
      canUndo: false,
      revision: 0,
      started: false,
      turn: null as number | null,
      poker: null as { dealer: number; hand: Hand | null } | null,
      pot: 0,
      contributed: [0],
      seats: [{ id: host, name, balance: stack, afk: false }],
      history: [] as string[],
    },
    receipts: new Map<string, number>(),
  };
}
export type Table = ReturnType<typeof create>["table"];
export type Ledger = ReturnType<typeof create> & {
  previous?: Table;
  journal?: { revision: number; at: string; action: string }[];
};

export function approve(t: Table, id: string, name: string) {
  if (t.started || t.blocked?.includes(id) || t.seats.some((s) => s.id === id))
    throw Error("Seat unavailable.");
  if (!Number.isSafeInteger(t.stack * (t.seats.length + 1)))
    throw Error("Total too large.");
  t.seats.push({ id, name, balance: t.stack, afk: false });
  (t.contributed ??= t.seats.slice(0, -1).map(() => 0)).push(0);
  t.total = t.stack * t.seats.length;
  t.revision++;
}
export function admitLate(ledger: Ledger, id: string, name: string, stack: number) {
  const t = ledger.table;
  if (!t.started || t.lateLocked || t.blocked?.includes(id) || t.seats.some(s => s.id === id))
    throw Error("Seat unavailable.");
  if (t.poker?.hand) throw Error("Wait until this hand is settled.");
  const total = t.total ?? t.stack * t.seats.length;
  if (!Number.isSafeInteger(stack) || stack < 1 || !Number.isSafeInteger(total + stack))
    throw Error("Choose a positive whole stack within the table limit.");
  (t.contributed ??= t.seats.map(() => 0)).push(0);
  (t.funding ??= t.seats.map(() => null)).push(stack);
  t.seats.push({ id, name, balance: stack, afk: false });
  t.total = total + stack;
  t.history = [name + " #" + t.seats.length + " joined with " + stack, ...t.history.slice(0, 19)];
  // A pre-admission undo snapshot would remove the new seat and its funding.
  delete ledger.previous;
  t.canUndo = false;
  t.revision++;
}

// Only the host calls this inside the same transaction used for moves.
export function setSeatAccess(t: Table, id: string, allow: boolean, revision: number) {
  const i = t.seats.findIndex(s => s.id === id);
  if (revision !== t.revision || i < 0 || id === t.host)
    throw Error("Seat changed. Check the table.");
  if (allow) {
    t.blocked = (t.blocked ?? []).filter(key => key !== id);
  } else {
    if (t.blocked?.includes(id)) return;
    (t.blocked ??= []).push(id);
    if (!t.started) {
      t.seats.splice(i, 1);
      t.contributed = t.seats.map(() => 0);
      t.funding = t.seats.map(() => t.stack);
      t.total = t.seats.length * t.stack;
    }
  }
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
  t.contributed = t.seats.map(() => 0);
  for (const seat of t.seats) seat.balance = stack;
  t.turn = mode === "ordered" ? 0 : null;
  t.poker = mode === "poker" ? { dealer: -1, hand: null } : null;
  t.started = true;
  t.revision++;
}
export function payout(amount: number, count: number) {
  return { share: Math.floor(amount / count), remainder: amount % count };
}
function applyOrder(t: Table, ids: string[]) {
  const oldSeats = t.seats;
  if (
    !Array.isArray(ids) ||
    ids.length !== oldSeats.length ||
    ids.some((id) => typeof id !== "string") ||
    new Set(ids).size !== ids.length
  )
    throw Error("Choose every seated player once.");
  const oldIndex = new Map(oldSeats.map((s, i) => [s.id, i]));
  if (ids.some((id) => !oldIndex.has(id))) throw Error("Unknown player.");
  // old seat index -> new seat index
  const nextIndex = oldSeats.map((s) => ids.indexOf(s.id));
  const mapIndex = (i: number) => nextIndex[i];
  const mapList = (list: number[]) =>
    list.map(mapIndex).sort((a, b) => a - b);
  const permute = <T,>(list: T[]) => {
    const next = new Array<T>(list.length);
    list.forEach((value, i) => {
      next[nextIndex[i]] = value;
    });
    return next;
  };
  const oldFunding = t.funding;
  const oldContributed = t.contributed ?? oldSeats.map(() => 0);
  const oldPoker = t.poker;
  const poker = oldPoker && {
    dealer: oldPoker.dealer < 0 ? oldPoker.dealer : mapIndex(oldPoker.dealer),
    hand: oldPoker.hand && {
      ...oldPoker.hand,
      live: mapList(oldPoker.hand.live),
      pending: mapList(oldPoker.hand.pending),
      paid: permute(oldPoker.hand.paid),
      committed: permute(oldPoker.hand.committed),
      acted: mapList(oldPoker.hand.acted),
      pots: oldPoker.hand.pots.map((pot) => ({
        ...pot,
        eligible: mapList(pot.eligible),
      })),
      small: oldPoker.hand.small < 0 ? oldPoker.hand.small : mapIndex(oldPoker.hand.small),
      big: oldPoker.hand.big < 0 ? oldPoker.hand.big : mapIndex(oldPoker.hand.big),
    },
  };
  const oldTurn = t.turn;
  t.seats = ids.map((id) => oldSeats[oldIndex.get(id)!]);
  if (oldFunding) t.funding = ids.map((id) => oldFunding[oldIndex.get(id)!]);
  t.contributed = ids.map((id) => oldContributed[oldIndex.get(id)!]);
  if (oldTurn != null) t.turn = mapIndex(oldTurn);
  if (poker) t.poker = poker;
}
export function reorderSeats(t: Table, ids: string[]) {
  applyOrder(t, ids);
  t.revision++;
}
export function refundableAmount(t: Table) {
  const hand = t.poker?.hand;
  if (t.poker && (!hand || t.turn != null || hand.pots[0]?.name !== "Main pot")) return 0;
  const amount = t.contributed?.reduce((sum, n) => sum + n, 0) ?? 0;
  return amount <= t.pot ? amount : 0;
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
  if (t.blocked?.includes(actor)) throw Error("Seat access revoked.");
  if (m.revision !== t.revision)
    throw Error("Table changed. Check balances and try again.");
  if (m.kind === "undo") {
    if (actor !== t.host || !ledger.previous || !t.canUndo)
      throw Error("No move available to undo.");
    const revision = t.revision + 1;
    const undone = t.history[0];
    Object.assign(t, ledger.previous, { revision, canUndo: false, blocked: t.blocked ?? [], lateLocked: !!t.lateLocked });
    t.history = ["Undid: " + undone, ...t.history.slice(0, 19)];
    delete ledger.previous;
    // Keep all receipts so retries cannot replay the reversed move.
    receipts.set(key, revision);
    return revision;
  }
  if (!t.contributed || t.contributed.length !== t.seats.length)
    t.contributed = t.seats.map(() => 0);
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
    if (t.turn === null && !t.pot) {
      t.poker!.hand = null;
      t.contributed = t.seats.map(() => 0);
    }
  } else if (m.kind === "deal") {
    if (actor !== t.host || !t.poker || hand) throw Error("Cannot start a hand.");
    entry = beginHand(t, t.poker, m.small ?? 0, m.big ?? 0);
  } else if (m.kind === "ordered" || m.kind === "free" || m.kind === "poker") {
    if (actor !== t.host || (m.kind === "poker" && (t.poker || t.pot)))
      throw Error("Award the pot before starting poker.");
    if (!t.poker && m.kind !== "poker" && (m.kind === "ordered") === (turn !== null))
      throw Error("Cannot change play mode.");
    t.poker = m.kind === "poker" ? { dealer: -1, hand: null } : null;
    if (m.kind === "poker") t.contributed = t.seats.map(() => 0);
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
      t.contributed[t.seats.indexOf(seat)] += n;
      entry = label(seat) + " added " + n;
    }
  } else if (m.kind === "reorder") {
    if (actor !== t.host) throw Error("Only the host can reorder players.");
    applyOrder(t, m.order ?? []);
    entry = "Seats reordered: " +
      t.seats.map((s, i) => s.name + " #" + (i + 1)).join(", ");
  } else if (m.kind === "afk") {
    if (typeof m.afk !== "boolean") throw Error("Invalid AFK status.");
    seat.afk = m.afk;
    entry = label(seat) + (m.afk ? " is AFK 🚽" : " is back");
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
    const priorFunding = t.funding?.[index];
    if (priorFunding != null) {
      const funded = priorFunding + delta;
      if (!Number.isSafeInteger(funded)) throw Error("Adjustment too large.");
      t.funding[index] = funded;
    }
    const before = target.balance;
    target.balance += delta;
    t.total = total + delta;
    const action = m.kind === "rebuy" ? "rebuy" : "adjustment";
    entry = label(target) + " · " + action + " " + (delta > 0 ? "+" : "") +
      delta + " (" + before + " → " + target.balance + ")";
  } else if (m.kind === "reset") {
    const amount = refundableAmount(t);
    if (actor !== t.host || !amount) throw Error("Cannot reset this pot.");
    t.seats.forEach((s, i) => { s.balance += t.contributed[i]; });
    t.pot -= amount;
    t.contributed.fill(0);
    if (t.poker) t.poker.hand = null;
    entry = "Pot reset · Returned " + amount + " to contributors";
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
    if (!t.poker?.hand) t.contributed = t.seats.map(() => 0);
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
