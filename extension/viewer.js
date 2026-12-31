(() => {
  const scripts = document.querySelectorAll('script[type="application/json"]');
  const viewer = globalThis.findViewer([...scripts].map((s) => s.textContent));
  if (viewer) chrome.runtime.sendMessage({ type: "viewer", viewer }).catch(() => {});
})();
