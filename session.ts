import { tr, bindText } from "./i18n";
import type { Table } from "./ledger";

const el = (id: string) => document.getElementById(id)!;

export function updateSummary(t: Table) {
  const total = t.total ?? t.stack * t.seats.length;
  el("totals").textContent = t.seats.length + tr(" players · ") + total + tr(" chips · ") + t.pot + tr(" in pot");
  el("resultsRows").replaceChildren(...t.seats.map((seat, i) => {
    const row = document.createElement("tr");
    const funded = t.funding?.[i];
    const net = funded == null ? null : seat.balance - funded;
    for (const value of [seat.name + " #" + (i + 1), funded ?? "—", seat.balance,
      net == null ? "—" : (net > 0 ? "+" : "") + net]) {
      const cell = document.createElement("td");
      cell.textContent = String(value);
      row.append(cell);
    }
    return row;
  }));
  el("sessionNote").textContent = t.funding
    ? tr("In includes starting chips, rebuys and adjustments. Net is the current stack minus chips in.") +
      (t.pot ? tr(" Chips in the pot are still unassigned.") : "")
    : tr("This older game has no funding records. Only current stacks are available.");
}

export function setupWakeLock() {
  const toggle = el("awake") as HTMLInputElement;
  const status = el("awakeStatus");
  if (!navigator.wakeLock) {
    toggle.disabled = true;
    bindText(status, "Screen wake lock is unavailable in this browser.");
    return;
  }
  let lock: WakeLockSentinel | undefined;
  let requesting = false;
  async function sync() {
    if (!toggle.checked || document.hidden) {
      const old = lock;
      lock = undefined;
      bindText(status, "");
      await old?.release();
      return;
    }
    if (requesting || lock && !lock.released) return;
    requesting = true;
    try {
      const next = await navigator.wakeLock.request("screen");
      if (!toggle.checked || document.hidden) return await next.release();
      lock = next;
      bindText(status, "Active while this tab is visible.");
      next.addEventListener("release", () => {
        if (lock !== next) return;
        lock = undefined;
        if (!document.hidden && toggle.checked) {
          toggle.checked = false;
          bindText(status, "Screen lock released by your device. Turn on to retry.");
        }
      });
    } catch {
      toggle.checked = false;
      bindText(status, "Could not keep the screen awake. Check device power settings.");
    } finally {
      requesting = false;
    }
  }
  toggle.onchange = sync;
  document.addEventListener("visibilitychange", sync);
}

export function animateTable(before: Table, after: Table) {
  if (document.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches ||
      after.seats.length !== before.seats.length || after.revision !== before.revision + 1) return;
  const rows = [...document.querySelectorAll<HTMLElement>("#seats .row")];
  const pot = el("pot");
  const changes = after.seats.map((s, i) => s.balance - before.seats[i].balance);
  const from = changes.findIndex(n => n < 0);
  const to = changes.findIndex(n => n > 0);
  function fly(item: HTMLElement, start: HTMLElement, end: HTMLElement) {
    const a = start.getBoundingClientRect(), b = end.getBoundingClientRect();
    const dx = a.left + a.width / 2 - b.left - b.width / 2;
    const dy = a.top + a.height / 2 - b.top - b.height / 2;
    return item.animate([
      { transform: "translate(" + dx + "px," + dy + "px) scale(.8)" },
      { transform: "translate(0,0) scale(1)" }
    ], { duration: 420, easing: "cubic-bezier(.2,.7,.25,1)" });
  }
  function chips(start: HTMLElement, end: HTMLElement) {
    const chip = document.createElement("div");
    chip.className = "flyingChip";
    const rect = end.getBoundingClientRect();
    chip.style.left = rect.left + rect.width / 2 - 10 + "px";
    chip.style.top = rect.top + rect.height / 2 - 10 + "px";
    document.body.append(chip);
    fly(chip, start, end).finished.finally(() => chip.remove());
  }
  function pulse(node: HTMLElement, gain: boolean) {
    node.animate([{}, { transform: "scale(1.18)", color: gain ? "#39bf90" : "#ef986b" }, {}],
      { duration: 490 });
  }
  changes.forEach((delta, i) => {
    if (!delta) return;
    pulse(rows[i].querySelector("b")!, delta > 0);
    if (delta < 0 && after.pot > before.pot) chips(rows[i], pot);
    if (delta > 0 && after.pot < before.pot) chips(pot, rows[i]);
  });
  if (after.pot !== before.pot) pulse(pot, after.pot > before.pot);
  else if (from >= 0 && to >= 0) chips(rows[from], rows[to]);
  const dealer = document.querySelector<HTMLElement>("#seats .dealer");
  const old = before.poker?.dealer ?? -1;
  if (dealer && old >= 0 && old !== after.poker?.dealer) fly(dealer, rows[old], dealer);
}
