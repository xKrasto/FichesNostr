import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "msedge" });
console.log(browser.version());
const subs = new Map();
async function phone() {
  const page = await browser.newPage({ viewport: { width: 375, height: 740 } });
  page.setDefaultTimeout(18000);
  page.on("pageerror", (e) => console.error(e.name));
  await page.routeWebSocket(/^wss:/, (ws) => {
    const filters = new Map();
    subs.set(ws, filters);
    ws.onClose(() => subs.delete(ws));
    ws.onMessage((raw) => {
      const [type, data, f] = JSON.parse(raw);
      if (type === "REQ") {
        filters.set(data, f["#x"]);
        ws.send(JSON.stringify(["EOSE", data]));
      }
      if (type === "CLOSE") filters.delete(data);
      if (type === "EVENT") {
        const topic = data.tags.find((t) => t[0] === "x")[1];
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
  await a.goto("http://localhost:4173/peerfiches/");
  await b.goto(a.url());
  const site = "http://localhost:4173/**";
  for (const page of [a, b]) await page.route(site, route => route.abort());
  await a.fill("#name", "Alice");
  await a.click("#enter");
  await a.waitForSelector("#copy");
  await a.clock.fastForward(25000);
  console.log(await a.innerText("#status"));
  assert.doesNotMatch(await a.innerText("#status"), /timed out/i);
  assert.match(await a.innerText("#health"), /[1-3] relays open/);
  await b.click("#paste summary");
  await b.fill("#link", a.url());
  await b.click("#open");
  assert.equal(await b.innerText("#enter"), "Join table");
  await b.fill("#name", "Bob");
  await b.click("#enter");
  await a.click("#requests button");
  for (const page of [a, b]) {
    assert.match(
      await page.textContent("#events"),
      /Bundled remote candidates · (host|srflx)/,
    );
  }
  await b.click("#session details:last-of-type summary");
  await b.click("#ping");
  await b.waitForSelector('#results:has-text("20/20 · 0 duplicates")');
  console.log(await b.innerText("#results"));
  await a.click("#start");
  await a.click("#put");
  await b.waitForSelector('#pot:text-is("10")');
  await b.fill("#amount", "20");
  await b.click("#put");
  await a.waitForSelector('#pot:text-is("30")');
  await a.selectOption("#winner", { index: 1 });
  await a.click("#award");
  await b.waitForSelector('#history:has-text("Bob #2 won 30")');
  await a.unroute(site);
  await a.reload();
  for (const p of [a, b]) {
    await p.waitForSelector('#pot:text-is("0")');
    assert.deepEqual(await p.locator("#seats b").allTextContents(), [
      "90",
      "110",
    ]);
  }
  await b.waitForSelector("#put:enabled");
  await b.click("#put");
  await a.waitForSelector('#pot:text-is("20")');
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
