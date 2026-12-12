import express from "express";
import dns from "node:dns/promises";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const app = express();
const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "public");
const PREFIX = "/service/?url=";

// --- safety: never let the proxy reach private networks ---
function isPrivate(ip) {
  ip = ip.replace(/^::ffff:/i, "");
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  return ip === "::1" || /^f[cd]/i.test(ip) || /^fe80/i.test(ip);
}

// --- safety: simple rate limit (120 requests per minute per visitor) ---
const hits = new Map();
setInterval(() => hits.clear(), 60_000);
app.use("/service/", (req, res, next) => {
  const n = (hits.get(req.ip) || 0) + 1;
  hits.set(req.ip, n);
  if (n > 120) return res.status(429).send("Too many requests. Wait a minute and try again.");
  next();
});

// --- rewriting: send links and files back through the proxy ---
const wrap = (abs) => PREFIX + encodeURIComponent(abs);

function rewriteHtml(html, base) {
  return html
    .replace(/(\s(?:href|src|action|poster)\s*=\s*)(["'])(.*?)\2/gi, (m, a, q, v) => {
      v = v.replace(/&amp;/g, "&").trim();
      if (!v || /^(#|data:|javascript:|mailto:|tel:|blob:)/i.test(v)) return m;
      try { return `${a}${q}${wrap(new URL(v, base).href)}${q}`; } catch { return m; }
    })
    .replace(/<meta[^>]+http-equiv=["']?content-security-policy[^>]*>/gi, "");
}

function rewriteCss(css, base) {
  return css.replace(/url\(\s*(["']?)(?!data:)(.*?)\1\s*\)/gi, (m, q, v) => {
    try { return `url(${q}${wrap(new URL(v, base).href)}${q})`; } catch { return m; }
  });
}

// --- the proxy ---
app.get("/service/", async (req, res) => {
  try {
    const target = new URL(req.query.url);
    if (!["http:", "https:"].includes(target.protocol)) return res.status(400).send("Only web addresses work.");

    const addrs = await dns.lookup(target.hostname, { all: true });
    if (addrs.some((a) => isPrivate(a.address))) return res.status(403).send("That address isn't allowed.");

    const r = await fetch(target, {
      redirect: "manual",
      headers: { "user-agent": req.get("user-agent") || "Mozilla/5.0" },
    });

    if (r.status >= 300 && r.status < 400 && r.headers.get("location")) {
      return res.redirect(wrap(new URL(r.headers.get("location"), target).href));
    }

    const type = r.headers.get("content-type") || "application/octet-stream";
    res.status(r.status).set("Content-Type", type);
    if (/text\/html/i.test(type)) res.send(rewriteHtml(await r.text(), target.href));
    else if (/text\/css/i.test(type)) res.send(rewriteCss(await r.text(), target.href));
    else res.send(Buffer.from(await r.arrayBuffer()));
  } catch {
    res.status(502).send("Couldn't load that page. Check the address and try again.");
  }
});

app.get("/Evergreen.html", (_req, res) => res.sendFile(path.join(PUBLIC_DIR, "Evergreen.html")));
app.use(express.static(PUBLIC_DIR));
const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`Evergreen is running on port ${port}`));
