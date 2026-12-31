import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import puppeteer from "puppeteer-core";
import { startFakeInstagram } from "./fake-instagram.js";

const SHOTS = resolve("test/shots");
const IG = "https://www.instagram.com";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ig, browser, extensionId, page, worker;

async function until(check, what) {
  for (let i = 0; i < 50; i++) {
    if (await Promise.resolve(check()).catch(() => false)) return;
    await sleep(100);
  }
  assert.fail(`timed out waiting for: ${what}`);
}

// Opens the popup the way the toolbar does, over the Instagram tab.
async function openPopup() {
  await page.bringToFront();
  await worker.evaluate(() => chrome.action.openPopup());
  const target = await browser.waitForTarget((t) => t.url().endsWith("popup.html"), { timeout: 5000 });
  const popup = await target.asPage();
  await popup.waitForSelector("#accounts li, #hint:not([hidden])");
  return popup;
}
const rows = (popup) =>
  popup.$$eval("#accounts li", (els) => els.map((e) => [e.querySelector(".username").textContent, e.className, Boolean(e.querySelector(".photo").style.backgroundImage)]));
const closed = (popup) => until(() => popup.isClosed(), "popup to close");
const click = (popup, selector) => popup.$eval(selector, (e) => void setTimeout(() => e.click()));
const login = (id) => page.goto(`${IG}/accounts/login/?as=${id}`);

before(async () => {
  mkdirSync(SHOTS, { recursive: true });
  ig = await startFakeInstagram();
  browser = await puppeteer.launch({
    executablePath: process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    headless: process.env.HEADED ? false : true,
    pipe: true,
    enableExtensions: true,
    acceptInsecureCerts: true,
    userDataDir: mkdtempSync(join(tmpdir(), "ig-switcher-")),
    args: [`--host-resolver-rules=MAP * 127.0.0.1:${ig.port}`, "--ignore-certificate-errors", "--no-first-run"],
  });
  page = (await browser.pages())[0];
  extensionId = (await browser.installExtension(resolve("extension"))).id;
  worker = await (await browser.waitForTarget((t) => t.type() === "service_worker" && t.url().includes(extensionId), { timeout: 8000 })).worker();
});
after(async () => {
  await browser?.close();
  ig?.stop();
});

test("starts empty with a pointer to logging in", async () => {
  const popup = await openPopup();
  assert.deepEqual(await rows(popup), []);
  assert.match(await popup.$eval("#hint", (e) => e.textContent), /Log in to Instagram/);
  await popup.close();
});

test("remembers an account once it has logged in, then adds a second", async () => {
  await login(101);
  await sleep(900);
  let popup = await openPopup();
  await until(async () => (await rows(popup))[0]?.[2], "name and photo");
  assert.deepEqual(await rows(popup), [["north.studio", "active", true]]);

  await click(popup, "#add");
  await closed(popup);
  await until(() => page.url() === `${IG}/accounts/login/`, "login page");
  await login(202);
  await sleep(900);
  popup = await openPopup();
  await until(async () => (await rows(popup)).every((r) => r[2]), "both photos");
  assert.deepEqual(await rows(popup), [["north.studio", "", true], ["mara.films", "active", true]]);
  await popup.close();
});

test("switches on one click and reloads the same page", async () => {
  await page.goto(`${IG}/explore/tags/film/?x=1`);
  assert.equal(await page.title(), "mara.films");
  const popup = await openPopup();
  await click(popup, "li:nth-child(1) .account");
  await closed(popup);
  await until(async () => (await page.title()) === "north.studio", "page reloaded as the other account");
  assert.equal(page.url(), `${IG}/explore/tags/film/?x=1`);
  const cookies = await browser.cookies();
  assert.equal(cookies.filter((c) => c.name === "sessionid").length, 1);
  assert.equal(cookies.find((c) => c.name === "sessionid").httpOnly, true);
  assert.equal(cookies.find((c) => c.name === "mid").value, "device");
});

test("switches with a number key, and leaves another account's DM thread", async () => {
  await page.goto(`${IG}/direct/t/123/`);
  const popup = await openPopup();
  await popup.evaluate(() => void setTimeout(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "2" }))));
  await closed(popup);
  await until(async () => (await page.title()) === "mara.films", "switched");
  assert.equal(page.url(), `${IG}/direct/inbox/`);
});

test("marks an expired login and offers to log in again", async () => {
  ig.expire("101");
  let popup = await openPopup();
  await click(popup, "li:nth-child(1) .account");
  await closed(popup);
  await until(() => page.url() === `${IG}/accounts/login/`, "Instagram's login page");
  await sleep(900);
  popup = await openPopup();
  assert.deepEqual((await rows(popup)).map((r) => r.slice(0, 2)), [["north.studio", "logged-out"], ["mara.films", ""]]);
  await click(popup, "li:nth-child(2) .account");
  await closed(popup);
  await until(async () => (await page.title()) === "mara.films", "other account still works");
});

test("removes an account and can undo it", async () => {
  await login(303);
  await sleep(900);
  await login(101);
  await sleep(900);
  const popup = await openPopup();
  await until(async () => (await rows(popup)).length === 3 && (await rows(popup)).every((r) => r[2]), "three accounts");
  for (const scheme of ["light", "dark"]) {
    await popup.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await popup.screenshot({ path: `${SHOTS}/${scheme}.png` });
  }
  await click(popup, "li:nth-child(2) .forget");
  await until(async () => (await rows(popup)).length === 2, "removed");
  await popup.screenshot({ path: `${SHOTS}/removed.png` });
  await click(popup, "#status button");
  await until(async () => (await rows(popup))[1]?.[0] === "mara.films", "restored in place");
  await popup.close();
});

test("never hands session cookies to the popup", async () => {
  const popup = await openPopup();
  const state = await popup.evaluate(() => chrome.runtime.sendMessage({ type: "state" }));
  assert.equal(state.ok, true);
  assert.doesNotMatch(JSON.stringify(state), /cookies|token|csrf/);
  await popup.close();
});
