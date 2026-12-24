import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "msedge" });
console.log(browser.version());
const subs = new Map();
const nostr = process.argv[2] !== "rtc";
let dropHost = false, dropGuest = false;
const traffic = new Map();
let silent, holdReplies = false;
const replies = [];
const hostConnections = [];
const pendingProbes = new Set();
const responded = new Set();
async function until(condition) {
  const deadline = Date.now() + 5000;
  while (!condition()) {
    assert.ok(Date.now() < deadline, "Relay event timed out");
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}
async function phone(context) {
  context ??= await browser.newContext({ viewport: { width: 375, height: 740 } });
  const page = await context.newPage();
  page.setDefaultTimeout(18000);
  page.on("pageerror", (e) => console.error(e.name));
  if (nostr)
    await page.addInitScript(() => {
      window.RTCPeerConnection = undefined;
    });
  else
    await page.addInitScript(() => {
      const send = RTCDataChannel.prototype.send;
      RTCDataChannel.prototype.send = function (data) {
        if (window.dropPackets) {
          const key = Object.keys(localStorage).find(k => k.startsWith("pending:guest:"));
          const move = key && JSON.parse(localStorage.getItem(key));
          const payload = typeof data === "string" ? data : new TextDecoder().decode(data);
          if (move && payload.includes(move.id)) {
            window.droppedMove = move.id;
            return;
          }
        }
        return send.call(this, data);
      };
    });
  await page.routeWebSocket(/^wss:/, (ws) => {
    if (nostr && page === a) hostConnections.push(ws);
    const filters = new Map();
    subs.set(ws, filters);
    ws.onClose(() => subs.delete(ws));
    ws.onMessage((raw) => {
      const [type, data, f] = JSON.parse(raw);
      if (type === "REQ") {
        if (ws === silent) return;
        if (page === a && f.limit === 0) pendingProbes.add(data);
        filters.set(data, f[nostr ? "#p" : "#x"]);
        ws.send(JSON.stringify(["EOSE", data]));
      }
      if (type === "CLOSE") {
        if (pendingProbes.delete(data)) responded.add(ws);
        filters.delete(data);
      }
      if (type === "EVENT") {
        if (nostr) {
          traffic.set(data.id, Buffer.byteLength(raw));
          assert.equal(data.kind, 21111);
          assert.ok(!raw.includes('"Alice"') && !raw.includes('"Bob"'));
          if ((dropHost && page === a) || (dropGuest && page === b)) return;
        }
        const topic = data.tags.find((t) => t[0] === (nostr ? "p" : "x"))[1];
        for (const [client, requests] of subs)
          for (const [id, topics] of requests)
            if (topics.includes(topic)) {
              const deliver = () => client.send(JSON.stringify(["EVENT", id, data]));
              if (holdReplies && page === a) replies.push(deliver);
              else deliver();
            }
      }
    });
  });
  return page;
}
const a = await phone();
let b = await phone();
async function downloadSummary(page) {
  const download = page.waitForEvent("download");
  await page.click("#exportSummary");
  const file = await download;
  const { readFile } = await import("node:fs/promises");
  const raw = await readFile(await file.path(), "utf8");
  assert.ok(!raw.includes(page.url().split("uuid=")[1].split(".")[1]));
  return JSON.parse(raw);
}
try {
  await a.clock.install();
  if (nostr) await b.clock.install();
  await a.goto("http://localhost:4173/peerfiches/");
  await b.goto(a.url());
  const site = "http://localhost:4173/**";
  for (const page of [a, b]) await page.route(site, (route) => route.abort());
  await a.click("#createTable");
  await a.fill("#name", "Alice");
  if (!nostr) {
    await a.click("#advanced summary");
    await a.selectOption("#mode", "rtc");
  }
  await a.click("#enter");
  await a.waitForSelector("#copy");
  const duplicate = await a.context().newPage();
  await duplicate.goto(a.url());
  await duplicate.fill("#name", "Alice");
  await duplicate.click("#enter");
  await duplicate.waitForSelector('#status:has-text("already open")');
  await duplicate.close();
  await a.clock.fastForward(25000);
  console.log(await a.innerText("#status"));
  assert.doesNotMatch(await a.innerText("#status"), /timed out/i);
  assert.match(await a.innerText("#health"), /[1-3] relays open/);
  await b.click("#joinTable");
  await b.fill("#link", a.url());
  await b.click("#open");
  assert.equal(await b.innerText("#enter"), "Request seat");
  await b.fill("#name", "Bob");
  await b.click("#enter");
  await a.locator("#seats").getByRole("button", { name: /Approve Bob/ }).click();
  await a.click("#initialMode");
  await a.click('#modePicker [value="ordered"]');
  assert.equal(await a.innerText("#initialMode"), "Ordered turns");
  await a.click("#initialMode");
  await a.click('#modePicker [value="free"]');
  await a.click("#lateInfo");
  assert.ok(await a.isVisible("#lateHint"));
  await a.click("#lateInfo");
  for (const page of [a, b]) {
    assert.match(
      await page.textContent("#events"),
      nostr
        ? /Encrypted peer message received/
        : /Bundled remote candidates · (host|srflx)/,
    );
  }
  for (const page of [a, b]) {
    assert.ok(await page.isHidden("#diagnostics"));
    assert.ok(await page.isHidden("#connectionTest"));
  }
  await b.dispatchEvent("#ping", "click");
  await b.waitForFunction(() => document.querySelector("#results").textContent.includes("20/20 \u00b7 0 duplicates"));
  console.log(await b.textContent("#results"));
  if (nostr) {
    const c = await phone();
    await c.goto(a.url());
    await c.fill("#name", "Carol");
    await c.click("#enter");
    await a.getByRole("button", { name: /Approve Carol/ }).click();
    await c.waitForSelector('#seats:has-text("Carol")');
    a.once("dialog", dialog => dialog.accept());
    await a.locator("#seats .row").filter({ hasText: "Carol" }).getByText("Remove").click();
    await c.waitForSelector('#connectionNote:has-text("Access revoked")');
    await c.reload();
    await c.waitForSelector('#status:has-text("Access revoked")');
    assert.equal(await a.locator("#seats .row").count(), 2);
    await c.close();
  }
  await a.click("#start");
  await b.waitForSelector("#amount:enabled");
  assert.ok(await b.isDisabled("#put"));
  if (nostr) {
    traffic.clear();
    await b.clock.runFor(19000);
    console.log("Idle publishes in 19 seconds per relay", traffic.size);
    assert.equal(traffic.size, 0);
    await b.clock.runFor(5000);
    await b.waitForTimeout(250);
    console.log("Idle publishes and bytes through 24 seconds", traffic.size, [
      ...traffic.values(),
    ]);
    assert.equal(traffic.size, 2);
    assert.ok(Math.max(...traffic.values()) < 850);
    dropHost = true;
  }
  await a.click("#all");
  assert.equal(await a.inputValue("#amount"), "100");
  await a.click("#clear");
  assert.ok(await a.isDisabled("#put"));
  await a.click('[data-chip="5"]');
  await a.click('[data-chip="5"]');
  await a.click("#put");
  if (nostr) {
    await a.waitForSelector('#pot:text-is("10")');
    await b.waitForTimeout(200);
    assert.equal(await b.innerText("#pot"), "0");
    dropHost = false;
    await a.evaluate(() => window.dispatchEvent(new Event("online")));
    await a.clock.runFor(200);
  }
  await b.waitForSelector('#pot:text-is("10")');
  await b.fill("#amount", "20");
  dropHost = dropGuest = nostr;
  if (!nostr) await b.evaluate(() => {
    window.droppedMove = null;
    window.dropPackets = true;
  });
  await b.click("#put");
  if (nostr) {
    // Lose the online handshake while the original retry is still scheduled.
    await b.evaluate(() => window.dispatchEvent(new Event("online")));
    await b.clock.runFor(16000);
    assert.equal(await a.innerText('#pot'), '10');
    dropGuest = false;
    await b.clock.runFor(8000);
  } else {
    await b.waitForFunction(() => window.droppedMove);
    assert.ok(await b.isVisible("#resend"));
    assert.equal(await a.innerText("#pot"), "10");
    await b.evaluate(() => { window.dropPackets = false; });
  }
  await a.waitForSelector('#pot:text-is("30")');
  if (nostr) {
    // The host committed the move, but no receipt reached the guest.
    await a.unroute(site);
    await a.reload();
    await a.waitForSelector('#pot:text-is("30")');
    assert.ok(await b.isVisible("#resend"));
    const context = b.context();
    const invite = b.url();
    await b.waitForFunction(async () =>
      (await navigator.serviceWorker.getRegistration())?.active?.state === "activated");
    await b.close();
    await context.setOffline(true);
    b = await phone(context);
    await b.clock.install({ time: new Date(await a.evaluate(() => Date.now())) });
    await b.goto(invite);
    await b.fill("#name", "Bob");
    await b.click("#enter");
    await b.waitForSelector('#connectionNote:has-text("Saved")');
    assert.ok(await b.isDisabled("#amount"));
    await b.click("#lastSummary");
    const report = await downloadSummary(b);
    assert.equal(report.unassignedPot, 10);
    assert.equal(report.unconfirmedMove, true);
    assert.match(report.source, /stale/);
    await b.click("#closeSheet");
    dropHost = false;
    await context.setOffline(false);
    await b.evaluate(() => window.dispatchEvent(new Event("online")));
    await b.waitForSelector("#amount:enabled");
    assert.ok(!await b.evaluate(() => Object.keys(localStorage).some(k => k.startsWith("pending:guest:"))));
    console.log("Offline reopen, export and durable receipt recovery passed");
  }
  await b.waitForSelector('#pot:text-is("30")');
  for (const p of [a, b]) {
    assert.deepEqual(await p.locator("#seats b").allTextContents(), ["10", "20"]);
    assert.deepEqual(await p.locator("#seats .stack").allTextContents(), ["Stack 90", "Stack 80"]);
  }
  await b.waitForSelector("#resend", { state: "hidden" });
  await a.click("#menu");
  await a.click("#openSummary");
  const report = await downloadSummary(a);
  assert.equal(report.transactions.length, 2);
  assert.equal(report.unassignedPot, 30);
  assert.deepEqual(report.players.map(p => p.stack), [90, 80]);
  await a.click("#closeSheet");
  await a.click("#openAward");
  await a.click('#seats button[aria-label^="Bob #2,"]');
  await a.click("#award");
  await b.waitForSelector('#history:has-text("Bob #2 won 30")', { state: "attached" });
  await a.unroute(site);
  await a.reload();
  for (const p of [a, b]) {
    await p.waitForSelector('#pot:text-is("0")');
    assert.deepEqual(await p.locator("#seats b").allTextContents(), [
      "0",
      "0",
    ]);
    assert.deepEqual(await p.locator("#seats .stack").allTextContents(), [
      "Stack 90",
      "Stack 110",
    ]);
  }
  await b.click('[data-chip="10"]');
  await b.click('[data-chip="10"]');
  holdReplies = nostr;
  await b.click("#put");
  await a.waitForSelector('#pot:text-is("20")');
  if (nostr) {
    await b.clock.pauseAt(new Date(await b.evaluate(() => Date.now() + 500)));
    await until(() => replies.length > 0);
    holdReplies = false;
    await a.fill("#amount", "5");
    await a.click("#put");
    await b.waitForSelector('#pot:text-is("25")');
    assert.ok(await b.isVisible("#resend"));
    for (const deliver of replies) deliver();
    await b.waitForSelector("#resend", { state: "hidden" });
    assert.equal(await b.innerText("#pot"), "25");
    // Undo must survive an older success receipt arriving after the reversal.
    await b.clock.resume();
    replies.length = 0;
    await b.fill("#amount", "10");
    holdReplies = true;
    await b.click("#put");
    await a.waitForSelector('#pot:text-is("35")');
    await b.clock.pauseAt(new Date(await b.evaluate(() => Date.now() + 500)));
    await until(() => replies.length > 0);
    holdReplies = false;
    a.once("dialog", dialog => dialog.accept());
    await a.dispatchEvent("#undo", "click");
    await b.waitForSelector('#history:has-text("Undid:")', { state: "attached" });
    await b.waitForSelector('#pot:text-is("25")');
    assert.ok(await b.isVisible("#resend"));
    for (const deliver of replies) deliver();
    await b.waitForSelector("#resend", { state: "hidden" });
    assert.equal(await b.innerText("#pot"), "25");
    assert.deepEqual(await b.locator("#seats .stack").allTextContents(), ["Stack 85", "Stack 90"]);
    const count = hostConnections.length;
    silent = hostConnections.at(-1);
    responded.clear();
    const healthy = hostConnections.filter(ws => ws !== silent && subs.has(ws));
    assert.ok(healthy.length);
    await a.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await until(() => healthy.every(ws => responded.has(ws)));
    await a.clock.runFor(27000);
    await until(() => hostConnections.length > count && !subs.has(silent));
    assert.equal(hostConnections.length, count + 1);
    assert.ok(!subs.has(silent));
    console.log("Reordered acknowledgement and silent relay recovery passed");
  } else {
    await b.waitForSelector('#pot:text-is("20")');
    for (const p of [a, b]) {
      assert.deepEqual(await p.locator("#seats b").allTextContents(), ["0", "20"]);
      assert.deepEqual(await p.locator("#seats .stack").allTextContents(), ["Stack 90", "Stack 90"]);
    }
  }
  if (nostr) {
    await b.clock.resume();
    dropHost = dropGuest = true;
    await a.clock.fastForward(65000);
    await a.waitForSelector('#seats:has-text("No signal")');
    await b.clock.fastForward(95000);
    await b.waitForSelector('#connectionNote:has-text("Host unreachable")');
    assert.ok(await b.isDisabled("#amount"));
    await b.click("#lastSummary");
    assert.match(await b.innerText("#staleNote"), /stale/);
    assert.equal(await b.locator("#resultsRows tr").count(), 2);
    await b.click("#closeSheet");
    dropHost = dropGuest = false;
    await b.evaluate(() => window.dispatchEvent(new Event("online")));
    await b.waitForSelector("#amount:enabled");
    await a.waitForSelector('#seats:has-text("No signal")', { state: "hidden" });
  }
  async function toggleAccess() {
    await a.click('#seats button[aria-label^="Bob #2,"]');
    a.once("dialog", dialog => dialog.accept());
    await a.click("#seatAccess");
  }
  const pot = await a.innerText("#pot");
  await toggleAccess();
  await b.waitForSelector('#connectionNote:has-text("Access revoked")');
  assert.ok(await b.isDisabled("#amount"));
  await b.click("#rejoin");
  await b.waitForSelector('#connectionNote:has-text("Access revoked")');
  assert.ok(await b.isDisabled("#amount"));
  await toggleAccess();
  await b.waitForSelector('#connectionNote:has-text("Access restored")');
  assert.ok(await b.isDisabled("#amount"));
  await b.click("#rejoin");
  await b.waitForSelector("#amount:enabled");
  assert.equal(await b.innerText("#pot"), pot);
  await toggleAccess();
  await b.waitForSelector('#connectionNote:has-text("Access revoked")');
  assert.equal(await a.innerText("#pot"), pot);
  await a.reload();
  await a.waitForSelector('#seats:has-text("Revoked")');
  await toggleAccess();
  await a.waitForSelector('#seats:has-text("Awaiting rejoin")');
  await b.unroute(site);
  await b.click("#rejoin");
  await b.waitForSelector("#amount:enabled");
  assert.ok(await b.isHidden("#rejoin"));
  assert.equal(await a.locator("#seats .row").count(), 2);
  assert.equal(await b.innerText("#pot"), pot);
  if (!nostr) {
    await b.evaluate(() => { window.dropPackets = true; window.droppedMove = null; });
    await b.fill("#amount", "5");
    await b.click("#put");
    await b.waitForFunction(() => window.droppedMove);
  }
  await b.click("#menu");
  b.once("dialog", dialog => dialog.accept());
  await b.click("#leaveTable");
  await a.waitForSelector('#seats:has-text("Left")');
  await b.waitForSelector("#createTable");
  assert.ok(!await b.evaluate(() => Object.keys(localStorage).some(k => k.startsWith("pending:guest:"))));
  assert.equal(await a.innerText("#pot"), pot);
  if (!nostr) {
    await b.context().setOffline(true);
    const offline = await b.context().newPage();
    await offline.goto(a.url());
    await offline.fill("#name", "Bob");
    await offline.click("#enter");
    await offline.waitForSelector('#connectionNote:has-text("Saved")');
    assert.equal(await offline.innerText("#pot"), pot);
    assert.ok(await offline.isDisabled("#amount"));
    await offline.close();
    await b.context().setOffline(false);
  }
  await a.click("#menu");
  await a.check('#lateJoin [value="locked"]');
  await a.waitForSelector("#lateJoin input:enabled");
  await a.click("#closeSheet");
  const late = await phone();
  if (nostr) await late.clock.install({ time: new Date(await a.evaluate(() => Date.now())) });
  await late.goto(a.url());
  await late.fill("#name", "Dana");
  await late.click("#enter");
  await late.waitForSelector('#status:has-text("Seats locked")');
  await a.click("#menu");
  await a.check('#lateJoin [value="approval"]');
  await a.waitForSelector("#lateJoin input:enabled");
  await a.click("#closeSheet");
  await late.reload();
  const buyIn = a.getByLabel("Starting chips for Dana");
  await buyIn.waitFor();
  assert.equal(await buyIn.inputValue(), "100");
  await buyIn.fill("75");
  if (nostr) {
    const other = await phone();
    await other.clock.install({ time: new Date(await a.evaluate(() => Date.now())) });
    await other.goto(a.url());
    await other.fill("#name", "Eve");
    await other.click("#enter");
    const request = a.locator("#requests > div").filter({ hasText: "Eve" });
    await request.waitFor();
    assert.equal(await buyIn.inputValue(), "75");
    await request.getByText("Decline").click();
    await other.waitForSelector('#status:has-text("declined")');
    await other.close();
  }
  await a.getByRole("button", { name: /Approve Dana/ }).click();
  await late.waitForSelector("#amount:enabled");
  assert.equal(await late.innerText("#balance"), "75");
  assert.equal(await late.innerText("#pot"), pot);
  await late.click('#seats button[aria-label^="Alice #1,"]');
  await late.click("#seatSend");
  assert.ok(await late.isDisabled('#sendFiches [data-chip="100"]'));
  await late.click("#sendAll");
  assert.equal(await late.innerText("#sendAmount"), "75");
  await late.click("#sendClear");
  assert.ok(await late.isDisabled("#sendChips"));
  await late.click('#sendFiches [data-chip="10"]');
  await late.click('#sendFiches [data-chip="5"]');
  assert.equal(await late.innerText("#sendAmount"), "15");
  await late.click("#sendChips");
  await late.waitForSelector('#balance:text-is("60")');
  assert.equal(await late.innerText("#pot"), pot);
  await a.click('#seats button[aria-label^="Dana #3,"]');
  a.once("dialog", dialog => dialog.accept());
  await a.getByRole("button", { name: "Kick player" }).click();
  await late.waitForSelector('#connectionNote:has-text("Access revoked")');
  await late.reload();
  await late.waitForSelector('#status:has-text("Access revoked")');
  assert.equal(await a.locator("#requests button").count(), 0);
  assert.equal(await a.innerText("#pot"), pot);
  await late.close();
  console.log("Game, host reload, leave, locked table, late admission and kick passed");
} catch (e) {
  console.log(
    await a.innerText("#status"),
    await b.locator("#status").allTextContents(),
    subs.size,
  );
  throw new Error(
    e.message + " " + e.stack.split("\n").find((s) => s.includes("smoke.mjs")),
  );
} finally {
  await browser.close();
}
