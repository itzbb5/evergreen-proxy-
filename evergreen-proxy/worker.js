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

function rewriteUrl(value, base) {
  const raw = String(value).trim();
  if (!raw || /^(#|data:|javascript:|mailto:|tel:|blob:)/i.test(raw)) return value;
  try {
    const target = new URL(raw, base);
    if (!["http:", "https:"].includes(target.protocol)) return value;
    return wrap(target.href);
  } catch {
    return value;
  }
}

function rewriteSrcset(value, base, rewrite = rewriteUrl) {
  let position = 0;
  const candidates = [];
  while (position < value.length) {
    while (position < value.length && /[\s,]/.test(value[position])) position++;
    if (position >= value.length) break;
    const start = position;
    while (position < value.length && !/\s/.test(value[position])) position++;
    let url = value.slice(start, position);
    const trailingCommas = url.match(/,+$/)?.[0] || "";
    if (trailingCommas) url = url.slice(0, -trailingCommas.length);
    let descriptor = "";
    if (!trailingCommas) {
      const descriptorStart = position;
      while (position < value.length && value[position] !== ",") position++;
      descriptor = value.slice(descriptorStart, position).trim();
    }
    if (url) candidates.push([rewrite(url, base), descriptor].filter(Boolean).join(" "));
  }
  return candidates.join(", ");
}

function bridgeScript(base) {
  const safeBase = JSON.stringify(base).replace(/</g, "\\u003c");
  return `<script>(() => {
    const base = new URL(${safeBase});
    const prefix = ${JSON.stringify(PROXY_PREFIX)};
    const nativeFetch = window.fetch.bind(window);
    function route(value) {
      const raw = value instanceof Request ? value.url : value instanceof URL ? value.href : String(value);
      if (!raw || /^(#|data:|javascript:|mailto:|tel:|blob:)/i.test(raw)) return value;
      try {
        const target = new URL(raw, base);
        if (!/^https?:$/.test(target.protocol)) return value;
        if (target.origin === location.origin && target.pathname === "/service/") return value;
        return prefix + encodeURIComponent(target.href);
      } catch {
        return value;
      }
    }
    window.fetch = function(input, init) {
      if (input instanceof Request) {
        const request = init === undefined ? input : new Request(input, init);
        const url = route(request.url);
        return nativeFetch(url === request.url ? request : new Request(url, request));
      }
      const url = route(input);
      return nativeFetch(url === input ? input : url, init);
    };
    const open = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function(method, url, ...args) {
      return open.call(this, method, route(url), ...args);
    };
    const rewriteSet = ${rewriteSrcset.toString()};
    const setAttribute = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function(name, value) {
      if (/^(href|src|action|poster|data|formaction|xlink:href)$/i.test(name)) value = route(value);
      else if (name.toLowerCase() === "srcset") value = rewriteSet(value, base, (url) => route(url));
      return setAttribute.call(this, name, value);
    };
    for (const [type, properties] of [
      [HTMLAnchorElement, ["href"]], [HTMLAreaElement, ["href"]], [HTMLLinkElement, ["href"]],
      [HTMLImageElement, ["src"]], [HTMLScriptElement, ["src"]], [HTMLIFrameElement, ["src"]],
      [HTMLFormElement, ["action"]], [HTMLVideoElement, ["src", "poster"]], [HTMLAudioElement, ["src"]],
      [HTMLSourceElement, ["src"]], [HTMLTrackElement, ["src"]], [HTMLEmbedElement, ["src"]],
      [HTMLObjectElement, ["data"]]
    ]) {
      for (const property of properties) {
        const descriptor = Object.getOwnPropertyDescriptor(type.prototype, property);
        if (descriptor?.set && descriptor.configurable) {
          Object.defineProperty(type.prototype, property, {
            ...descriptor,
            set(value) { descriptor.set.call(this, route(value)); }
          });
        }
      }
    }
  })();</script>`;
}

function rewriteHtml(html, base) {
  const bridge = bridgeScript(base);
  const rewritten = html
    .replace(/(\s(?:href|src|action|poster|data|formaction|xlink:href)\s*=\s*)(["'])(.*?)\2/gi, (match, attribute, quote, value) =>
      `${attribute}${quote}${rewriteUrl(value.replace(/&amp;/g, "&"), base)}${quote}`)
    .replace(/(\s(?:href|src|action|poster|data|formaction|xlink:href)\s*=\s*)([^\s"'=<>`]+)/gi, (match, attribute, value) =>
      `${attribute}${rewriteUrl(value.replace(/&amp;/g, "&"), base)}`)
    .replace(/(\ssrcset\s*=\s*)(["'])(.*?)\2/gi, (match, attribute, quote, value) =>
      `${attribute}${quote}${rewriteSrcset(value, base)}${quote}`)
    .replace(/(\sstyle\s*=\s*)(["'])(.*?)\2/gi, (match, attribute, quote, value) =>
      `${attribute}${quote}${rewriteCss(value, base)}${quote}`)
    .replace(/<meta[^>]+http-equiv=["']?content-security-policy[^>]*>/gi, "");
  if (/<head\b[^>]*>/i.test(rewritten)) {
    return rewritten.replace(/<head\b[^>]*>/i, (head) => `${head}${bridge}`);
  }
  return `<head>${bridge}</head>${rewritten}`;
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
  if (!["GET", "HEAD", "POST"].includes(request.method)) {
    return new Response("This proxy only supports GET, HEAD, and POST requests.", {
      status: 405,
      headers: { allow: "GET, HEAD, POST" },
    });
  }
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
    const requestHeaders = new Headers();
    for (const name of ["accept", "accept-language", "content-type", "range"]) {
      const value = request.headers.get(name);
      if (value) requestHeaders.set(name, value);
    }
    requestHeaders.set("user-agent", request.headers.get("user-agent") || "Mozilla/5.0");
    requestHeaders.set("origin", target.origin);
    requestHeaders.set("referer", target.href);

    let body;
    if (request.method === "POST") {
      const contentLength = Number(request.headers.get("content-length") || 0);
      if (contentLength > 2 * 1024 * 1024) return new Response("Request body is too large.", { status: 413 });
      body = await request.arrayBuffer();
      if (body.byteLength > 2 * 1024 * 1024) return new Response("Request body is too large.", { status: 413 });
    }
    const upstream = await fetch(target, {
      method: request.method,
      redirect: "manual",
      headers: requestHeaders,
      body,
    });
    const location = upstream.headers.get("location");
    if (upstream.status >= 300 && upstream.status < 400 && location) {
      return new Response(null, {
        status: [301, 302, 303, 307, 308].includes(upstream.status) ? upstream.status : 302,
        headers: { location: new URL(wrap(new URL(location, target).href), url.origin).href },
      });
    }

    const type = upstream.headers.get("content-type") || "application/octet-stream";
    const responseHeaders = new Headers({ "content-type": type });
    const isText = /text\/(?:html|css)/i.test(type);
    for (const name of ["cache-control", "content-disposition", "etag", "expires", "last-modified",
      ...(isText ? [] : ["accept-ranges", "content-length", "content-range"])]) {
      const value = upstream.headers.get(name);
      if (value) responseHeaders.set(name, value);
    }
    if ([204, 205, 304].includes(upstream.status)) {
      return new Response(null, { status: upstream.status, headers: responseHeaders });
    }
    if (/text\/html/i.test(type)) {
      return new Response(rewriteHtml(await upstream.text(), target.href), { status: upstream.status, headers: responseHeaders });
    }
    if (/text\/css/i.test(type)) {
      return new Response(rewriteCss(await upstream.text(), target.href), { status: upstream.status, headers: responseHeaders });
    }
    return new Response(request.method === "HEAD" ? null : upstream.body, { status: upstream.status, headers: responseHeaders });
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
    if (url.pathname === "/service/") {
      return handleProxy(request, url);
    }
    if (url.pathname === "/" && (request.method === "GET" || request.method === "HEAD")) {
      const appUrl = new URL("/Evergreen.html", url);
      appUrl.search = url.search;
      return env.ASSETS.fetch(new Request(appUrl, request));
    }
    return env.ASSETS.fetch(request);
  },
};
