import express from "express";
import dns from "node:dns/promises";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const app = express();
const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "public");
const PREFIX = "/service/?url=";
const SUPABASE_URL = process.env.SUPABASE_URL?.replace(/\/+$/, "");
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY;
const DISCORD_BOT_TOKEN = process.env.DISCORD_BOT_TOKEN;
const DISCORD_GUILD_ID = process.env.DISCORD_GUILD_ID || "1581654311031803915";
const DISCORD_BRANCHES_ROLE_ID = process.env.DISCORD_BRANCHES_ROLE_ID || "1581656832663879750";
const DISCORD_INVITE_URL = process.env.DISCORD_INVITE_URL || "https://discord.gg/CdK65rCQX";
const discordClaimHits = new Map();
const discordClaimCleanup = setInterval(() => {
  const cutoff = Date.now() - 60_000;
  for (const [ip, hit] of discordClaimHits) {
    if (hit.start < cutoff) discordClaimHits.delete(ip);
  }
}, 60_000);
discordClaimCleanup.unref();

app.get("/api/config", (_req, res) => {
  res.json({
    supabaseUrl: SUPABASE_URL || null,
    supabaseAnonKey: SUPABASE_ANON_KEY || null,
    discordPerksEnabled: Boolean(
      DISCORD_BOT_TOKEN && DISCORD_GUILD_ID && DISCORD_BRANCHES_ROLE_ID && DISCORD_INVITE_URL
    ),
    discordInviteUrl: DISCORD_INVITE_URL || null,
  });
});

app.post("/api/discord/claim", express.json({ limit: "10kb" }), async (req, res) => {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !DISCORD_BOT_TOKEN || !DISCORD_GUILD_ID || !DISCORD_BRANCHES_ROLE_ID || !DISCORD_INVITE_URL) {
    return res.status(503).json({ error: "Discord perks haven't been set up yet." });
  }

  const authorization = req.get("authorization") || "";
  const accessToken = authorization.match(/^Bearer (.+)$/i)?.[1];
  const providerToken = req.body?.providerToken;
  if (!accessToken || typeof providerToken !== "string" || providerToken.length > 4096) {
    return res.status(401).json({ error: "Sign in with Discord again to claim the role." });
  }

  try {
    const userResponse = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: SUPABASE_ANON_KEY, authorization: `Bearer ${accessToken}` },
    });
    if (!userResponse.ok) return res.status(401).json({ error: "Your session expired. Sign in again." });
    const user = await userResponse.json();
    const identity = user.identities?.find((item) => item.provider === "discord");
    const linkedDiscordId = identity?.identity_data?.sub || identity?.id;
    if (!linkedDiscordId) return res.status(403).json({ error: "Connect a Discord account before claiming this role." });

    const discordHeaders = { authorization: `Bot ${DISCORD_BOT_TOKEN}` };
    const discordUserResponse = await fetch("https://discord.com/api/v10/users/@me", {
      headers: { authorization: `Bearer ${providerToken}` },
    });
    if (!discordUserResponse.ok) return res.status(401).json({ error: "Reconnect Discord to claim the role." });
    const discordUser = await discordUserResponse.json();
    if (discordUser.id !== linkedDiscordId) {
      return res.status(403).json({ error: "The connected Discord account doesn't match this login." });
    }
    const hit = discordClaimHits.get(discordUser.id);
    if (hit && Date.now() - hit.start < 60_000 && hit.count >= 5) {
      return res.status(429).json({ error: "Too many Discord requests. Try again in a minute." });
    }
    if (!hit || Date.now() - hit.start >= 60_000) discordClaimHits.set(discordUser.id, { start: Date.now(), count: 1 });
    else hit.count++;

    const memberUrl = `https://discord.com/api/v10/guilds/${DISCORD_GUILD_ID}/members/${discordUser.id}`;
    const joinResponse = await fetch(memberUrl, {
      method: "PUT",
      headers: { ...discordHeaders, "content-type": "application/json" },
      body: JSON.stringify({ access_token: providerToken }),
    });
    if (!joinResponse.ok && joinResponse.status !== 204) {
      return res.status(502).json({ error: "Couldn't add you to the Discord server. Try again later." });
    }

    const roleResponse = await fetch(
      `https://discord.com/api/v10/guilds/${DISCORD_GUILD_ID}/members/${discordUser.id}/roles/${DISCORD_BRANCHES_ROLE_ID}`,
      { method: "PUT", headers: discordHeaders }
    );
    if (!roleResponse.ok && roleResponse.status !== 204) {
      return res.status(502).json({ error: "You joined, but the role couldn't be assigned. Ask a server admin for help." });
    }

    res.json({ success: true, inviteUrl: DISCORD_INVITE_URL || null });
  } catch {
    res.status(502).json({ error: "Discord is unavailable right now. Try again later." });
  }
});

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

app.get("/", (_req, res) => {
  res.set("Cache-Control", "no-cache").sendFile(path.join(PUBLIC_DIR, "Evergreen.html"));
});
app.get("/Evergreen.html", (_req, res) => res.sendFile(path.join(PUBLIC_DIR, "Evergreen.html")));
app.get("/manifest.webmanifest", (_req, res) => {
  res.set("Content-Type", "application/manifest+json").set("Cache-Control", "public, max-age=3600");
  res.sendFile(path.join(PUBLIC_DIR, "manifest.webmanifest"));
});
app.get("/sw.js", (_req, res) => {
  res.set("Content-Type", "application/javascript").set("Cache-Control", "no-cache");
  res.sendFile(path.join(PUBLIC_DIR, "sw.js"));
});
app.use(express.static(PUBLIC_DIR, {
  setHeaders(res, filePath) {
    if (filePath.endsWith(".html")) res.set("Cache-Control", "no-cache");
  },
}));
const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`Evergreen is running on port ${port}`));
