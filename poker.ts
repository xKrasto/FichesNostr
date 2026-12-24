import type { Table, Move } from "./ledger";

export type Hand = {
  live: number[];
  pending: number[];
  paid: number[];
  committed: number[];
  acted: number[];
  pots: { name: string; amount: number; eligible: number[] }[];
  street: number;
  blind: number;
  high: number;
  minimum: number;
  small: number;
  big: number;
};

function next(seats: number[], after: number) {
  return seats.find(i => i > after) ?? seats[0];
}

export function limit(t: Table, h: Hand) {
  const i = t.turn!;
  if (!h.committed) return Math.min(...h.live.map(j => t.seats[j].balance + h.paid[j]));
  if (!h.live.some(j => j !== i && t.seats[j].balance) ||
      (h.acted.includes(i) && h.high - h.paid[i] < h.minimum)) return h.high;
  return t.seats[i].balance + h.paid[i];
}

function showdown(t: Table, h: Hand) {
  t.turn = null;
  if (!h.committed) return "";
  const [first, second = 0] = [...h.committed].sort((a,b) => b-a);
  const refund = first - second;
  const leader = h.committed.indexOf(first);
  if (refund) {
    h.committed[leader] -= refund;
    t.seats[leader].balance += refund;
    t.pot -= refund;
    t.contributed[leader] = Math.max(0, (t.contributed[leader] ?? 0) - refund);
  }
  // Odd chips from earlier hands belong to the main pot only.
  const carry = t.pot - h.committed.reduce((sum, n) => sum + n, 0);
  // Folded chips count toward each layer, but never confer eligibility.
  const levels = [...new Set(h.committed)].sort((a,b) => a-b);
  let base = 0;
  for (const level of levels) {
    if (!level) continue;
    const amount = (level - base) * h.committed.filter(n => n >= level).length;
    const eligible = h.live.filter(i => h.committed[i] >= level);
    const last = h.pots.at(-1);
    if (last && (!eligible.length || last.eligible.length === eligible.length))
      last.amount += amount;
    else h.pots.push({ name: last ? "Side pot " + h.pots.length : "Main pot",
      amount, eligible: eligible.length ? eligible : h.live });
    base = level;
  }
  if (carry) {
    if (h.pots.length) h.pots[0].amount += carry;
    else h.pots.push({ name: "Main pot", amount: carry, eligible: h.live });
  }
  return refund ? " · Returned " + refund + " uncalled to #" + (leader + 1) : "";
}

export function beginHand(t: Table, poker: NonNullable<Table["poker"]>, small: number, big: number) {
  const live = t.seats.flatMap((s, i) => s.balance && !t.blocked?.includes(s.id) ? [i] : []);
  if (live.length < 2) throw Error("At least two players need chips.");
  if (!Number.isSafeInteger(small) || !Number.isSafeInteger(big) ||
      small < 0 || big < small || (!!big !== !!small))
    throw Error("Use two positive blinds with small ≤ big, or zero for both.");
  const dealer = next(live, poker.dealer);
  const sb = live.length === 2 ? dealer : next(live, dealer);
  const bb = next(live, sb);
  const paid = t.seats.map(() => 0);
  paid[sb] = Math.min(small, t.seats[sb].balance);
  paid[bb] = Math.min(big, t.seats[bb].balance);
  t.seats[sb].balance -= paid[sb];
  t.seats[bb].balance -= paid[bb];
  t.pot += paid[sb] + paid[bb];
  t.contributed = t.seats.map(() => 0);
  t.contributed[sb] += paid[sb];
  t.contributed[bb] += paid[bb];
  poker.dealer = dealer;
  const pending = live.filter(i => t.seats[i].balance > 0);
  poker.hand = { live, pending, paid, blind: big, high: big, minimum: big || 1, street: 0,
    committed: [...paid], acted: [], pots: [],
    small: small ? sb : -1, big: big ? bb : -1 };
  if (pending.length < 2) poker.hand.high = Math.max(...paid);
  const closed = !pending.length || (pending.length === 1 && paid[pending[0]] === poker.hand.high);
  if (!closed) t.turn = next(pending, big ? bb : dealer);
  return "Dealer #" + (dealer + 1) + (big ? " · SB #" + (sb + 1) + " posted " + paid[sb] +
    " · BB #" + (bb + 1) + " posted " + paid[bb] : " · No blinds") +
    (closed ? showdown(t, poker.hand) : "");
}

export function bet(t: Table, h: Hand, i: number, m: Move) {
  const due = h.high - h.paid[i];
  let action: string;
  if (m.kind === "fold") {
    h.live = h.live.filter(j => j !== i);
    action = "folded";
  } else {
    let cost = Math.min(due, t.seats[i].balance);
    if (m.kind === "raise") {
      const target = m.amount;
      const max = limit(t, h);
      if (!target || !Number.isSafeInteger(target) || target <= h.high || target > max ||
          (target < h.high + h.minimum && target !== max))
        throw Error("Choose a valid raise total.");
      cost = target - h.paid[i];
      action = (h.high ? "raised to " : "bet ") + target;
      if (target - h.high >= h.minimum) {
        h.minimum = target - h.high;
        h.acted = [];
      }
      h.high = target;
      h.pending = h.live.filter(j => t.seats[j].balance > 0);
    } else {
      if (due && m.kind !== "call") throw Error("Call or fold.");
      if (!due && m.kind !== "check") throw Error("Nothing to call.");
      action = due ? "called " + cost : "checked";
    }
    t.seats[i].balance -= cost;
    h.paid[i] += cost;
    t.contributed[i] = (t.contributed[i] ?? 0) + cost;
    if (h.committed) h.committed[i] += cost;
    h.acted?.push(i);
    if (!t.seats[i].balance) action += " (all-in)";
    t.pot += cost;
  }
  h.pending = h.pending.filter(j => j !== i);
  const funded = h.live.filter(j => t.seats[j].balance > 0);
  if (funded.length === 1) h.high = Math.max(...h.live.map(j => h.paid[j]));
  if (h.live.length === 1 || !funded.length ||
      (funded.length === 1 && h.paid[funded[0]] >= h.high))
    return action + showdown(t, h);
  else if (h.pending.length) t.turn = next(h.pending, i);
  else if (h.street === 3 || (!h.committed && funded.length < h.live.length))
    return action + showdown(t, h);
  else {
    h.street++;
    h.minimum = h.big < 0 ? 1 : h.blind;
    h.high = 0;
    h.paid.fill(0);
    h.acted = [];
    h.pending = funded;
    t.turn = next(funded, t.poker!.dealer);
  }
  return action;
}
