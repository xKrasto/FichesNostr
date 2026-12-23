import test from "node:test";
import assert from "node:assert/strict";
import { create, approve, start, move } from "./ledger.ts";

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
