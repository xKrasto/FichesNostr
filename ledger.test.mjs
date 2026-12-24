import test from "node:test";
import assert from "node:assert/strict";
import { create, admitLate, setSeatAccess, approve, start, move, reorderSeats } from "./ledger.ts";

function game() {
  const l = create("room", "a", "Alice", 100);
  approve(l.table, "b", "Bob");
  start(l.table);
  return l;
}
const put = { room: "room", revision: 2, id: "one", kind: "put", amount: 10 };
test("race, dropped acknowledgement, award and lock", () => {
  const l = game(),
    t = l.table;
  assert.throws(() => approve(t, "c", "Bob"));
  move(l, "a", put);
  assert.throws(() => move(l, "b", put), /changed/);
  const bob = { ...put, revision: 3, amount: 20 };
  assert.equal(move(l, "b", bob), 4);
  assert.equal(move(l, "b", bob), 4);
  assert.equal(t.pot, 30);
  assert.deepEqual(t.contributed, [10, 20]);
  const award = {
    room: "room",
    revision: 4,
    id: "win",
    kind: "award",
    recipients: ["b"],
  };
  assert.throws(() => move(l, "b", award));
  assert.throws(() => move(l, "a", { ...award, recipients: ["c"] }));
  move(l, "a", award);
  assert.equal(move(l, "b", bob), 4);
  assert.deepEqual(
    t.seats.map((s) => s.balance),
    [90, 110],
  );
  assert.equal(t.pot, 0);
  assert.deepEqual(t.contributed, [0, 0]);
  assert.equal(t.revision, 5);
  assert.throws(() => move(l, "a", { ...award, id: "again", revision: 5 }));
});
test("split pot evenly and keep indivisible chips in the pot", () => {
  const l = game();
  move(l, "a", put);
  move(l, "b", { ...put, id: "two", revision: 3, amount: 21 });
  const award = {
    room: "room", revision: 4, id: "split", kind: "award", recipients: ["b", "a"],
  };
  move(l, "a", award);
  assert.deepEqual(l.table.seats.map((s) => s.balance), [105, 94]);
  assert.equal(l.table.pot, 1);
  assert.deepEqual(l.table.contributed, [0, 0]);
  assert.match(l.table.history[0], /Bob #2, Alice #1 split 31 \(15 each, 1 left in pot\)/);
  assert.throws(() => move(l, "a", { ...award, id: "dup", revision: 5, recipients: ["b", "b"] }));
  assert.throws(() => move(l, "a", { ...award, id: "empty", revision: 5, recipients: [] }));
});
test("invalid actions leave the ledger intact", () => {
  const l = game();
  for (const amount of [0, -1, 0.5, 101, 2 ** 53, NaN, "5"])
    assert.throws(() => move(l, "b", { ...put, amount }));
  assert.throws(() => move(l, "c", put));
  assert.throws(() => move(l, "a", { ...put, room: "other" }));
  assert.deepEqual(l, game());
});
test("same names are separate seats", () => {
  const l = create("room", "a", "Alex", 100);
  approve(l.table, "b", "Alex");
  start(l.table);
  move(l, "b", put);
  assert.deepEqual(
    l.table.seats.map((s) => s.balance),
    [100, 90],
  );
});
test("host reorders seats while keeping balances and turn", () => {
  const lobby = create("room", "a", "Alice", 100);
  approve(lobby.table, "b", "Bob");
  reorderSeats(lobby.table, ["b", "a"]);
  assert.deepEqual(lobby.table.seats.map((s) => s.id), ["b", "a"]);
  assert.equal(lobby.table.revision, 2);

  const l = create("room", "a", "Alice", 100);
  approve(l.table, "b", "Bob");
  approve(l.table, "c", "Charlie");
  start(l.table, false, "ordered");
  const reorder = { room: "room", revision: 3, id: "order", kind: "reorder", order: ["c", "a", "b"] };
  assert.throws(() => move(l, "b", reorder), /host/);
  assert.throws(() => move(l, "a", { ...reorder, order: ["a", "a", "b"] }));
  assert.throws(() => move(l, "a", { ...reorder, order: ["a", "b"] }));
  assert.throws(() => move(l, "a", { ...reorder, order: ["a", "b", "x"] }));
  assert.deepEqual(l.table.seats.map((s) => s.id), ["a", "b", "c"]);
  assert.equal(move(l, "a", reorder), 4);
  assert.deepEqual(l.table.seats.map((s) => s.id), ["c", "a", "b"]);
  assert.equal(l.table.turn, 1);
  assert.match(l.table.history[0], /Charlie #1, Alice #2, Bob #3/);
  // Alice is still the current player after changing seats.
  assert.equal(move(l, "a", { room: "room", revision: 4, id: "play", kind: "put", amount: 10 }), 5);
  assert.equal(l.table.turn, 2);
  assert.equal(l.table.pot, 10);
  assert.deepEqual(l.table.contributed, [0, 10, 0]);
  // Undo restores the previous move (the put).
  move(l, "a", { room: "room", revision: 5, id: "undo1", kind: "undo" });
  assert.equal(l.table.pot, 0);
  assert.equal(l.table.turn, 1);
  assert.deepEqual(l.table.contributed, [0, 0, 0]);
  // Undo again is blocked after a single undo, so test reorder undo separately.
  const u = create("room", "a", "Alice", 100);
  approve(u.table, "b", "Bob");
  start(u.table, false, "ordered");
  move(u, "a", { ...reorder, revision: 2, id: "swap", order: ["b", "a"] });
  assert.equal(u.table.turn, 1);
  move(u, "a", { room: "room", revision: 3, id: "undo", kind: "undo" });
  assert.deepEqual(u.table.seats.map((s) => s.id), ["a", "b"]);
  assert.equal(u.table.turn, 0);
});
test("players can toggle AFK without changing chips or turns", () => {
  const l = game();
  assert.equal(move(l, "a", { room: "room", revision: 2, id: "afk", kind: "afk", afk: true }), 3);
  assert.equal(l.table.seats[0].afk, true);
  assert.equal(l.table.seats[1].afk, false);
  assert.match(l.table.history[0], /Alice #1 is AFK/);
  assert.throws(() => move(l, "b", { room: "room", revision: 3, id: "invalid", kind: "afk", afk: "yes" }), /AFK status/);
  assert.equal(move(l, "b", { room: "room", revision: 3, id: "back", kind: "afk", afk: false }), 4);
  assert.match(l.table.history[0], /Bob #2 is back/);
  move(l, "a", { room: "room", revision: 4, id: "undo", kind: "undo" });
  assert.equal(l.table.seats[0].afk, true);
  assert.equal(l.table.seats[1].afk, false);
  const o = create("room", "a", "Alice", 100);
  approve(o.table, "b", "Bob");
  start(o.table, false, "ordered");
  move(o, "a", { room: "room", revision: 2, id: "afk", kind: "afk", afk: true });
  assert.equal(o.table.turn, 0);
  assert.equal(o.table.seats[0].afk, true);
});
test("poker hand state follows players when seats are reordered", () => {
  const l = create("room", "a", "Alice", 100);
  approve(l.table, "b", "Bob");
  approve(l.table, "c", "Charlie");
  start(l.table, false, "poker");
  move(l, "a", { room: "room", revision: 3, id: "deal", kind: "deal", small: 10, big: 20 });
  const t = l.table;
  assert.equal(t.turn, 0);
  assert.deepEqual(t.seats.map((s) => s.balance), [100, 90, 80]);
  assert.deepEqual(t.contributed, [0, 10, 20]);
  assert.equal(t.poker.dealer, 0);
  assert.equal(t.poker.hand.small, 1);
  assert.equal(t.poker.hand.big, 2);
  move(l, "a", { room: "room", revision: 4, id: "order", kind: "reorder", order: ["c", "b", "a"] });
  assert.deepEqual(t.seats.map((s) => s.id), ["c", "b", "a"]);
  assert.deepEqual(t.seats.map((s) => s.balance), [80, 90, 100]);
  assert.deepEqual(t.contributed, [20, 10, 0]);
  assert.equal(t.turn, 2);
  assert.equal(t.poker.dealer, 2);
  assert.equal(t.poker.hand.small, 1);
  assert.equal(t.poker.hand.big, 0);
  assert.deepEqual(t.poker.hand.paid, [20, 10, 0]);
  assert.deepEqual(t.poker.hand.committed, [20, 10, 0]);
  assert.deepEqual(t.poker.hand.pending, [0, 1, 2]);
  // Alice is still to act and calls from her remapped seat.
  move(l, "a", { room: "room", revision: 5, id: "call", kind: "call" });
  assert.equal(t.pot, 50);
  assert.deepEqual(t.contributed, [20, 10, 20]);
  assert.equal(t.seats[2].balance, 80);
  assert.equal(t.turn, 0);
  assert.equal(t.seats[t.turn].id, "c");
});
test("poker contributions mirror hand commitments through refunds and pots", () => {
  const l = create("room", "a", "Alice", 100);
  approve(l.table, "b", "Bob");
  approve(l.table, "c", "Charlie");
  start(l.table, false, "poker");
  const t = l.table;
  move(l, "a", { room: "room", revision: 3, id: "short", kind: "adjust", target: "c", amount: -70 });
  move(l, "a", { room: "room", revision: 4, id: "deal", kind: "deal", small: 10, big: 20 });
  assert.deepEqual(t.contributed, [0, 10, 20]);
  // Alice raises to 50; Bob folds; Charlie calls all-in for less than 50.
  move(l, "a", { room: "room", revision: 5, id: "raise", kind: "raise", amount: 50 });
  move(l, "b", { room: "room", revision: 6, id: "fold", kind: "fold" });
  move(l, "c", { room: "room", revision: 7, id: "call", kind: "call" });
  assert.deepEqual(t.poker.hand.committed, [30, 10, 30]);
  assert.deepEqual(t.contributed, [30, 10, 30]);
  // The uncalled 20 comes back to Alice.
  assert.equal(t.pot, 70);
  assert.deepEqual(t.contributed, [30, 10, 30]);
  assert.deepEqual(t.seats.map((s) => s.balance), [70, 90, 0]);
  move(l, "a", { room: "room", revision: 8, id: "win", kind: "award", recipients: ["a"] });
  assert.equal(t.poker.hand, null);
  assert.equal(t.pot, 0);
  assert.deepEqual(t.contributed, [0, 0, 0]);
  assert.deepEqual(t.seats.map((s) => s.balance), [140, 90, 0]);
});

test("lobby removal blocks a returning identity and keeps seat arrays aligned", () => {
  const { table: t } = game();
  const lobby = create("room", "a", "Alice", 100).table;
  approve(lobby, "b", "Bob");
  approve(lobby, "c", "Carol");
  setSeatAccess(lobby, "b", false, 2);
  assert.deepEqual(lobby.seats.map(s => s.id), ["a", "c"]);
  assert.deepEqual(lobby.contributed, [0, 0]);
  assert.deepEqual(lobby.funding, [100, 100]);
  assert.equal(lobby.total, 200);
  assert.throws(() => approve(lobby, "b", "Bob"));
  assert.throws(() => setSeatAccess(t, "a", false, t.revision));
});

test("revocation survives undo and reload without changing committed chips", () => {
  const l = game();
  move(l, "b", put);
  const t = l.table;
  assert.throws(() => setSeatAccess(t, "b", false, 2));
  setSeatAccess(t, "b", false, 3);
  assert.equal(t.pot, 10);
  assert.equal(t.seats[1].balance, 90);
  assert.equal(move(l, "b", put), 3);
  move(l, "a", { ...put, id: "undo", kind: "undo", revision: 4 });
  const restored = structuredClone(l);
  assert.equal(restored.table.pot, 0);
  assert.throws(() => move(restored, "b", { ...put, id: "next", revision: 5 }), /revoked/);
  setSeatAccess(restored.table, "b", true, 5);
  move(restored, "b", { ...put, id: "next", revision: 6 });
  assert.equal(restored.table.pot, 10);
});

test("late admission adds funding without changing a live turn, bets or old balances", () => {
  const l = game(), t = l.table;
  move(l, "a", { ...put, kind: "ordered" });
  move(l, "a", { ...put, id: "bet", revision: 3 });
  const before = structuredClone(t);
  for (const amount of [0, -1, 0.1, NaN, Number.MAX_SAFE_INTEGER])
    assert.throws(() => admitLate(l, "c", "Carol", amount));
  assert.deepEqual(t, before);
  admitLate(l, "c", "Carol", 75);
  assert.deepEqual(t.seats.slice(0, 2), before.seats);
  assert.equal(t.turn, 1);
  assert.equal(t.pot, 10);
  assert.equal(t.total, 275);
  assert.deepEqual(t.funding, [100, 100, 75]);
  assert.deepEqual(t.contributed, [10, 0, 0]);
  assert.throws(() => admitLate(l, "c", "Carol", 75));
  assert.throws(() => move(l, "a", { ...put, id: "undo", kind: "undo", revision: t.revision }));
  move(l, "b", { ...put, kind: "pass", revision: t.revision });
  assert.equal(t.turn, 2);
});

test("late admission respects lock, kicked identities and active poker hands", () => {
  const l = game(), t = l.table;
  t.lateLocked = true;
  assert.throws(() => admitLate(l, "c", "Carol", 100));
  t.lateLocked = false;
  setSeatAccess(t, "b", false, t.revision);
  assert.throws(() => admitLate(l, "b", "Bob", 100));
  admitLate(l, "d", "Dana", 100);
  move(l, "a", { ...put, kind: "poker", revision: t.revision });
  move(l, "a", { ...put, id: "deal", kind: "deal", small: 0, big: 0, revision: t.revision });
  assert.deepEqual(t.poker.hand.live, [0, 2]);
  assert.throws(() => admitLate(l, "c", "Carol", 100), /settled/);
  move(l, "a", { ...put, id: "undo", kind: "undo", revision: t.revision });
  admitLate(l, "c", "Carol", 100);
  assert.equal(t.seats.length, 4);
});

test("late buy-in preserves unknown legacy funding", () => {
  const l = game();
  delete l.table.funding;
  admitLate(l, "c", "Carol", 75);
  assert.deepEqual(l.table.funding, [null, null, 75]);
});

test("only the host can reset unequal contributions and undo the refund", () => {
  const l = game(), t = l.table;
  move(l, "a", put);
  move(l, "b", { ...put, revision: 3, amount: 25 });
  const reset = { room: "room", revision: 4, id: "reset", kind: "reset" };
  assert.throws(() => move(l, "b", reset));
  move(l, "a", reset);
  assert.deepEqual(t.seats.map(s => s.balance), [100, 100]);
  assert.deepEqual(t.contributed, [0, 0]);
  assert.equal(t.pot, 0);
  move(l, "a", { ...reset, revision: 5, kind: "undo", id: "undo" });
  assert.deepEqual(t.contributed, [10, 25]);
  assert.equal(t.pot, 35);
});
