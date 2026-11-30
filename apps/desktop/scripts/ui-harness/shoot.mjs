// Captures README / review screenshots in headless Chrome against the
// `mock-tauri.js` sample workspace (deterministic fixtures, fixed "now").
//
//   pnpm --filter @quiet/desktop exec vite --port 1430 --strictPort &
//   node apps/desktop/scripts/ui-harness/shoot.mjs [outDir] [url] [only,names]
//
// Writes `<name>-<scheme>.png` (2x device pixels). All input is dispatched
// inside the headless page; the real desktop session is never touched.
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { launchChrome, openApp } from "./cdp.mjs";

const OUT = resolve(process.argv[2] ?? "/tmp/quiet-shots");
const URL_ARG = process.argv[3] ?? "http://localhost:1430/";
const ONLY = process.argv[4] ? new Set(process.argv[4].split(",")) : null;
const SCHEMES = (process.env.SCHEMES ?? "light,dark").split(",");
// A smaller sample than the 10k perf fixture so the heatmap shows quiet days.
const STREAM_COUNT = Number(process.env.STREAM_COUNT ?? 1500);
const preamble = `window.__QUIET_MOCK_STREAM_COUNT__ = ${STREAM_COUNT};\n`;
mkdirSync(OUT, { recursive: true });

const click = (selector, index = 0, init = "{}") => `
  (() => {
    const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}];
    if (!el) throw new Error(${JSON.stringify("missing " + selector)});
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, ...${init} }));
  })()`;

const key = (k, mods = "{}") =>
  `window.dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(k)}, bubbles: true, ...${mods} }))`;

// Sets a React-controlled input's value and fires `input`.
const type = (selector, text) => `
  (() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setter.call(el, ${JSON.stringify(text)});
    el.dispatchEvent(new Event("input", { bubbles: true }));
  })()`;

// Hovers the busiest visible heatmap cell so the tooltip is in frame.
const hoverBusiestCell = `
  (() => {
    const cells = [...document.querySelectorAll('.heatmap-grid [data-level="4"]')];
    const el = cells[Math.floor(cells.length * 0.6)] ?? cells[0];
    el?.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
  })()`;

// Resets per-shot UI state stored in localStorage, then reloads.
const resetStorage = (entries) => `
  (() => {
    localStorage.clear();
    for (const [k, v] of ${JSON.stringify(entries)}) localStorage.setItem(k, v);
  })()`;

const SHOTS = [
  { name: "stream", steps: [] },
  {
    name: "page-peek",
    steps: [
      [click(".tree-row", 0), 700],
      [click(".doc-child-row", 0, "{ altKey: true }"), 900],
    ],
  },
  {
    name: "card-grid",
    storage: [["quiet.viewMode.stream", "grid"]],
    steps: [],
  },
  {
    name: "settings",
    steps: [
      [click('[aria-label="Open settings"]'), 600],
      [`document.querySelector("#settings-typography")?.scrollIntoView({ block: "start" })`, 300],
    ],
  },
  {
    name: "search",
    steps: [
      [key("k", "{ metaKey: true }"), 400],
      [type(".search-input", "孔乙己"), 700],
    ],
  },
  {
    name: "heatmap",
    storage: [["quiet.heatmapOpen.stream", "1"]],
    steps: [[hoverBusiestCell, 300]],
  },
  {
    name: "heatmap-page",
    storage: [["quiet.heatmapOpen.page:01JPAGE00000001", "1"]],
    steps: [
      [click(".tree-row", 0), 700],
      [`document.querySelector(".doc-children")?.scrollIntoView({ block: "center" })`, 300],
    ],
  },
];

const client = await launchChrome({ port: 9336 });
try {
  for (const scheme of SCHEMES) {
    for (const shot of SHOTS) {
      if (ONLY && !ONLY.has(shot.name)) continue;
      await openApp(client, { url: URL_ARG, scheme, width: 1280, height: 800, reducedMotion: true, preamble });
      await client.evaluate(resetStorage(shot.storage ?? []));
      await openApp(client, { url: URL_ARG, scheme, width: 1280, height: 800, reducedMotion: true, preamble });
      for (const [step, wait] of shot.steps) {
        await client.evaluate(step);
        await client.sleep(wait);
      }
      await client.sleep(300);
      const file = join(OUT, `${shot.name}-${scheme}.png`);
      await client.screenshot(file);
      process.stderr.write(`· ${file}\n`);
    }
  }
} finally {
  client.close();
}
