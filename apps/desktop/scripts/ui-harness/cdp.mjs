// Minimal Chrome DevTools Protocol client for headless UI checks (Node 22+:
// global WebSocket/fetch). Drives an isolated headless Chrome only; it never
// touches the real desktop session.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME =
  process.env.CHROME_BIN ??
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function launchChrome({ port = 9333 } = {}) {
  const profile = mkdtempSync(join(tmpdir(), "quiet-cdp-"));
  const proc = spawn(
    CHROME,
    [
      "--headless=new",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--hide-scrollbars",
      "--force-color-profile=srgb",
      "--window-size=1280,820",
    ],
    { stdio: "ignore" }
  );
  for (let i = 0; i < 100; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (res.ok) break;
    } catch {
      // not ready yet
    }
    await sleep(100);
  }
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = targets.find((t) => t.type === "page");
  const client = await connect(page.webSocketDebuggerUrl);
  client.close = () => proc.kill("SIGTERM");
  return client;
}

async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  let nextId = 0;
  const pending = new Map();
  const listeners = new Map();
  ws.onmessage = (msg) => {
    const data = JSON.parse(msg.data);
    if (data.id && pending.has(data.id)) {
      const { resolve, reject } = pending.get(data.id);
      pending.delete(data.id);
      if (data.error) reject(new Error(JSON.stringify(data.error)));
      else resolve(data.result);
    } else if (data.method) {
      for (const fn of listeners.get(data.method) ?? []) fn(data.params);
    }
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      nextId += 1;
      pending.set(nextId, { resolve, reject });
      ws.send(JSON.stringify({ id: nextId, method, params }));
    });
  const on = (method, fn) => {
    if (!listeners.has(method)) listeners.set(method, []);
    listeners.get(method).push(fn);
  };
  const evaluate = async (expression) => {
    const res = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(
        `${res.exceptionDetails.text} ${res.exceptionDetails.exception?.description ?? ""}`
      );
    }
    return res.result.value;
  };
  const screenshot = async (path, clip) => {
    const res = await send("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: false,
      ...(clip ? { clip } : {}),
    });
    writeFileSync(path, Buffer.from(res.data, "base64"));
  };
  return { send, on, evaluate, screenshot, sleep };
}

export async function openApp(
  client,
  { url, scheme = "light", width = 1280, height = 820, reducedMotion = false, preamble = "" }
) {
  // `preamble` runs before the mock (e.g. `window.__QUIET_MOCK_STREAM_COUNT__ = 1500;`).
  // The book texts used as page bodies ship as JSON next to the mock.
  const texts = readFileSync(new URL("./fixture-texts.json", import.meta.url), "utf8");
  const mock =
    preamble +
    `window.__QUIET_MOCK_TEXTS__ = ${texts};\n` +
    readFileSync(new URL("./mock-tauri.js", import.meta.url), "utf8");
  await client.send("Page.enable");
  await client.send("Runtime.enable");
  await client.send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: 2,
    mobile: false,
  });
  await client.send("Emulation.setEmulatedMedia", {
    features: [
      { name: "prefers-color-scheme", value: scheme },
      { name: "prefers-reduced-motion", value: reducedMotion ? "reduce" : "no-preference" },
    ],
  });
  // Replace (not stack) the mock when a session opens the app more than once.
  if (client.mockScriptId) {
    await client.send("Page.removeScriptToEvaluateOnNewDocument", {
      identifier: client.mockScriptId,
    });
  }
  const { identifier } = await client.send("Page.addScriptToEvaluateOnNewDocument", {
    source: mock,
  });
  client.mockScriptId = identifier;
  await client.send("Page.navigate", { url });
  for (let i = 0; i < 100; i += 1) {
    const ready = await client
      .evaluate("!!document.querySelector('.sidebar') && document.fonts.status === 'loaded'")
      .catch(() => false);
    if (ready) break;
    await sleep(100);
  }
  await sleep(400);
}
