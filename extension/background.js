import { HOME, readSession, writeSession } from "./cookies.js";
import "./find-viewer.js";

// Content scripts share a process with the web page; keep saved logins away from them.
chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });

// Everything that touches cookies or storage runs one at a time.
let queue = Promise.resolve();
const serial = (task) => {
  const run = queue.then(task);
  queue = run.catch(() => {});
  return run;
};

const load = async () => ({ accounts: [], activeId: null, ...(await chrome.storage.local.get(["accounts", "activeId"])) });
const save = (state) => chrome.storage.local.set(state);
const isLoggedOut = (account) => account.expired || !account.cookies.length;

// Bring our list in line with whatever Instagram's cookies say right now.
async function sync() {
  const state = await load();
  const session = await readSession();
  if (session.signedIn && !session.consistent) return state;

  if (session.signedIn) {
    let account = state.accounts.find((a) => a.id === session.id);
    if (!account) {
      account = { id: session.id, username: "", name: "", avatar: "", avatarUrl: "" };
      state.accounts.push(account);
    }
    account.cookies = session.cookies;
    account.expired = false;
    state.activeId = session.id;
  } else if (state.activeId) {
    // Instagram dropped the session itself: a log-out, or a login that had expired.
    const account = state.accounts.find((a) => a.id === state.activeId);
    if (account) Object.assign(account, { expired: true, cookies: [] });
    state.activeId = null;
  }
  await save(state);
  await paintToolbar(state);
  return state;
}

async function saveViewer(viewer) {
  const state = await load();
  const account = state.accounts.find((a) => a.id === viewer.id);
  if (!account) return;
  account.username = viewer.username;
  account.name = viewer.name;
  // The photo's address is re-signed on every load; only its path says whether it changed.
  const path = (url) => url.split("?")[0];
  if (viewer.avatarUrl && (!account.avatar || path(viewer.avatarUrl) !== path(account.avatarUrl))) {
    const avatar = await fetchAvatar(viewer.avatarUrl);
    if (avatar) Object.assign(account, { avatar, avatarUrl: viewer.avatarUrl });
  }
  await save(state);
  await paintToolbar(state);
}

// Photo links expire, so keep a small copy.
async function fetchAvatar(url) {
  try {
    const res = await fetch(url, { credentials: "omit" });
    if (!res.ok) return "";
    const bitmap = await createImageBitmap(await res.blob());
    const canvas = new OffscreenCanvas(96, 96);
    canvas.getContext("2d").drawImage(bitmap, 0, 0, 96, 96);
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/webp", quality: 0.9 })).arrayBuffer());
    return `data:image/webp;base64,${btoa(String.fromCharCode(...bytes))}`;
  } catch {
    return "";
  }
}

// The toolbar button wears the active account's photo.
async function paintToolbar({ accounts, activeId }) {
  const account = accounts.find((a) => a.id === activeId);
  await chrome.action.setTitle({
    title: account?.username ? `Instagram: ${account.username}` : "Switch Instagram account",
  });
  if (!account?.avatar) {
    await chrome.action.setIcon({ path: { 16: "icons/16.png", 32: "icons/32.png" } });
    return;
  }
  const bitmap = await createImageBitmap(await (await fetch(account.avatar)).blob());
  const imageData = {};
  for (const size of [16, 32]) {
    const ctx = new OffscreenCanvas(size, size).getContext("2d");
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
    ctx.clip();
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0, size, size);
    imageData[size] = ctx.getImageData(0, 0, size, size);
  }
  await chrome.action.setIcon({ imageData });
}

