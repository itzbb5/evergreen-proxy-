const form = document.querySelector("#addressForm");
const address = document.querySelector("#address");
const browserFrame = document.querySelector("#browserFrame");
const status = document.querySelector("#status");
const error = document.querySelector("#error");
const currentUrl = document.querySelector("#currentUrl");

let controller;
let frame;

function normalizeAddress(value) {
  const input = value.trim();
  if (!input) return "";
  if (/^https?:\/\//i.test(input)) return input;
  if (/^[^\s]+\.[a-z]{2,}(\/.*)?$/i.test(input)) return `https://${input}`;
  return `https://www.bing.com/search?q=${encodeURIComponent(input)}`;
}

async function initialize() {
  controller = await initBootstrap();
  const plugins = [];
  if (window.$scramjetUtils?.UrlWatcherPlugin) {
    plugins.push(new $scramjetUtils.UrlWatcherPlugin((url) => {
      currentUrl.textContent = url;
    }));
  }
  if (window.$scramjetUtils?.CatchEscapedLinksPlugin) {
    plugins.push(new $scramjetUtils.CatchEscapedLinksPlugin((url) =>
      new URL(`/?goto=${encodeURIComponent(url.href)}`, location.origin)
    ));
  }
  frame = controller.createFrame(browserFrame, { plugins });
}

async function navigate(value) {
  const url = normalizeAddress(value);
  if (!url) return;
  error.hidden = true;
  status.textContent = "Loading";
  address.value = url;
  try {
    if (!frame) await initialize();
    await frame.go(url);
    currentUrl.textContent = url;
    status.textContent = "Loaded";
  } catch (reason) {
    status.textContent = "Could not load";
    error.textContent = reason instanceof Error ? reason.message : String(reason);
    error.hidden = false;
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  navigate(address.value);
});

const initialUrl = new URL(location.href).searchParams.get("goto");
if (initialUrl) navigate(initialUrl);
