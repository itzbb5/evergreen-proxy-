import assert from "node:assert/strict";
import test from "node:test";
import worker from "./worker.js";

test("serves the current app shell at the root URL", async () => {
  let assetUrl;
  const request = new Request("https://evergreen.example/?source=home");
  const response = await worker.fetch(request, {
    ASSETS: {
      fetch: async (assetRequest) => {
        assetUrl = new URL(assetRequest.url);
        return new Response("current Evergreen app");
      },
    },
  });
  assert.equal(await response.text(), "current Evergreen app");
  assert.equal(assetUrl.pathname, "/Evergreen.html");
  assert.equal(assetUrl.search, "?source=home");
});

test("rewrites page assets and installs a bridge for dynamic requests", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(
    '<html><head><title>Test</title></head><body><img src="/image.png" srcset="/small.png 1x, https://img.example/large.png 2x"><a href="/next">Next</a></body></html>',
    { headers: { "content-type": "text/html; charset=utf-8" } },
  );
  try {
    const request = new Request("https://evergreen.example/service/?url=https%3A%2F%2Fwww.example.com%2F");
    const response = await worker.fetch(request, {});
    const html = await response.text();
    assert.equal(response.status, 200);
    assert.match(html, /\/service\/\?url=https%3A%2F%2Fwww\.example\.com%2Fimage\.png/);
    assert.match(html, /\/service\/\?url=https%3A%2F%2Fimg\.example%2Flarge\.png/);
    assert.match(html, /XMLHttpRequest\.prototype\.open/);
    assert.match(html, /window\.fetch = function/);
    const injectedScripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/gi)];
    assert.doesNotThrow(() => new Function(injectedScripts[0][1]));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("proxies bounded POST requests and rewrites their origin", async () => {
  const originalFetch = globalThis.fetch;
  let upstream;
  globalThis.fetch = async (target, options) => {
    upstream = { target: new URL(target), options };
    return new Response('{"ok":true}', {
      headers: { "content-type": "application/json", "content-length": "11" },
    });
  };
  try {
    const request = new Request(
      "https://evergreen.example/service/?url=https%3A%2F%2Fapi.example.com%2Fplayer",
      {
        method: "POST",
        headers: { "content-type": "application/json", "CF-Connecting-IP": "198.51.100.20" },
        body: JSON.stringify({ videoId: "abcdefghijk" }),
      },
    );
    const response = await worker.fetch(request, {});
    assert.equal(response.status, 200);
    assert.equal(upstream.target.href, "https://api.example.com/player");
    assert.equal(upstream.options.method, "POST");
    assert.equal(upstream.options.headers.get("origin"), "https://api.example.com");
    assert.deepEqual(JSON.parse(new TextDecoder().decode(upstream.options.body)), { videoId: "abcdefghijk" });
    assert.equal(response.headers.get("content-length"), "11");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("blocks private destinations before making an upstream request", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error("Private destinations must not be fetched.");
  };
  try {
    const request = new Request("https://evergreen.example/service/?url=http%3A%2F%2F127.0.0.1%2F");
    const response = await worker.fetch(request, {});
    assert.equal(response.status, 403);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("forwards media range requests and preserves partial response headers", async () => {
  const originalFetch = globalThis.fetch;
  let upstreamHeaders;
  globalThis.fetch = async (_target, options) => {
    upstreamHeaders = options.headers;
    return new Response(new Uint8Array([1, 2, 3]), {
      status: 206,
      headers: {
        "content-type": "video/mp4",
        "content-range": "bytes 0-2/9",
        "content-length": "3",
        "accept-ranges": "bytes",
      },
    });
  };
  try {
    const request = new Request(
      "https://evergreen.example/service/?url=https%3A%2F%2Fmedia.example.com%2Fclip.mp4",
      { headers: { range: "bytes=0-2", "CF-Connecting-IP": "198.51.100.21" } },
    );
    const response = await worker.fetch(request, {});
    assert.equal(response.status, 206);
    assert.equal(upstreamHeaders.get("range"), "bytes=0-2");
    assert.equal(response.headers.get("content-range"), "bytes 0-2/9");
    assert.equal(response.headers.get("accept-ranges"), "bytes");
    assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [1, 2, 3]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
