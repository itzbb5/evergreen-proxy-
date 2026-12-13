const PROXY_PREFIX = "/service/?url=";
const DEFAULT_GUILD_ID = "1581654311031803915";
const DEFAULT_BRANCHES_ROLE_ID = "1581656832663879750";
const DEFAULT_DISCORD_INVITE_URL = "https://discord.gg/CdK65rCQX";
const requestHits = new Map();
const discordClaimHits = new Map();

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function privateIpv4(host) {
  const parts = host.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return false;
  }
  const [a, b, c] = parts;
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) ||
      (b === 88 && c === 99))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113);
}

function privateIpv6(host) {
  const input = host.replace(/^\[|\]$/g, "").toLowerCase();
  const halves = input.split("::");
  if (halves.length > 2) return true;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves[1] ? halves[1].split(":") : [];
  const groups = halves.length === 2
    ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right]
    : left;
  if (groups.length !== 8 || groups.some((part) => !/^[0-9a-f]{1,4}$/.test(part))) return true;
  const values = groups.map((part) => Number.parseInt(part, 16));
  if (values.slice(0, 5).every((part) => part === 0) && values[5] === 0xffff) {
    const mapped = `${values[6] >> 8}.${values[6] & 255}.${values[7] >> 8}.${values[7] & 255}`;
    return privateIpv4(mapped);
  }
  if (values.every((part) => part === 0) || values.slice(0, 7).every((part) => part === 0) && values[7] === 1) return true;
  if ((values[0] & 0xfe00) === 0xfc00 || (values[0] & 0xffc0) === 0xfe80 ||
      (values[0] & 0xff00) === 0xff00 || (values[0] & 0xe000) !== 0x2000) return true;
  return values[0] === 0x2001 && values[1] === 0x0db8;
}

function isBlockedTarget(target) {
  const hostname = target.hostname.toLowerCase().replace(/\.$/, "");
  if (target.username || target.password) return true;
  if (/^(localhost|.*\.(localhost|local|internal|test|invalid|example))$/.test(hostname)) return true;
  const host = hostname.replace(/^\[|\]$/g, "");
  if (host.includes(":")) return privateIpv6(hostname);
  if (/^[\d.]+$/.test(host)) return privateIpv4(host);
  return !host.includes(".");
}

function rateLimited(map, key, limit) {
  const now = Date.now();
  const hit = map.get(key);
  if (!hit || now - hit.start >= 60_000) {
    if (map.size >= 10_000) {
      for (const [entryKey, entry] of map) {
        if (now - entry.start >= 60_000) map.delete(entryKey);
      }
      if (map.size >= 10_000) map.clear();
    }
    map.set(key, { start: now, count: 1 });
    return false;
  }
  if (hit.count >= limit) return true;
  hit.count++;
  return false;
}

const wrap = (absoluteUrl) => PROXY_PREFIX + encodeURIComponent(absoluteUrl);