// Same page, unless the page belongs to the account being left.
function destination(url) {
  const { pathname, origin } = new URL(url);
  if (origin !== new URL(HOME).origin) return HOME;
  if (/^\/(accounts\/(login|suspended|onetap)|challenge|auth_platform)/.test(pathname)) return HOME;
  if (/^\/direct\/t\//.test(pathname)) return `${HOME}direct/inbox/`;
  return null;
}

async function refreshTabs(tabId) {
  const open = await chrome.tabs.query({ url: "https://*.instagram.com/*" });
  if (!open.some((t) => t.id === tabId)) await chrome.tabs.create({ url: HOME });
  await Promise.all(
    open.map((tab) => {
      const url = destination(tab.url);
      return (url ? chrome.tabs.update(tab.id, { url }) : chrome.tabs.reload(tab.id)).catch(() => {});
    }),
  );
}

async function openLogin(tabId) {
  const url = `${HOME}accounts/login/`;
  const open = await chrome.tabs.query({ url: "https://*.instagram.com/*" });
  if (open.some((t) => t.id === tabId)) await chrome.tabs.update(tabId, { url });
  else await chrome.tabs.create({ url });
}

// Clears the login from this browser without telling Instagram to end it,
// so the account we step away from can still be switched back to.
async function startLogin(tabId) {
  const state = await sync();
  await save({ ...state, activeId: null });
  await writeSession([]);
  await paintToolbar({ accounts: [], activeId: null });
  await openLogin(tabId);
}

async function switchTo(id, tabId) {
  const state = await sync();
  const target = state.accounts.find((a) => a.id === id);
  if (!target) throw new Error("That account is no longer saved");
  if (isLoggedOut(target)) return startLogin(tabId);
  if (state.activeId === id) return;

  const { cookies: previous } = await readSession();
  await save({ ...state, activeId: id });
  try {
    await writeSession(target.cookies);
  } catch (error) {
    await writeSession(previous).catch(() => {});
    await save(state);
    throw error;
  }
  await paintToolbar({ ...state, activeId: id });
  await refreshTabs(tabId);
}

async function forget(id) {
  const state = await load();
  const index = state.accounts.findIndex((a) => a.id === id);
  if (index < 0 || id === state.activeId) return;
  const [account] = state.accounts.splice(index, 1);
  await save(state);
  await chrome.storage.session.set({ forgotten: { account, index } });
}

async function undoForget() {
  const { forgotten } = await chrome.storage.session.get("forgotten");
  if (!forgotten) return;
  const state = await load();
  if (!state.accounts.some((a) => a.id === forgotten.account.id)) {
    state.accounts.splice(forgotten.index, 0, forgotten.account);
    await save(state);
  }
  await chrome.storage.session.remove("forgotten");
}

// What the popup may see: everything except the logins themselves.
function publicState({ accounts, activeId }) {
  return {
    activeId,
    accounts: accounts.map(({ id, username, name, avatar, ...rest }) => ({
      id,
      username,
      name,
      avatar,
      loggedOut: isLoggedOut({ ...rest }),
    })),
  };
}

const handlers = {
  state: async () => {
    const state = await sync();
    const active = state.accounts.find((a) => a.id === state.activeId);
    if (active && !active.username) identifyFromOpenTabs().catch(() => {});
    return publicState(state);
  },
  switch: ({ id, tabId }) => switchTo(id, tabId),
  add: ({ tabId }) => startLogin(tabId),
  forget: ({ id }) => forget(id),
  undoForget: () => undoForget(),
};

// Tabs opened before the extension was installed don't have viewer.js yet.
async function identifyFromOpenTabs() {
  const tabs = await chrome.tabs.query({ url: "https://www.instagram.com/*" });
  if (!tabs.length) return identifyFromHomePage();
  for (const tab of tabs) {
    chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["find-viewer.js", "viewer.js"] }).catch(() => {});
  }
}

// With no Instagram tab to read, load the home page once in the background.
async function identifyFromHomePage() {
  if (!(await readSession()).signedIn) return;
  const html = await (await fetch(HOME, { credentials: "include" })).text().catch(() => "");
  const viewer = globalThis.findViewer([...html.matchAll(/<script type="application\/json"[^>]*>(.*?)<\/script>/gs)].map((m) => m[1]));
  if (viewer) serial(() => saveViewer(viewer));
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message.type === "viewer") {
    serial(async () => {
      await sync();
      await saveViewer(message.viewer);
    });
    return;
  }
  // Only our own popup may ask for anything else.
  if (sender.tab && !sender.url?.startsWith(chrome.runtime.getURL(""))) return;
  const handler = handlers[message.type];
  if (!handler) return;
  serial(() => handler(message)).then(
    (value) => reply({ ok: true, value }),
    (error) => reply({ ok: false, error: error.message }),
  );
  return true;
});

let settle;
chrome.cookies.onChanged.addListener(({ cookie }) => {
  if (!/(^|\.)instagram\.com$/.test(cookie.domain) || !["sessionid", "ds_user_id"].includes(cookie.name)) return;
  clearTimeout(settle);
  settle = setTimeout(() => serial(sync), 400);
});

chrome.runtime.onInstalled.addListener(() => serial(sync).then(identifyFromOpenTabs).catch(() => {}));
chrome.runtime.onStartup.addListener(() => serial(sync));
