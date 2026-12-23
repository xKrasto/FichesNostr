import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "msedge" });
console.log(browser.version());
const subs = new Map();
const nostr = process.argv[2] !== "rtc";
let dropHost = false;
const traffic = new Map();
async function phone() {
  const page = await browser.newPage({ viewport: { width: 375, height: 740 } });
  page.setDefaultTimeout(18000);
  page.on("pageerror", (e) => console.error(e.name));
  if (nostr)
    await page.addInitScript(() => {
      window.RTCPeerConnection = undefined;
    });
  await page.routeWebSocket(/^wss:/, (ws) => {
    const filters = new Map();
    subs.set(ws, filters);
    ws.onClose(() => subs.delete(ws));
    ws.onMessage((raw) => {
      const [type, data, f] = JSON.parse(raw);
      if (type === "REQ") {
        filters.set(data, f[nostr ? "#p" : "#x"]);
        ws.send(JSON.stringify(["EOSE", data]));
      }
      if (type === "CLOSE") filters.delete(data);
      if (type === "EVENT") {
        if (nostr) {
          traffic.set(data.id, Buffer.byteLength(raw));
          assert.equal(data.kind, 21111);
          assert.ok(!raw.includes('"Alice"') && !raw.includes('"Bob"'));
          if (dropHost && page === a) return;
        }
        const topic = data.tags.find((t) => t[0] === (nostr ? "p" : "x"))[1];
        for (const [client, requests] of subs)
          for (const [id, topics] of requests)
            if (topics.includes(topic))
              client.send(JSON.stringify(["EVENT", id, data]));
      }
    });
  });
  return page;
}
const a = await phone(),
  b = await phone();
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
  await a.click("#requests button:first-child");
  for (const page of [a, b]) {
    assert.match(
      await page.textContent("#events"),
      nostr
        ? /Encrypted peer message received/
        : /Bundled remote candidates · (host|srflx)/,
    );
  }
  await b.click("#session > details:last-of-type summary");
  await b.click("#ping");
  await b.waitForSelector('#results:has-text("20/20 · 0 duplicates")');
  console.log(await b.innerText("#results"));
  await a.click("#start");
  await b.waitForSelector("#openAdd:enabled");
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
  await a.click("#openAdd");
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
    await b.clock.runFor(24000);
  }
  await b.waitForSelector('#pot:text-is("10")');
  await b.click("#openAdd");
  await b.fill("#amount", "20");
  dropHost = nostr;
  await b.click("#put");
  await a.waitForSelector('#pot:text-is("30")');
  dropHost = false;
  await b.waitForSelector('#pot:text-is("30")');
  for (const p of [a, b]) {
    assert.deepEqual(await p.locator("#seats b").allTextContents(), ["10", "20"]);
    assert.deepEqual(await p.locator("#seats .stack").allTextContents(), ["Stack 90", "Stack 80"]);
  }
  await b.waitForSelector("#resend", { state: "hidden" });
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
  await b.click("#openAdd");
  await b.click('[data-chip="10"]');
  await b.click('[data-chip="10"]');
  await b.click("#put");
  await a.waitForSelector('#pot:text-is("20")');
  await b.waitForSelector('#pot:text-is("20")');
  for (const p of [a, b]) {
    assert.deepEqual(await p.locator("#seats b").allTextContents(), ["0", "20"]);
    assert.deepEqual(await p.locator("#seats .stack").allTextContents(), ["Stack 90", "Stack 90"]);
  }
  console.log("Game and host reload passed");
} catch (e) {
  console.log(
    await a.innerText("#status"),
    await b.locator("#status").allTextContents(),
    subs.size,
  );
  throw new Error(
    e.name + " " + e.stack.split("\n").find((s) => s.includes("smoke.mjs")),
  );
} finally {
  await browser.close();
}