function rewriteHtml(html, base) {
  return html
    .replace(/(\s(?:href|src|action|poster)\s*=\s*)(["'])(.*?)\2/gi, (match, attribute, quote, value) => {
      value = value.replace(/&amp;/g, "&").trim();
      if (!value || /^(#|data:|javascript:|mailto:|tel:|blob:)/i.test(value)) return match;
      try { return `${attribute}${quote}${wrap(new URL(value, base).href)}${quote}`; } catch { return match; }
    })
    .replace(/<meta[^>]+http-equiv=["']?content-security-policy[^>]*>/gi, "");
}

function rewriteCss(css, base) {
  return css.replace(/url\(\s*(["']?)(?!data:)(.*?)\1\s*\)/gi, (match, quote, value) => {
    try { return `url(${quote}${wrap(new URL(value, base).href)}${quote})`; } catch { return match; }
  });
}

async function handleConfig(env) {
  const inviteUrl = env.DISCORD_INVITE_URL || DEFAULT_DISCORD_INVITE_URL;
  return jsonResponse({
    supabaseUrl: env.SUPABASE_URL?.replace(/\/+$/, "") || null,
    supabaseAnonKey: env.SUPABASE_ANON_KEY || null,
    discordPerksEnabled: Boolean(
      env.DISCORD_BOT_TOKEN && (env.DISCORD_GUILD_ID || DEFAULT_GUILD_ID) &&
      (env.DISCORD_BRANCHES_ROLE_ID || DEFAULT_BRANCHES_ROLE_ID) && inviteUrl
    ),
    discordInviteUrl: inviteUrl || null,
  });
}

async function handleDiscordClaim(request, env) {
  const supabaseUrl = env.SUPABASE_URL?.replace(/\/+$/, "");
  const anonKey = env.SUPABASE_ANON_KEY;
  const botToken = env.DISCORD_BOT_TOKEN;
  const guildId = env.DISCORD_GUILD_ID || DEFAULT_GUILD_ID;
  const roleId = env.DISCORD_BRANCHES_ROLE_ID || DEFAULT_BRANCHES_ROLE_ID;
  const inviteUrl = env.DISCORD_INVITE_URL || DEFAULT_DISCORD_INVITE_URL;
  if (!supabaseUrl || !anonKey || !botToken || !guildId || !roleId || !inviteUrl) {
    return jsonResponse({ error: "Discord perks haven't been set up yet." }, 503);
  }

  const accessToken = request.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
  const rawBody = await request.text();
  if (rawBody.length > 10 * 1024) return jsonResponse({ error: "Request body is too large." }, 413);
  let body;
  try { body = JSON.parse(rawBody); } catch { return jsonResponse({ error: "Invalid request body." }, 400); }
  const providerToken = body?.providerToken;
  if (!accessToken || typeof providerToken !== "string" || providerToken.length > 4096) {
    return jsonResponse({ error: "Sign in with Discord again to claim the role." }, 401);
  }

  try {
    const userResponse = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { apikey: anonKey, authorization: `Bearer ${accessToken}` },
    });
    if (!userResponse.ok) return jsonResponse({ error: "Your session expired. Sign in again." }, 401);
    const user = await userResponse.json();
    const identity = user.identities?.find((item) => item.provider === "discord");
    const linkedDiscordId = identity?.identity_data?.sub || identity?.id;
    if (!linkedDiscordId) return jsonResponse({ error: "Connect a Discord account before claiming this role." }, 403);

    const discordUserResponse = await fetch("https://discord.com/api/v10/users/@me", {
      headers: { authorization: `Bearer ${providerToken}` },
    });
    if (!discordUserResponse.ok) return jsonResponse({ error: "Reconnect Discord to claim the role." }, 401);
    const discordUser = await discordUserResponse.json();
    if (discordUser.id !== linkedDiscordId) {
      return jsonResponse({ error: "The connected Discord account doesn't match this login." }, 403);
    }
    if (rateLimited(discordClaimHits, discordUser.id, 5)) {
      return jsonResponse({ error: "Too many Discord requests. Try again in a minute." }, 429);
    }

    const discordHeaders = { authorization: `Bot ${botToken}` };
    const memberUrl = `https://discord.com/api/v10/guilds/${guildId}/members/${discordUser.id}`;
    const joinResponse = await fetch(memberUrl, {
      method: "PUT",
      headers: { ...discordHeaders, "content-type": "application/json" },
      body: JSON.stringify({ access_token: providerToken }),
    });
    if (!joinResponse.ok && joinResponse.status !== 204) {
      return jsonResponse({ error: "Couldn't add you to the Discord server. Try again later." }, 502);
    }

    const roleResponse = await fetch(`${memberUrl}/roles/${roleId}`, { method: "PUT", headers: discordHeaders });
    if (!roleResponse.ok && roleResponse.status !== 204) {
      return jsonResponse({ error: "You joined, but the role couldn't be assigned. Ask a server admin for help." }, 502);
    }
    return jsonResponse({ success: true, inviteUrl });
  } catch {
    return jsonResponse({ error: "Discord is unavailable right now. Try again later." }, 502);
  }
}

async function handleProxy(request, url) {
  const clientIp = request.headers.get("CF-Connecting-IP") || "unknown";
  if (rateLimited(requestHits, clientIp, 120)) {
    return new Response("Too many requests. Wait a minute and try again.", { status: 429 });
  }

  let target;
  try { target = new URL(url.searchParams.get("url")); } catch {
    return new Response("Only web addresses work.", { status: 400 });
  }
  if (!["http:", "https:"].includes(target.protocol)) {
    return new Response("Only web addresses work.", { status: 400 });
  }
  if (isBlockedTarget(target)) return new Response("That address isn't allowed.", { status: 403 });

  try {
    const upstream = await fetch(target, {
      redirect: "manual",
      headers: { "user-agent": request.headers.get("user-agent") || "Mozilla/5.0" },
    });
    const location = upstream.headers.get("location");
    if (upstream.status >= 300 && upstream.status < 400 && location) {
      return new Response(null, {
        status: 302,
        headers: { location: new URL(wrap(new URL(location, target).href), url.origin).href },
      });
    }

    const type = upstream.headers.get("content-type") || "application/octet-stream";
    if ([204, 205, 304].includes(upstream.status)) {
      return new Response(null, { status: upstream.status, headers: { "content-type": type } });
    }
    if (/text\/html/i.test(type)) {
      const headers = new Headers({ "content-type": type });
      return new Response(rewriteHtml(await upstream.text(), target.href), { status: upstream.status, headers });
    }
    if (/text\/css/i.test(type)) {
      const headers = new Headers({ "content-type": type });
      return new Response(rewriteCss(await upstream.text(), target.href), { status: upstream.status, headers });
    }
    const headers = new Headers();
    headers.set("content-type", type);
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch {
    return new Response("Couldn't load that page. Check the address and try again.", { status: 502 });
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/config" && request.method === "GET") return handleConfig(env);
    if (url.pathname === "/api/discord/claim" && request.method === "POST") {
      return handleDiscordClaim(request, env);
    }
    if (url.pathname === "/service/" && request.method === "GET") {
      return handleProxy(request, url);
    }
    return env.ASSETS.fetch(request);
  },
};
