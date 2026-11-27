/*
 * Browser-side mock of `window.__TAURI_INTERNALS__` for headless UI checks.
 *
 * Injected by `shoot.mjs` through CDP `Page.addScriptToEvaluateOnNewDocument`
 * before the Vite dev bundle loads, so `@tauri-apps/api` `invoke()` calls resolve
 * against deterministic fixture data (mixed Chinese + English content) instead of
 * the Rust backend. Never bundled into the app.
 */
(() => {
  const DAY = 86_400_000;
  // Fixed "now" so screenshots and heatmaps are reproducible.
  const NOW = Date.UTC(2026, 10, 26, 14, 30);
  const STREAM_COUNT = Number(window.__QUIET_MOCK_STREAM_COUNT__ || 10000);

  let seed = 20261126;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];

  const SENTENCES = [
    "清晨在观测站整理星图，发现日冕边缘有一道不规则的暗纹。",
    "Rust 的所有权模型让并发写入变得可推理，但生命周期标注仍然需要耐心。",
    "读完《看不见的城市》第三章，卡尔维诺把记忆写成了一座会呼吸的城。",
    "Tauri v2 的 IPC 通道支持原始二进制负载，粘贴 50MB 原图也不需要 Base64。",
    "周烬在旧城议会的发言比预想中更克制，伏笔应该埋在第十一章。",
    "今天跑了 8 公里，配速 5'20\"，回来后写了两段关于潮汐锁定的设定。",
    "SQLite FTS5 的 bm25() 权重调成 10:1:4 之后，标题命中终于排到了前面。",
    "把 Notion 导出的 1,248 条随笔迁进本地目录，冷启动依旧不到 150ms。",
    "想法：小说的第二卷可以用观测日志的形式推进，每章开头是一段仪器读数。",
    "Weekly review: shipped the split pane, fixed IME composition flicker, read 2 papers.",
    "晚饭后散步，桂花开了。想起去年这个时候也在写同一个章节。",
    "A quiet tool should disappear while you write and reappear when you need to look back.",
    "林测把望远镜对准北天极，记录下 23:47 的那次闪烁，持续约 0.8 秒。",
    "整理了 TanStack Virtual 的测量逻辑：先估算高度，再用 ResizeObserver 回填真实值。",
    "下午的会议很长，但关于同步协议的三路合并终于达成一致：按行合并，冲突保留双方。",
    "Draft: the eclipse is not an event but a negotiation between two orbits.",
  ];
  const TAGS = ["novel", "日食之影", "tech", "reading", "life", "idea", "weekly", "rust", "设定"];

  const makeId = (prefix, n) => `${prefix}${String(n).padStart(8, "0")}`;

  // ---------------------------------------------------------------- stream
  const stream = [];
  for (let i = 0; i < STREAM_COUNT; i += 1) {
    const ageDays = Math.pow(rand(), 1.35) * 720;
    const created = Math.round(NOW - ageDays * DAY - rand() * 3_600_000);
    const sentenceCount = 1 + Math.floor(Math.pow(rand(), 2) * 7);
    const parts = [];
    for (let s = 0; s < sentenceCount; s += 1) parts.push(pick(SENTENCES));
    const body = parts.join(rand() > 0.6 ? "\n\n" : "");
    const excerpt = body.length > 300 ? body.slice(0, 300) : body;
    const tagCount = rand() > 0.55 ? 1 + Math.floor(rand() * 2) : 0;
    const tags = [];
    for (let t = 0; t < tagCount; t += 1) {
      const tag = pick(TAGS);
      if (!tags.includes(tag)) tags.push(tag);
    }
    // Some notes get a later edit; edits that would land after "now" are dropped
    // rather than clamped, which would pile them all onto today.
    const laterEdit = created + Math.floor(rand() * 40) * DAY;
    const edited = rand() > 0.7 && laterEdit <= NOW ? laterEdit : created;
    stream.push({
      id: makeId("01JSTREAM", i),
      rel_path: `stream/${new Date(created).toISOString().slice(0, 7)}/${makeId("01JSTREAM", i)}.md`,
      kind: "stream",
      parent_id: null,
      sort_order: 0,
      title: rand() > 0.8 ? pick(["观测日志", "随手记", "Reading notes", "周记", "灵感"]) : "",
      excerpt,
      is_truncated: body.length > 300 || body.split("\n").length > 8,
      char_count: body.length,
      tags,
      agent_processed: rand() > 0.5,
      meta_json: JSON.stringify({ id: makeId("01JSTREAM", i), tags }),
      content_hash: `h${i}`,
      created_ms: created,
      updated_ms: Math.min(NOW, edited),
      __body: body,
    });
  }
  stream.sort((a, b) => b.created_ms - a.created_ms);

  // ----------------------------------------------------------------- pages
  const pageBodies = {};
  const pages = [];
  let pageSeq = 0;
  const addPage = (title, parent, opts = {}) => {
    pageSeq += 1;
    const id = makeId("01JPAGE", pageSeq);
    const parentRec = parent ? pages.find((p) => p.id === parent) : null;
    const dir = parentRec ? parentRec.rel_path.replace(/\.md$/, "") : "pages";
    const created = opts.created ?? NOW - (40 + pageSeq * 9) * DAY;
    const body = opts.body ?? `${pick(SENTENCES)}\n\n${pick(SENTENCES)}${pick(SENTENCES)}`;
    const extra = opts.extra ?? {};
    const tags = opts.tags ?? [];
    const meta = {
      id,
      title,
      created_at: new Date(created).toISOString(),
      updated_at: new Date(opts.updated ?? created + 3 * DAY).toISOString(),
      tags,
      ...extra,
    };
    pages.push({
      id,
      rel_path: `${dir}/${title}.md`,
      kind: "page",
      parent_id: parent,
      sort_order: pages.filter((p) => p.parent_id === parent).length,
      title,
      excerpt: body.replace(/[#>*`|-]/g, "").slice(0, 300),
      is_truncated: body.length > 300,
      char_count: body.replace(/\s/g, "").length,
      tags,
      agent_processed: false,
      meta_json: JSON.stringify(meta),
      content_hash: `p${pageSeq}`,
      created_ms: created,
      updated_ms: opts.updated ?? created + 3 * DAY,
    });
    pageBodies[id] = body;
    return id;
  };

  const novel = addPage("日食之影", null, {
    tags: ["novel", "日食之影"],
    extra: { status: "drafting", volume: 2, target_words: 300000, genre: "科幻 / Sci-fi" },
    created: NOW - 400 * DAY,
    updated: NOW - 2 * DAY,
    body: `> 一场持续了三百年的日食，和一座只在阴影里运转的观测站。

## 故事梗概

林测是观测站最后一位值守员。她在 2047 年的冬天发现，日冕边缘的暗纹并不是噪声，而是一段**有规律的信号**。周烬代表旧城议会前来交涉，两人围绕「是否公开数据」展开了长达三卷的拉锯。

全书分为三卷，每卷约 10 万字：

1. **第一卷 · 观测站**：发现信号，建立人物关系。
2. **第二卷 · 潮汐锁定**：议会介入，信号开始改变城市的潮汐。
3. **第三卷 · 复圆**：日食结束前的最后 72 小时。

## 写作原则

- 每章开头用一段仪器读数（例如 \`Hα 656.3nm · 23:47:12\`）代替环境描写。
- 对话保持克制，信息密度留给观测日志。
- 中英混排的术语保持一致：Corona、Umbra、Penumbra 首次出现时附中文。

### 待办

- [x] 完成第一卷大纲
- [x] 人物设定表初稿
- [ ] 第二卷第 3 章：潮汐数据的伏笔
- [ ] 统一全书的时间线（UTC+8）

## 参考

| 术语 | 中文 | 首次出现 |
| --- | --- | --- |
| Corona | 日冕 | 第 1 章 |
| Umbra | 本影 | 第 4 章 |
| Tidal locking | 潮汐锁定 | 第 12 章 |

---

写作时长统计见子页面，人物状态由 Agent 每周整理一次。`,
  });
  const vol1 = addPage("第一卷-观测站", novel, {
    tags: ["日食之影"],
    extra: { chapter_range: "1-12", status: "done" },
    created: NOW - 380 * DAY,
  });
  for (let c = 1; c <= 12; c += 1) {
    addPage(`第${c}章 ${pick(["日冕", "暗纹", "值守", "信号", "议会来人", "北天极", "复读", "潮汐"])}`, vol1, {
      created: NOW - (370 - c * 18) * DAY,
      updated: NOW - (300 - c * 20) * DAY,
      tags: ["日食之影"],
      extra: { word_count: 6000 + Math.floor(rand() * 4000), pov: pick(["林测", "周烬"]) },
    });
  }
  const vol2 = addPage("第二卷-潮汐锁定", novel, {
    tags: ["日食之影"],
    extra: { chapter_range: "13-24", status: "drafting" },
    created: NOW - 120 * DAY,
  });
  for (let c = 13; c <= 18; c += 1) {
    addPage(`第${c}章 ${pick(["涨潮", "锁定", "旧城", "听证", "回声", "裂隙"])}`, vol2, {
      created: NOW - (120 - (c - 12) * 16) * DAY,
      updated: NOW - (100 - (c - 12) * 15) * DAY,
      tags: ["日食之影"],
    });
  }
  addPage("人物与伏笔设定表", novel, {
    tags: ["设定"],
    created: NOW - 360 * DAY,
    updated: NOW - 6 * DAY,
    body: `核心角色与伏笔由外部 Agent 每周汇总。

\`\`\`view
id: character-status
title: 核心登场角色当前状态
layout: table
updated_by: agent
updated_at: 2026-11-24T09:00:00Z
columns:
  - key: name
    label: 角色
    type: text
  - key: faction
    label: 阵营
    type: badge
  - key: chapter_appear
    label: 最近出场
    type: text
  - key: word_mentions
    label: 提及频次
    type: number
rows:
  - { name: "林测", faction: { text: "观测站", color: "blue" }, chapter_appear: "第 12 章", word_mentions: 148 }
  - { name: "周烬", faction: { text: "旧城议会", color: "amber" }, chapter_appear: "第 11 章", word_mentions: 63 }
  - { name: "沈遥", faction: { text: "潮汐研究所", color: "green" }, chapter_appear: "第 9 章", word_mentions: 41 }
\`\`\`
`,
  });
  const tech = addPage("技术笔记", null, {
    tags: ["tech"],
    created: NOW - 500 * DAY,
    updated: NOW - 1 * DAY,
    extra: { owner: "abcdlsj" },
  });
  addPage("Rust 所有权与生命周期", tech, { tags: ["rust", "tech"], created: NOW - 300 * DAY });
  addPage("SQLite FTS5 中文分词", tech, { tags: ["tech"], created: NOW - 200 * DAY });
  addPage("Tauri v2 IPC 与资源协议", tech, { tags: ["tech"], created: NOW - 90 * DAY });
  addPage("读书与影单 2026", null, { tags: ["reading"], created: NOW - 330 * DAY });
  addPage("Weekly Review 周记", null, { tags: ["weekly"], created: NOW - 260 * DAY });

  const allDocs = () => [...stream, ...pages];

  const buildTree = (parent) =>
    pages
      .filter((p) => p.parent_id === parent)
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((p) => {
        const children = buildTree(p.id);
        return {
          id: p.id,
          rel_path: p.rel_path,
          title: p.title,
          excerpt: p.excerpt,
          sort_order: p.sort_order,
          char_count: p.char_count,
          total_char_count:
            p.char_count + children.reduce((s, c) => s + c.total_char_count, 0),
          children,
        };
      });

  const strip = (rec) => {
    const { __body, ...rest } = rec;
    return rest;
  };

  const findDoc = (idOrPath) =>
    allDocs().find((d) => d.id === idOrPath || d.rel_path === idOrPath);

  const descendants = (rootId) => {
    const out = [];
    const walk = (pid) => {
      for (const p of pages) {
        if (p.parent_id === pid) {
          out.push(p);
          walk(p.id);
        }
      }
    };
    walk(rootId);
    return out;
  };

  // Mirrors `quiet_core::activity::bucket_activity` (created + last-edit per local day).
  const heatmap = (scope, tzOffsetMinutes, days) => {
    const docs = scope.kind === "stream" ? stream : descendants(scope.root_id);
    const offset = tzOffsetMinutes * 60_000;
    const endDay = Math.floor((NOW + offset) / DAY);
    const startDay = endDay - days + 1;
    const map = new Map();
    const bump = (day, key) => {
      if (day < startDay || day > endDay) return;
      const entry = map.get(day) ?? { created: 0, edited: 0 };
      entry[key] += 1;
      map.set(day, entry);
    };
    let totalCreated = 0;
    let totalEdited = 0;
    for (const d of docs) {
      const c = Math.floor((d.created_ms + offset) / DAY);
      const u = Math.floor((d.updated_ms + offset) / DAY);
      if (c >= startDay && c <= endDay) totalCreated += 1;
      bump(c, "created");
      if (u !== c) {
        if (u >= startDay && u <= endDay) totalEdited += 1;
        bump(u, "edited");
      }
    }
    const toDate = (day) => new Date(day * DAY).toISOString().slice(0, 10);
    const out = [...map.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([day, v]) => ({ date: toDate(day), created: v.created, edited: v.edited }));
    return {
      start_date: toDate(startDay),
      end_date: toDate(endDay),
      days: out,
      max_count: out.reduce((m, d) => Math.max(m, d.created + d.edited), 0),
      total_created: totalCreated,
      total_edited: totalEdited,
      document_count: docs.length,
    };
  };

  // ------------------------------------------------- open-by-path (Cmd+K)
  // A tiny fake filesystem for `complete_path` / external files. Paths under
  // the workspace root resolve to indexed pages, like the Rust side does.
  const HOME = "/Users/demo";
  const WS_ROOT = `${HOME}/Documents/Quiet`;
  const fsFiles = {
    [`${HOME}/notes/reading-list.md`]:
      "---\ntitle: Reading List\n---\n\n# 2026 书单\n\n- 《看不见的城市》\n- *The Dispossessed*\n",
    [`${HOME}/notes/research.md`]: "# Research\n\nNotes kept outside the workspace.\n",
    [`${HOME}/notes/todo.markdown`]: "- [ ] write\n",
    [`${HOME}/notes/drafts/opening.md`]: "Opening scene draft.\n",
    [`${HOME}/notes/.secret/hidden.md`]: "hidden\n",
    [`${HOME}/notes/photo.png`]: "",
  };
  for (const p of pages) fsFiles[`${WS_ROOT}/${p.rel_path}`] = pageBodies[p.id];
  const isMd = (p) => /\.(md|markdown)$/i.test(p);
  const isDir = (dir) => {
    const prefix = dir.replace(/\/+$/, "") + "/";
    return Object.keys(fsFiles).some((f) => f.startsWith(prefix));
  };
  const expand = (q) => {
    const t = q.trim();
    if (t === "~") return HOME;
    if (t.startsWith("~/")) return `${HOME}/${t.slice(2)}`;
    if (t.startsWith("/")) return t;
    return `${WS_ROOT}/${t.replace(/^\.\//, "")}`;
  };
  const listDir = (dir) => {
    const prefix = dir.replace(/\/+$/, "") + "/";
    const out = new Map();
    for (const f of Object.keys(fsFiles)) {
      if (!f.startsWith(prefix)) continue;
      const rest = f.slice(prefix.length);
      const slash = rest.indexOf("/");
      if (slash >= 0) out.set(rest.slice(0, slash), true);
      else if (!out.has(rest)) out.set(rest, false);
    }
    return out;
  };
  const externalDoc = (path) => {
    const raw = fsFiles[path];
    const fm = raw.match(/^---\n([\s\S]*?)\n---\n+/);
    const title = fm?.[1].match(/^title:\s*(.+)$/m)?.[1];
    const name = path.slice(path.lastIndexOf("/") + 1);
    const body = fm ? raw.slice(fm[0].length) : raw;
    return {
      path,
      file_name: name,
      title: title ?? name.replace(/\.(md|markdown)$/i, ""),
      body_markdown: body,
      content_hash: `h${raw.length}`,
      modified_ms: NOW,
      char_count: body.replace(/\s/g, "").length,
    };
  };
  const validate = (q) => {
    const path = expand(q);
    if (!(path in fsFiles)) {
      throw isDir(path) ? `not a regular file: ${path}` : `file not found: ${path}`;
    }
    if (!isMd(path)) throw `not a Markdown file (expected .md or .markdown): ${path}`;
    return path;
  };

  const handlers = {
    complete_path: ({ query, limit = 40 }) => {
      const typed = query.trimStart();
      const resolved = expand(typed);
      const idx = typed === "~" ? -1 : typed.lastIndexOf("/");
      const dirDisplay = typed === "~" ? "~/" : idx >= 0 ? typed.slice(0, idx + 1) : "";
      const prefix = typed === "~" ? "" : typed.slice(idx + 1);
      const dir = dirDisplay ? expand(dirDisplay) : WS_ROOT;
      const entries = [...listDir(dir)]
        .filter(([name, dirFlag]) => (dirFlag || isMd(name)) && name.toLowerCase().startsWith(prefix.toLowerCase()))
        .filter(([name]) => !name.startsWith(".") || prefix.startsWith("."))
        .sort((a, b) => Number(b[1]) - Number(a[1]) || a[0].localeCompare(b[0]))
        .slice(0, limit)
        .map(([name, dirFlag]) => ({
          display: `${dirDisplay}${name}${dirFlag ? "/" : ""}`,
          path: `${dir.replace(/\/+$/, "")}/${name}`,
          is_dir: dirFlag,
        }));
      return { resolved, is_markdown_file: resolved in fsFiles && isMd(resolved), entries };
    },
    resolve_open_path: ({ path }) => {
      const abs = validate(path);
      const page = pages.find((p) => `${WS_ROOT}/${p.rel_path}` === abs);
      return page ? { kind: "workspace", path: abs, record: strip(page) } : { kind: "external", path: abs };
    },
    read_external_file: ({ path }) => externalDoc(validate(path)),
    save_external_file: ({ path, bodyMarkdown }) => {
      const abs = validate(path);
      const fm = fsFiles[abs].match(/^---\n[\s\S]*?\n---\n+/);
      fsFiles[abs] = (fm ? fm[0] : "") + bodyMarkdown;
      return externalDoc(abs);
    },
    close_external_file: () => null,
    take_pending_open_paths: () => window.__QUIET_MOCK_PENDING_OPEN__?.splice(0) ?? [],
    get_workspace_info: () => ({
      stats: {
        workspace_path: "/Users/demo/Documents/Quiet",
        stream_count: stream.length,
        page_count: pages.length,
        total_chars: allDocs().reduce((s, d) => s + d.char_count, 0),
        index_bytes: 18_400_000,
      },
      startup_ms: 4.2,
      bench_mode: false,
      verify_mode: false,
    }),
    list_stream: ({ options = {} }) => {
      const offset = options.offset ?? 0;
      const limit = options.limit ?? 60;
      const items = stream.slice(offset, offset + limit).map(strip);
      return { items, total: stream.length, has_more: offset + limit < stream.length };
    },
    get_stream_months: () => {
      const buckets = [];
      stream.forEach((s, idx) => {
        const month = new Date(s.created_ms).toISOString().slice(0, 7);
        const last = buckets[buckets.length - 1];
        if (last && last.month === month) last.count += 1;
        else buckets.push({ month, count: 1, first_offset: idx });
      });
      return buckets;
    },
    get_stream_review: ({ limit = 12 }) => stream.slice(40, 40 + limit).map(strip),
    get_page_tree: () => buildTree(null),
    read_document: ({ idOrPath }) => {
      const rec = findDoc(idOrPath);
      if (!rec) throw new Error(`not found: ${idOrPath}`);
      const body = rec.kind === "stream" ? rec.__body : pageBodies[rec.id];
      return {
        record: strip(rec),
        body_markdown: body,
        raw_markdown: body,
        children: rec.kind === "page" ? buildTree(rec.id) : [],
        backlinks:
          rec.id === novel
            ? [
                {
                  source_id: stream[3].id,
                  source_title: "观测日志",
                  source_rel_path: stream[3].rel_path,
                  context_line: "重读 [[日食之影]] 的第一卷，节奏比记忆中更慢。",
                },
              ]
            : [],
      };
    },
    save_document: ({ idOrPath, bodyMarkdown, title }) => {
      const rec = findDoc(idOrPath);
      if (rec.kind === "stream") rec.__body = bodyMarkdown;
      else pageBodies[rec.id] = bodyMarkdown;
      if (title) rec.title = title;
      rec.updated_ms = Date.now();
      return strip(rec);
    },
    query_view: () => [],
    search_documents: ({ query }) => {
      const q = String(query);
      const hits = allDocs()
        .filter((d) => d.title.includes(q) || (d.__body ?? pageBodies[d.id] ?? "").includes(q))
        .slice(0, 30)
        .map((d) => {
          const text = d.__body ?? pageBodies[d.id] ?? d.excerpt;
          const at = Math.max(0, text.indexOf(q));
          const snippet = `${text.slice(Math.max(0, at - 20), at)}<mark>${q}</mark>${text.slice(at + q.length, at + q.length + 40)}`;
          return {
            id: d.id,
            rel_path: d.rel_path,
            kind: d.kind,
            title: d.title,
            snippet,
            tags: d.tags,
            created_ms: d.created_ms,
            updated_ms: d.updated_ms,
            score: -1,
          };
        });
      return { results: hits, elapsed_ms: 0.84 };
    },
    get_activity_heatmap: ({ scope, tzOffsetMinutes = 480, days = 371 }) =>
      heatmap(scope, tzOffsetMinutes, days),
    add_stream_entry: ({ content, tags = [] }) => {
      const rec = {
        ...stream[0],
        id: `01JNEW${Date.now()}`,
        excerpt: content,
        __body: content,
        tags,
        created_ms: Date.now(),
        updated_ms: Date.now(),
      };
      stream.unshift(rec);
      return strip(rec);
    },
    move_page: () => buildTree(null),
    create_page: ({ title }) => strip(pages[0] && { ...pages[0], title }),
    reindex_workspace: () => allDocs().length,
    report_bench_metrics: () => null,
    "plugin:event|listen": () => 1,
    "plugin:event|unlisten": () => null,
  };

  let callbackId = 0;
  window.__TAURI_INTERNALS__ = {
    invoke: async (cmd, args = {}) => {
      const handler = handlers[cmd];
      if (!handler) throw new Error(`mock: unhandled command ${cmd}`);
      return structuredClone(handler(args));
    },
    transformCallback: () => {
      callbackId += 1;
      return callbackId;
    },
    unregisterCallback: () => {},
    convertFileSrc: (p) => p,
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
  window.__QUIET_MOCK__ = { NOW, stream, pages, novel, vol1, tech, fsFiles };
})();
