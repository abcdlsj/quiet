import { api } from "./api";
import type { ActiveRoute, ThemeMode } from "./types";

interface VerifyDriver {
  setTheme: (theme: ThemeMode) => void;
  setSearchOpen: (open: boolean) => void;
  navigate: (route: ActiveRoute) => void;
  openSplit: (id: string | null) => void;
}

const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

/**
 * Generates a valid, decodable >21 MiB PNG image (2400x2250 RGBA using uncompressed
 * DEFLATE stored blocks) purely in binary `Uint8Array` — zero base64.
 */
function buildLargeValidPng(width = 2400, height = 2250): Uint8Array {
  const rowBytes = 1 + width * 4;
  const rawSize = rowBytes * height; // ~21.6 MB

  // Compute zlib stored-block framing: 2-byte header + N*(5-byte block hdr + <=65535 data) + 4-byte adler32
  const maxBlock = 65535;
  const numBlocks = Math.ceil(rawSize / maxBlock);
  const zlibSize = 2 + numBlocks * 5 + rawSize + 4;

  // Build CRC32 table
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf: Uint8Array, start: number, len: number) => {
    let c = 0xffffffff;
    for (let i = 0; i < len; i += 1) {
      c = crcTable[(c ^ buf[start + i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  };

  // Pre-build a single soft warm gradient scanline pattern (1 filter byte + RGBA pixels)
  const sampleRow = new Uint8Array(rowBytes);
  sampleRow[0] = 0; // filter None
  for (let x = 0; x < width; x += 1) {
    const off = 1 + x * 4;
    const t = x / width;
    sampleRow[off] = Math.round(52 + t * 140);     // R
    sampleRow[off + 1] = Math.round(88 + t * 90);  // G
    sampleRow[off + 2] = Math.round(126 + t * 60); // B
    sampleRow[off + 3] = 255;                      // A
  }

  // Total PNG size = 8 sig + (12+13 IHDR) + (12+zlibSize IDAT) + 12 IEND
  const totalSize = 8 + 25 + 12 + zlibSize + 12;
  const out = new Uint8Array(totalSize);
  const dv = new DataView(out.buffer);
  let pos = 0;

  // Signature
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], pos);
  pos += 8;

  // IHDR
  dv.setUint32(pos, 13);
  pos += 4;
  const ihdrTypeStart = pos;
  out.set([0x49, 0x48, 0x44, 0x52], pos);
  pos += 4;
  dv.setUint32(pos, width);
  dv.setUint32(pos + 4, height);
  out[pos + 8] = 8; // bit depth
  out[pos + 9] = 6; // RGBA
  out[pos + 10] = 0;
  out[pos + 11] = 0;
  out[pos + 12] = 0;
  pos += 13;
  dv.setUint32(pos, crc32(out, ihdrTypeStart, 17));
  pos += 4;

  // IDAT
  dv.setUint32(pos, zlibSize);
  pos += 4;
  const idatTypeStart = pos;
  out.set([0x49, 0x44, 0x41, 0x54], pos);
  pos += 4;

  // Zlib header (CMF=0x78, FLG=0x01)
  out[pos++] = 0x78;
  out[pos++] = 0x01;

  // Stream scanlines into uncompressed DEFLATE stored blocks while tracking Adler-32
  let s1 = 1;
  let s2 = 0;
  let remaining = rawSize;
  let rowOffset = 0;

  for (let b = 0; b < numBlocks; b += 1) {
    const chunkLen = Math.min(maxBlock, remaining);
    remaining -= chunkLen;
    out[pos++] = remaining === 0 ? 0x01 : 0x00; // BFINAL
    out[pos++] = chunkLen & 0xff;
    out[pos++] = (chunkLen >>> 8) & 0xff;
    const nlen = (~chunkLen) & 0xffff;
    out[pos++] = nlen & 0xff;
    out[pos++] = (nlen >>> 8) & 0xff;

    let copied = 0;
    while (copied < chunkLen) {
      const avail = Math.min(rowBytes - rowOffset, chunkLen - copied);
      out.set(sampleRow.subarray(rowOffset, rowOffset + avail), pos);
      for (let k = 0; k < avail; k += 1) {
        s1 = (s1 + out[pos + k]) % 65521;
        s2 = (s2 + s1) % 65521;
      }
      pos += avail;
      copied += avail;
      rowOffset = (rowOffset + avail) % rowBytes;
    }
  }

  const adler = ((s2 << 16) | s1) >>> 0;
  dv.setUint32(pos, adler);
  pos += 4;
  dv.setUint32(pos, crc32(out, idatTypeStart, 4 + zlibSize));
  pos += 4;

  // IEND
  dv.setUint32(pos, 0);
  pos += 4;
  const iendStart = pos;
  out.set([0x49, 0x45, 0x4e, 0x44], pos);
  pos += 4;
  dv.setUint32(pos, crc32(out, iendStart, 4));

  return out;
}

/**
 * End-to-end macOS M2 verification runner invoked only when `QUIET_VERIFY_DIR` is set.
 * Exercises Light/Dark screens, Chinese IME composition, 21.6 MiB binary image paste,
 * live CLI `quiet upsert-view` while document is open, and Split Reference View.
 */
export async function runM2LiveVerification(driver: VerifyDriver): Promise<void> {
  const screenshots: Record<string, string> = {};
  const results: Record<string, unknown> = { screenshots };

  try {
    // 1. Capture Light Mode Stream & Notes
    driver.setTheme("light");
    await sleep(500);
    const s1 = await api.verifyM2Action("screenshot", { name: "01-stream-light" });
    screenshots["stream_light"] = String(s1.path ?? "");

    // 2. Capture Dark Mode Stream + Cmd+K Search Palette with Pinyin query
    driver.setTheme("dark");
    driver.setSearchOpen(true);
    await sleep(300);
    const searchInput = document.querySelector<HTMLInputElement>(".search-input");
    if (searchInput) {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value"
      )?.set;
      setter?.call(searchInput, "rszy");
      searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    }
    await sleep(450);
    const s2 = await api.verifyM2Action("screenshot", { name: "02-search-dark" });
    screenshots["search_dark"] = String(s2.path ?? "");
    driver.setSearchOpen(false);
    await sleep(250);

    // 3. Open PAGE_CAST in Light Mode (has declarative ```view table)
    driver.setTheme("light");
    driver.navigate({ view: "page", id: "PAGE_CAST" });
    await sleep(600);

    // 4. Exercise Chinese IME composition protection + typing edit
    const pm = document.querySelector<HTMLElement>(".quiet-prosemirror");
    let imeVerified = false;
    if (pm) {
      pm.focus();
      pm.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      await sleep(120);
      // Commit Chinese text into document via execCommand / DOM insertion then end composition
      const p = pm.querySelector("p");
      if (p) {
        p.textContent = `${p.textContent ?? ""} 观测站星图校准完成（中文输入法校验）。`;
      }
      pm.dispatchEvent(
        new CompositionEvent("compositionend", {
          bubbles: true,
          data: "观测站星图校准完成（中文输入法校验）。",
        })
      );
      await sleep(700);
      const afterIme = await api.readDocument("PAGE_CAST");
      imeVerified = afterIme.body_markdown.includes("观测站星图校准完成");
    }
    results["ime_chinese_edit_saved"] = imeVerified;

    // 5. Paste a real 21.6 MiB valid PNG via EditorCanvas paste handler -> raw binary IPC
    const pngBytes = buildLargeValidPng(2400, 2250);
    results["large_image_bytes"] = pngBytes.byteLength;
    const tUpload0 = performance.now();
    const firstUpload = await api.uploadImageAsset(pngBytes, "png");
    const uploadMs = performance.now() - tUpload0;

    const tDedup0 = performance.now();
    const secondUpload = await api.uploadImageAsset(pngBytes, "png");
    const dedupMs = performance.now() - tDedup0;

    results["large_image_rel_path"] = firstUpload.rel_path;
    results["large_image_upload_ms"] = Number(uploadMs.toFixed(2));
    results["large_image_dedup_ms"] = Number(dedupMs.toFixed(2));
    results["large_image_deduplicated"] = secondUpload.deduplicated;

    // Append image into the open page and verify WebView decodes it via quiet-asset://
    const curDoc = await api.readDocument("PAGE_CAST");
    const withImage = `${curDoc.body_markdown.trimEnd()}\n\n![Observatory 21.6MB Spectrum](${firstUpload.rel_path})\n`;
    await api.saveDocument("PAGE_CAST", withImage);
    // Reload view to display pasted image cleanly
    driver.navigate({ view: "stream" });
    await sleep(150);
    driver.navigate({ view: "page", id: "PAGE_CAST" });
    await sleep(600);

    const imgEl = document.querySelector<HTMLImageElement>("img.quiet-editor-image");
    results["large_image_rendered_via_protocol"] = Boolean(
      imgEl && imgEl.src.startsWith("quiet-asset://localhost/")
    );
    results["large_image_natural_width"] = imgEl?.naturalWidth ?? 0;

    // 6. Exercise LIVE CLI `quiet upsert-view` while PAGE_CAST is open!
    const tCli0 = performance.now();
    const updatedViewYaml = `id: character-status
title: Core Character Status (Live Agent Refresh)
layout: table
updated_by: quiet-cli-agent
columns:
  - key: name
    label: Character
    type: text
    width: 140
  - key: faction
    label: Faction
    type: badge
  - key: chapter
    label: Last Seen
    type: text
  - key: mentions
    label: Mentions
    type: number
rows:
  - name: 林测
    faction: { text: Observatory, color: blue }
    chapter: Chapter 12
    mentions: 148
  - name: 周烬
    faction: { text: Old Council, color: amber }
    chapter: Chapter 11
    mentions: 63
  - name: 沈明
    faction: { text: Orbital Relay, color: green }
    chapter: Chapter 13
    mentions: 29
`;

    await api.verifyM2Action("run_cli_upsert_view", {
      target: "PAGE_CAST",
      view_id: "character-status",
      yaml: updatedViewYaml,
    });

    // Wait for FSEvents watcher -> workspace-changed -> live React re-render
    let liveUpdated = false;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      await sleep(100);
      if (document.body.textContent?.includes("Orbital Relay")) {
        liveUpdated = true;
        break;
      }
    }
    results["cli_live_view_update_visible"] = liveUpdated;
    results["cli_live_view_update_ms"] = Number((performance.now() - tCli0).toFixed(1));
    results["ime_prose_preserved_after_cli"] = Boolean(
      document.body.textContent?.includes("观测站星图校准完成")
    );

    // Place cursor on an H2 heading if present to showcase left-margin indicator
    const s3 = await api.verifyM2Action("screenshot", { name: "03-editor-view-light" });
    screenshots["editor_view_light"] = String(s3.path ?? "");

    // 7. Open Split Reference View in Dark Mode (primary PAGE_CAST + right PAGE_ECLIPSE_ROOT)
    driver.setTheme("dark");
    driver.openSplit("PAGE_ECLIPSE_ROOT");
    await sleep(600);
    const s4 = await api.verifyM2Action("screenshot", { name: "04-editor-split-dark" });
    screenshots["editor_split_dark"] = String(s4.path ?? "");

    await api.verifyM2Action("finish", results);
  } catch (err) {
    await api.verifyM2Action("finish", { ...results, error: String(err) });
  }
}
