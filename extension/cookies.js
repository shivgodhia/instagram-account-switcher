// Each Instagram login is a handful of cookies. Switching accounts means
// putting a different handful in place.
const HOME = "https://www.instagram.com/";

// These identify the browser, not the person, so every account shares them.
const DEVICE_COOKIES = new Set(["mid", "ig_did", "ig_nrcb", "datr", "wd", "dpr", "ps_l", "ps_n", "locale"]);

const urlFor = (c) => `https://${c.domain.replace(/^\./, "")}${c.path}`;

export async function readSession() {
  const all = await chrome.cookies.getAll({ domain: "instagram.com" });
  const cookies = all.filter((c) => !DEVICE_COOKIES.has(c.name));
  const id = cookies.find((c) => c.name === "ds_user_id")?.value;
  const token = cookies.find((c) => c.name === "sessionid")?.value;
  const signedIn = Boolean(id && token);
  // The token starts with its owner's id. A mismatch means we caught Instagram mid-change.
  const consistent = signedIn && decodeURIComponent(token).split(":")[0] === id;
  return { id, signedIn, consistent, cookies };
}

export async function writeSession(next) {
  const { cookies: current } = await readSession();
  const key = (c) => `${c.name}|${c.domain}|${c.path}`;
  const keep = new Set(next.map(key));
  for (const c of current) {
    if (!keep.has(key(c))) await chrome.cookies.remove({ url: urlFor(c), name: c.name, storeId: c.storeId });
  }
  for (const c of next) {
    const details = {
      url: urlFor(c),
      name: c.name,
      value: c.value,
      path: c.path,
      secure: c.secure,
      httpOnly: c.httpOnly,
      sameSite: c.sameSite,
      storeId: c.storeId,
    };
    if (!c.hostOnly) details.domain = c.domain;
    if (!c.session) details.expirationDate = c.expirationDate;
    if (!(await chrome.cookies.set(details))) throw new Error(`Chrome refused the ${c.name} cookie`);
  }
}

export { HOME };
