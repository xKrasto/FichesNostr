export type Move = {
  room: string;
  id: string;
  revision: number;
  kind: "put" | "award";
  amount?: number;
  recipient?: string;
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
      revision: 0,
      started: false,
      pot: 0,
      seats: [{ id: host, name, balance: stack }],
      history: [] as string[],
    },
    receipts: new Map<string, number>(),
  };
}
export type Ledger = ReturnType<typeof create>;
export type Table = Ledger["table"];

export function approve(t: Table, id: string, name: string) {
  if (t.started || t.seats.some((s) => s.id === id))
    throw Error("Seat unavailable.");
  if (!Number.isSafeInteger(t.stack * (t.seats.length + 1)))
    throw Error("Total too large.");
  t.seats.push({ id, name, balance: t.stack });
  t.revision++;
}
export function start(t: Table) {
  if (t.started || t.seats.length < 2) throw Error("Approve a friend first.");
  t.started = true;
  t.revision++;
}
export function move({ table: t, receipts }: Ledger, actor: string, m: Move) {
  const seat = t.seats.find((s) => s.id === actor);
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
  const label = (s: typeof seat) => s.name + " #" + (t.seats.indexOf(s) + 1);
  let entry: string;
  if (m.kind === "put") {
    const n = m.amount;
    if (!n || !Number.isSafeInteger(n) || n < 1 || n > seat.balance)
      throw Error("Choose a whole number within your balance.");
    seat.balance -= n;
    t.pot += n;
    entry = label(seat) + " added " + n;
  } else if (m.kind === "award") {
    const winner = t.seats.find((s) => s.id === m.recipient);
    if (actor !== t.host || !winner || !t.pot)
      throw Error("Cannot award this pot.");
    entry = label(winner) + " won " + t.pot;
    winner.balance += t.pot;
    t.pot = 0;
  } else throw Error("Unknown move.");
  if (
    t.pot < 0 ||
    t.seats.some((s) => s.balance < 0) ||
    t.seats.reduce((sum, s) => sum + s.balance, t.pot) !==
      t.stack * t.seats.length
  )
    throw Error("Invalid total.");
  t.history = [entry, ...t.history.slice(0, 19)];
  receipts.set(key, ++t.revision);
  return t.revision;
}
