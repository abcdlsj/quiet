// Records rAF frame intervals for each UI animation in headless Chrome and
// reports frames slower than one 60Hz frame budget (16.7ms).
//
//   pnpm --filter @quiet/desktop exec vite --port 1430 --strictPort &
//   node apps/desktop/scripts/ui-harness/measure.mjs [http://localhost:1430/]
//
// The page runs against `mock-tauri.js` fixtures (10k stream notes). Inputs are
// dispatched inside the headless page only.
import { launchChrome, openApp } from "./cdp.mjs";

const URL_ARG = process.argv[2] ?? "http://localhost:1430/";
const BUDGET = 16.7;
// Headless Chrome ticks rAF at a 60Hz vsync with ±0.1ms timestamp jitter, so a
// "frame over budget" is an interval above one frame plus 1ms of jitter
// (i.e. at least one missed vsync).
const JITTER = 1;

const RECORDER = `
window.__frames = {
  start() {
    this.deltas = [];
    this.longFrames = [];
    this.running = true;
    let last = null;
    const tick = (t) => {
      if (last !== null) this.deltas.push(t - last);
      last = t;
      if (this.running) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    try {
      this.obs = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) this.longFrames.push(Math.round(e.duration));
      });
      this.obs.observe({ type: "long-animation-frame" });
    } catch {}
  },
  stop() {
    this.running = false;
    this.obs?.disconnect();
    const d = this.deltas.slice().sort((a, b) => a - b);
    const pct = (p) => d[Math.min(d.length - 1, Math.floor(d.length * p))] ?? 0;
    return {
      frames: d.length,
      p50: +pct(0.5).toFixed(2),
      p95: +pct(0.95).toFixed(2),
      max: +(d[d.length - 1] ?? 0).toFixed(2),
      over: this.deltas.filter((x) => x > ${BUDGET + JITTER}).map((x) => +x.toFixed(1)),
      longAnimationFrames: this.longFrames,
    };
  },
};
`;

const click = (selector, index = 0, init = "{}") => `
  (() => {
    const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}];
    if (!el) throw new Error(${JSON.stringify("missing " + selector)});
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, ...${init} }));
  })()`;

const key = (k, mods = "{}") =>
  `window.dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(k)}, bubbles: true, ...${mods} }))`;

const scrollFor = (selector, ms, pxPerFrame) => `
  new Promise((resolve) => {
    const el = document.querySelector(${JSON.stringify(selector)});
    const t0 = performance.now();
    const step = () => {
      el.scrollTop += ${pxPerFrame};
      if (performance.now() - t0 < ${ms}) requestAnimationFrame(step);
      else resolve(el.scrollTop);
    };
    requestAnimationFrame(step);
  })`;

// Simulates dragging the first tree row across the others for `ms`.
const dragFor = (ms) => `
  new Promise((resolve) => {
    const rows = [...document.querySelectorAll(".tree-row")];
    const src = rows[rows.length - 1];
    const dt = new DataTransfer();
    src.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: dt }));
    const t0 = performance.now();
    let i = 0;
    const step = () => {
      const targets = [...document.querySelectorAll(".tree-row")].slice(0, -1);
      const target = targets[Math.floor(i / 6) % targets.length];
      const r = target.getBoundingClientRect();
      target.dispatchEvent(new DragEvent("dragover", {
        bubbles: true, cancelable: true, dataTransfer: dt,
        clientX: r.left + 20, clientY: r.top + ((i % 6) / 5) * r.height,
      }));
      i += 1;
      if (performance.now() - t0 < ${ms}) requestAnimationFrame(step);
      else {
        src.dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer: dt }));
        resolve(i);
      }
    };
    requestAnimationFrame(step);
  })`;

const SCENARIOS = [
  { name: "page open (tree click)", act: click(".tree-row", 0), settle: 450 },
  { name: "page switch (page to page)", act: click(".tree-row", 2), settle: 450 },
  { name: "page tree expand", act: click(".tree-chevron", 0), settle: 400 },
  { name: "page tree collapse", act: click(".tree-chevron", 0), settle: 400 },
  { name: "page tree drag (dragover sweep)", act: dragFor(1200), settle: 200 },
  { name: "side peek open", act: click(".tree-row", 1, "{ altKey: true }"), settle: 500 },
  { name: "side peek close (Esc)", act: key("Escape"), settle: 450 },
  { name: "Cmd+K open", act: key("k", "{ metaKey: true }"), settle: 400 },
  { name: "Cmd+K close", act: key("k", "{ metaKey: true }"), settle: 400 },
  { name: "theme switch", act: click('[aria-label^="Switch theme"]'), settle: 600 },
  { name: "page close (back to stream)", act: click(".nav-item", 1), settle: 500 },
  {
    name: "stream list scroll (10k notes)",
    act: scrollFor(".stream-shell .canvas-scroll", 2500, 40),
    settle: 100,
  },
  {
    name: "stream grid scroll (10k notes)",
    before: `(() => { const b = document.querySelector('[aria-label="Grid view"]'); if (!b) return "skip"; b.click(); })()`,
    act: scrollFor(".stream-shell .canvas-scroll", 2500, 40),
    settle: 100,
  },
  {
    name: "heatmap open",
    before: click(".tree-row", 0),
    act: click('[aria-label="Show activity heatmap"]'),
    settle: 400,
  },
];

const client = await launchChrome({ port: 9335 });
const results = [];
try {
  await openApp(client, { url: URL_ARG, scheme: "light" });
  await client.evaluate(RECORDER);
  for (const sc of SCENARIOS) {
    if (sc.before) {
      const r = await client.evaluate(sc.before).catch((e) => String(e));
      if (r === "skip") {
        results.push({ name: sc.name, skipped: true });
        continue;
      }
      await client.sleep(700);
    }
    process.stderr.write(`· ${sc.name}\n`);
    await client.evaluate("window.__frames.start()");
    await client.sleep(50);
    let error = null;
    try {
      await Promise.race([
        client.evaluate(sc.act),
        new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 8000)),
      ]);
    } catch (e) {
      error = String(e.message ?? e);
    }
    await client.sleep(sc.settle);
    const stats = await client.evaluate("window.__frames.stop()");
    results.push({ name: sc.name, ...stats, ...(error ? { error } : {}) });
    await client.sleep(300);
  }
} finally {
  client.close();
}

for (const r of results) {
  if (r.skipped) {
    console.log(`${r.name.padEnd(36)} skipped`);
    continue;
  }
  const flag = r.over.length ? `  >16.7ms: [${r.over.join(", ")}]` : "";
  const loaf = r.longAnimationFrames.length ? `  LoAF: [${r.longAnimationFrames.join(", ")}]` : "";
  console.log(
    `${r.name.padEnd(36)} frames=${String(r.frames).padStart(4)} p50=${r.p50.toFixed(2)} p95=${r.p95.toFixed(2)} max=${r.max.toFixed(2)}${flag}${loaf}${r.error ? `  ERROR: ${r.error}` : ""}`
  );
}
if (process.env.JSON_OUT) {
  const { writeFileSync } = await import("node:fs");
  writeFileSync(process.env.JSON_OUT, JSON.stringify(results, null, 2));
}
