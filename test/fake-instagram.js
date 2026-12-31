// A stand-in for instagram.com: cookie sessions, embedded viewer data, expiring logins.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PEOPLE = {
  101: { username: "north.studio", full_name: "North Studio", color: "#2f6f62" },
  202: { username: "mara.films", full_name: "Mara Lindqvist", color: "#c4553b" },
  303: { username: "a_really_long_username_here30", full_name: "Someone With A Very Long Display Name", color: "#3b5bc4" },
};

export async function startFakeInstagram() {
  const dir = mkdtempSync(join(tmpdir(), "fake-ig-"));
  const [key, cert] = [join(dir, "key.pem"), join(dir, "cert.pem")];
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "2", "-subj", "/CN=www.instagram.com"], { stdio: "ignore" });

  const valid = new Set();
  const attrs = "Domain=.instagram.com; Path=/; Secure";
  const server = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
    const url = new URL(req.url, "https://www.instagram.com");
    if (req.headers.host.includes("cdninstagram")) {
      const { color } = PEOPLE[url.pathname.match(/\d+/)[0]];
      const png = execFileSync("rsvg-convert", ["-w", "150"], { input: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="${color}"/><circle cx="5" cy="4" r="2" fill="#fff"/><circle cx="5" cy="10" r="3.4" fill="#fff"/></svg>` });
      return res.writeHead(200, { "content-type": "image/png" }).end(png);
    }
    const cookies = Object.fromEntries((req.headers.cookie || "").split("; ").filter(Boolean).map((c) => c.split("=")));
    const as = url.searchParams.get("as");
    if (url.pathname === "/accounts/login/" && as) {
      const token = `${as}%3Atoken${valid.size}`;
      valid.add(token);
      return res
        .writeHead(302, {
          location: "/",
          "set-cookie": [
            `sessionid=${token}; HttpOnly; Max-Age=9999; ${attrs}`,
            `ds_user_id=${as}; Max-Age=9999; ${attrs}`,
            `csrftoken=csrf${as}; Max-Age=9999; ${attrs}`,
            `rur="NHA\\054${as}"; HttpOnly; SameSite=Lax; ${attrs}`,
            `mid=device; Max-Age=9999; ${attrs}`,
          ],
        })
        .end();
    }
    const signedIn = valid.has(cookies.sessionid) && cookies.sessionid.startsWith(cookies.ds_user_id) && cookies.csrftoken === `csrf${cookies.ds_user_id}`;
    if (url.pathname !== "/accounts/login/" && !signedIn) {
      return res.writeHead(302, { location: "/accounts/login/", "set-cookie": [`sessionid=; Max-Age=0; ${attrs}`, `ds_user_id=; Max-Age=0; ${attrs}`] }).end();
    }
    const id = cookies.ds_user_id;
    const viewer = signedIn && { require: [["x", [["PolarisViewer", [], { data: { ...PEOPLE[id], id, profile_pic_url: `https://scontent.cdninstagram.com/${id}.png?sig=${Date.now()}` } }, 1]]]] };
    res.writeHead(200, { "content-type": "text/html" }).end(
      `<title>${signedIn ? PEOPLE[id].username : "login"}</title>${viewer ? `<script type="application/json" data-sjs>${JSON.stringify(viewer)}</script>` : ""}`,
    );
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return { port: server.address().port, expire: (id) => [...valid].filter((t) => t.startsWith(id)).forEach((t) => valid.delete(t)), stop: () => (server.closeAllConnections(), server.close()) };
}
