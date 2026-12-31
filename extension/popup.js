const $ = (selector, root = document) => root.querySelector(selector);
const list = $("#accounts");
const status = $("#status");
let state = { accounts: [], activeId: null };

async function send(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (!response?.ok) throw new Error(response?.error || "The extension didn't respond");
  return response.value;
}

const currentTabId = async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id;

function render() {
  const focused = document.activeElement?.closest("li")?.dataset.id;
  list.replaceChildren(
    ...state.accounts.map((account, index) => {
      const row = $("#row").content.firstElementChild.cloneNode(true);
      const active = account.id === state.activeId;
      const username = account.username || "Instagram account";
      row.dataset.id = account.id;
      row.classList.toggle("active", active);
      row.classList.toggle("logged-out", account.loggedOut);
      $(".username", row).textContent = username;
      $(".detail", row).textContent = account.loggedOut ? "Log in again" : account.name;
      $(".key", row).textContent = active || index > 8 ? "" : index + 1;
      if (account.avatar) $(".photo", row).style.backgroundImage = `url("${account.avatar}")`;
      else $(".photo", row).textContent = username[0].toUpperCase();

      const button = $(".account", row);
      if (active) button.setAttribute("aria-current", "true");
      button.setAttribute("aria-label", active ? `${username}, current account` : `Switch to ${username}`);
      button.addEventListener("click", () => choose(account.id));
      const forget = $(".forget", row);
      forget.setAttribute("aria-label", `Remove ${username} from this list`);
      forget.title = "Remove from this list";
      forget.addEventListener("click", () => remove(account.id));
      return row;
    }),
  );
  if (focused) $(`li[data-id="${focused}"] .account`)?.focus();

  const hint = $("#hint");
  hint.hidden = state.accounts.length > 1;
  hint.textContent = state.accounts.length
    ? "Log in to your other accounts once and they’ll stay here, one click away."
    : "Log in to Instagram and your account will appear here.";
}

async function act(row, message) {
  if (document.body.classList.contains("busy")) return;
  document.body.classList.add("busy");
  status.textContent = "";
  status.classList.remove("note");
  if (row) {
    $("li.active")?.classList.remove("active");
    row.classList.add("switching");
  }
  try {
    await send({ ...message, tabId: await currentTabId() });
    window.close();
  } catch (error) {
    document.body.classList.remove("busy");
    render();
    status.textContent = `Couldn’t switch. ${error.message}.`;
  }
}

function choose(id) {
  if (id === state.activeId) return window.close();
  act($(`li[data-id="${id}"]`), { type: "switch", id });
}

async function remove(id) {
  const { username } = state.accounts.find((a) => a.id === id);
  await send({ type: "forget", id });
  await refresh();
  const undo = document.createElement("button");
  undo.type = "button";
  undo.textContent = "Undo";
  undo.addEventListener("click", async () => {
    await send({ type: "undoForget" });
    status.textContent = "";
    status.classList.remove("note");
    await refresh();
  });
  status.classList.add("note");
  status.replaceChildren(`Removed ${username || "account"}`, undo);
}

async function refresh() {
  state = await send({ type: "state" });
  render();
}

$("#add").addEventListener("click", () => act(null, { type: "add" }));

document.addEventListener("keydown", (event) => {
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  const account = /^[1-9]$/.test(event.key) && state.accounts[event.key - 1];
  if (account) return choose(account.id);
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (!step) return;
  event.preventDefault();
  const buttons = [...document.querySelectorAll(".account, #add")];
  const at = buttons.indexOf(document.activeElement);
  buttons[at < 0 ? (step > 0 ? 0 : buttons.length - 1) : (at + step + buttons.length) % buttons.length].focus();
});

// Names and photos can arrive a moment after the popup opens.
chrome.storage.onChanged.addListener((changes) => {
  const identity = (accounts = []) => JSON.stringify(accounts.map((a) => [a.id, a.username, a.name, a.avatar]));
  if (!changes.accounts || document.body.classList.contains("busy")) return;
  if (identity(changes.accounts.oldValue) !== identity(changes.accounts.newValue)) refresh();
});

refresh().catch((error) => (status.textContent = error.message));
