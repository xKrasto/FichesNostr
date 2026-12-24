import { chromium } from "playwright-core";
import assert from "node:assert/strict";

const browser = await chromium.launch({ channel: "msedge" });
try {
  const page = await browser.newPage({ locale: "en", viewport: { width: 375, height: 740 } });
  page.setDefaultTimeout(4000);
  const base = "https://localhost/peerfiches/";
  await page.route(base + "**", route => {
    const asset = route.request().url().slice(base.length);
    return route.fulfill({ path: "dist/" + (asset || "index.html") });
  });
  await page.goto(base);
  const original = await page.evaluateHandle(() => document);
  async function switchTo(language) {
    await page.selectOption("#language", language);
    assert.ok(await original.evaluate(doc => doc === document));
    assert.equal(await page.getAttribute("html", "lang"), language);
    assert.equal(await page.evaluate(() => localStorage.getItem("language")), language);
  }

  await page.click("#localTable");
  await page.fill("#name", "Host");
  await page.fill("#extras", "Pot");
  await switchTo("it");
  assert.equal(await page.inputValue("#name"), "Host");
  assert.equal(await page.innerText("#enter"), "Inizia partita");
  await page.click("#enter");
  await page.click('[data-chip="5"]');
  await page.click("#put");
  await page.waitForFunction(() => document.querySelector("#pot").textContent === "5");
  await page.click('[data-chip="10"]');
  await page.click("#openSettings");
  await switchTo("en");
  assert.equal(await page.innerText("#sheetTitle"), "Table settings");
  assert.equal(await page.textContent("#status"), "Host #1 added 5");
  await switchTo("it");
  assert.ok(await page.isVisible("#sheet"));
  assert.equal(await page.innerText("#sheetTitle"), "Impostazioni tavolo");
  assert.equal(await page.textContent("#status"), "Host #1 ha aggiunto 5");
  await page.click("#closeSheet");
  assert.equal(await page.inputValue("#amount"), "10");
  assert.equal(await page.innerText("#pot"), "5");
  assert.match(await page.innerText("#seats"), /Pot/);
} finally {
  await browser.close();
}
