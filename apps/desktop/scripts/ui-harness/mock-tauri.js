/*
 * Browser-side mock of `window.__TAURI_INTERNALS__` for headless UI checks.
 *
 * Injected by `shoot.mjs` through CDP `Page.addScriptToEvaluateOnNewDocument`
 * before the Vite dev bundle loads, so `@tauri-apps/api` `invoke()` calls resolve
 * against deterministic fixture data instead of the Rust backend. Page bodies
 * come from `fixture-texts.json` (public-domain books, see that file), which
 * `cdp.mjs` injects as `window.__QUIET_MOCK_TEXTS__`. Never bundled into the app.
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

  // Public-domain book texts (Lu Xun, Nahan 1923; Jane Austen, Pride and
  // Prejudice 1813), injected by `cdp.mjs` from `fixture-texts.json`.
  const TEXTS = window.__QUIET_MOCK_TEXTS__ ?? {
    nahan: { preface: "", stories: [] },
    pride: { title_page: "", chapters: [] },
  };

  // Journal-style stream notes about reading and writing. Quoted lines are
  // verbatim from the two books.
  const SENTENCES = [
    "重读《故乡》的结尾：「其实地上本没有路；走的人多了，也便成了路。」每次读到这里都要停一会。",
    "孔乙己那句「多乎哉？不多也。」要念出声才知道有多好笑，也有多心酸。",
    "Austen opens with \"It is a truth universally acknowledged\" and the whole novel is already inside that irony.",
    "Mr. Bennet 的冷幽默几乎全靠对话完成，第一章没有一句多余的叙述。",
    "抄了《呐喊·自序》的第一句：「我在年青时候也曾经做过许多梦」，当作这周的书签。",
    "Elizabeth in chapter V: \"I could easily forgive his pride, if he had not mortified mine.\"",
    "《药》分成四节，像四个镜头：后半夜的街、茶馆、闲谈、清明的坟地。",
    "Writing: drafted 600 words this morning, then deleted half of them. That felt right.",
    "晚饭后散步，桂花开了。想起去年这个时候也在读《社戏》，罗汉豆和八叔的航船。",
    "Weekly review: finished Pride and Prejudice chapters 1-10, reread 孔乙己 twice, wrote three short essays.",
    "《狂人日记》开头那段文言小序和后面的白话正文放在一起，像两种字体。",
    "A quiet tool should disappear while you write and reappear when you need to look back.",
    "Darcy at the Meryton ball: \"She is tolerable; but not handsome enough to tempt me.\" Chapter III, and the title already makes sense.",
    "写作练习：模仿鲁迅的短句写家乡的冬天，三百字，不许用形容词堆砌。",
    "「鲁镇的酒店的格局，是和别处不同的」，《孔乙己》的第一句先写地方，人物还没出场。",
    "Mary Bennet: \"Pride relates more to our opinion of ourselves, vanity to what we would have others think of us.\"",
  ];
  const TAGS = ["reading", "writing", "鲁迅", "Austen", "摘抄", "weekly", "life", "idea"];

  const makeId = (prefix, n) => `${prefix}${String(n).padStart(8, "0")}`;

  // ---------------------------------------------------------------- stream
  const stream = [];
  for (let i = 0; i < STREAM_COUNT; i += 1) {
    const ageDays = Math.pow(rand(), 1.35) * 720;
    const created = Math.round(NOW - ageDays * DAY - rand() * 3_600_000);
    const sentenceCount = 1 + Math.floor(Math.pow(rand(), 2) * 7);
    const parts = [];
    for (let s = 0; s < sentenceCount; s += 1) {
      const sentence = pick(SENTENCES);
      if (!parts.includes(sentence)) parts.push(sentence);
    }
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
      rel_path: `thread/${new Date(created).toISOString().slice(0, 7)}/${makeId("01JSTREAM", i)}.md`,
      kind: "stream",
      parent_id: null,
      sort_order: 0,
      title: rand() > 0.8 ? pick(["读书笔记", "随手记", "Reading notes", "周记", "摘抄"]) : "",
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

  const countOf = (text, word) => text.split(word).length - 1;
  const nahanText = [TEXTS.nahan.preface, ...TEXTS.nahan.stories.map((st) => st.body)].join("\n");
  const prideText = TEXTS.pride.chapters.map((c) => c.body).join("\n");

  // 鲁迅《呐喊》: the preface as the parent body, one child page per story.
  const novel = addPage("呐喊", null, {
    tags: ["鲁迅", "reading"],
    extra: { author: "鲁迅", published: 1923, publisher: "新潮社", stories: TEXTS.nahan.stories.length },
    created: NOW - 380 * DAY,
    updated: NOW - 2 * DAY,
    body: `## 自序\n\n${TEXTS.nahan.preface}`,
  });
  TEXTS.nahan.stories.forEach((st, i) => {
    addPage(st.title, novel, {
      created: NOW - (370 - i * 25) * DAY,
      updated: NOW - (340 - i * 23) * DAY,
      tags: ["鲁迅"],
      extra: { written: st.written ?? "一九二二年", excerpt: st.full ? "全文" : "开头" },
      body: st.body,
    });
  });

  // Jane Austen, Pride and Prejudice (1813), Volume I chapters.
  const austen = addPage("Pride and Prejudice", null, {
    tags: ["Austen", "reading"],
    extra: { author: "Jane Austen", published: 1813, volume: "I", chapters: TEXTS.pride.chapters.length },
    created: NOW - 200 * DAY,
    updated: NOW - 1 * DAY,
    body: TEXTS.pride.title_page,
  });
  TEXTS.pride.chapters.forEach((ch, i) => {
    addPage(ch.title, austen, {
      created: NOW - (190 - i * 17) * DAY,
      updated: NOW - (180 - i * 17) * DAY,
      tags: ["Austen"],
      extra: { words: ch.body.split(/\s+/).filter(Boolean).length },
      body: ch.body,
    });
  });

  const notes = addPage("读书笔记", null, {
    tags: ["reading"],
    created: NOW - 360 * DAY,
    updated: NOW - 3 * DAY,
    body: `> 一边读，一边把喜欢的句子抄进随笔流，周末再整理到这里。

## 本年书单

| 书名 | 作者 | 出版 | 进度 |
| --- | --- | --- | --- |
| 呐喊 | 鲁迅 | 1923 | ${TEXTS.nahan.stories.length} 篇 |
| Pride and Prejudice | Jane Austen | 1813 | Chapters 1-${TEXTS.pride.chapters.length} |

## 待办

- [x] 读完《呐喊·自序》
- [x] 重读《孔乙己》《故乡》
- [ ] 《阿Q正传》第四章以后
- [ ] Pride and Prejudice: Volume II

## 摘抄

- 「其实地上本没有路；走的人多了，也便成了路。」——《故乡》
- "It is a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife." (Chapter I)
`,
  });
  // Mention counts come from the included texts, so the table stays truthful.
  const people = [
    ["孔乙己", "孔乙己", "呐喊", "blue", nahanText],
    ["阿Q", "阿Q正传", "呐喊", "blue", nahanText],
    ["闰土", "故乡", "呐喊", "blue", nahanText],
    ["华老栓", "药", "呐喊", "blue", nahanText],
    ["Elizabeth", "Chapter I-X", "Pride and Prejudice", "amber", prideText],
    ["Darcy", "Chapter III-X", "Pride and Prejudice", "amber", prideText],
    ["Bingley", "Chapter I-X", "Pride and Prejudice", "amber", prideText],
  ];
  addPage("人物索引", notes, {
    tags: ["reading"],
    created: NOW - 300 * DAY,
    updated: NOW - 6 * DAY,
    body: `两本书里的主要人物，提及次数按示例工作区收录的正文统计。

\`\`\`view
id: character-index
title: 人物索引
layout: table
updated_by: agent
updated_at: 2026-11-24T09:00:00Z
columns:
  - key: name
    label: 人物
    type: text
  - key: book
    label: 书
    type: badge
  - key: chapter
    label: 出处
    type: text
  - key: mentions
    label: 提及次数
    type: number
rows:
${people
  .map(
    ([name, chapter, book, color, text]) =>
      `  - { name: "${name}", book: { text: "${book}", color: "${color}" }, chapter: "${chapter}", mentions: ${countOf(text, name)} }`
  )
  .join("\n")}
\`\`\`
`,
  });
  addPage("写作周记", null, {
    tags: ["writing", "weekly"],
    created: NOW - 260 * DAY,
    body: `本周把《故乡》的笔记整理完，参考了 [Project Gutenberg](https://www.gutenberg.org/ebooks/1342) 的原文。

> [!NOTE]
> 摘抄统一放进随笔流，周末再整理到对应页面。

> [!TIP]
> 用 **Cmd+K** 搜索书名，比在侧栏里翻找快得多。

> [!IMPORTANT]
> 引用原文时写明章节，例如 *Chapter III*。

> [!WARNING]
> 草稿里的人物名还没统一，发布前要再核对一遍。

> [!CAUTION]
> 不要直接改动 Agent 维护的 view 块。

有问题写信到 [editor@example.com](mailto:editor@example.com)。
`,
  });

  const allDocs = () => [...stream, ...pages];

  const buildTree = (parent) =>
    pages
      .filter((p) => p.parent_id === parent)
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((p) => {
        const children = buildTree(p.id);
        let is_favorite = false;
        let favorite_order = null;
        try {
          const meta = JSON.parse(p.meta_json || "{}");
          is_favorite = meta.favorite === true;
          favorite_order = typeof meta.favorite_order === "number" ? meta.favorite_order : null;
        } catch {}
        return {
          id: p.id,
          rel_path: p.rel_path,
          title: p.title,
          excerpt: p.excerpt,
          sort_order: p.sort_order,
          char_count: p.char_count,
          total_char_count:
            p.char_count + children.reduce((s, c) => s + c.total_char_count, 0),
          is_favorite,
          favorite_order,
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

  // -------------------------------------- recent views, inbox & default app
  let recentViews = Array.isArray(window.__QUIET_MOCK_RECENT__)
    ? structuredClone(window.__QUIET_MOCK_RECENT__)
    : [];
  let followedFiles = Array.isArray(window.__QUIET_MOCK_FOLLOWED__)
    ? structuredClone(window.__QUIET_MOCK_FOLLOWED__)
    : [];
  let defaultMdStatus = {
    supported: true,
    is_default: false,
    current_handler: "com.apple.TextEdit",
    bundle_id: "app.quiet.desktop",
    primary_uti: "net.daringfireball.markdown",
    ...(window.__QUIET_MOCK_DEFAULT_MD__ ?? {}),
  };

  const ensureInboxPage = () => {
    const existing = pages.find((p) => p.rel_path === "pages/Inbox.md");
    if (existing) return existing.id;
    const id = addPage("Inbox", null, { created: NOW, updated: NOW, body: "" });
    const rec = pages.find((p) => p.id === id);
    if (rec) {
      rec.rel_path = "pages/Inbox.md";
      rec.sort_order = -1;
    }
    return id;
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
    list_recent_views: () => recentViews,
    record_recent_view: ({ entry }) => {
      recentViews = recentViews.filter((r) => r.key !== entry.key);
      recentViews.unshift({
        ...entry,
        viewed_ms: Date.now(),
        workspace_path: WS_ROOT,
      });
      recentViews = recentViews.slice(0, 30);
      return recentViews;
    },
    clear_recent_views: () => {
      recentViews = [];
      return null;
    },
    list_followed_files: () => followedFiles,
    follow_external_file: ({ path }) => {
      const abs = validate(path);
      const doc = externalDoc(abs);
      followedFiles = followedFiles.filter((f) => f.path !== abs);
      followedFiles.unshift({ path: abs, title: doc.title, added_ms: NOW });
      return followedFiles;
    },
    unfollow_external_file: ({ path }) => {
      followedFiles = followedFiles.filter((f) => f.path !== path);
      return followedFiles;
    },
    import_external_to_inbox: ({ path }) => {
      const abs = validate(path);
      const doc = externalDoc(abs);
      const inboxId = ensureInboxPage();
      const newId = addPage(doc.title, inboxId, {
        created: NOW,
        updated: NOW,
        body: doc.body_markdown,
        extra: { source_path: abs },
      });
      followedFiles = followedFiles.filter((f) => f.path !== abs);
      return strip(pages.find((p) => p.id === newId));
    },
    pick_markdown_file: () => window.__QUIET_MOCK_PICKED_FILE__ ?? null,
    get_default_markdown_status: () => defaultMdStatus,
    set_default_markdown_handler: () => {
      if (window.__QUIET_MOCK_DEFAULT_MD_ERROR__) {
        throw new Error(window.__QUIET_MOCK_DEFAULT_MD_ERROR__);
      }
      defaultMdStatus = {
        ...defaultMdStatus,
        is_default: true,
        current_handler: defaultMdStatus.bundle_id,
      };
      return defaultMdStatus;
    },
    open_default_app_settings: () => {
      (window.__QUIET_MOCK_OPENED_SETTINGS__ ??= []).push("system-settings");
      return null;
    },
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
                  source_title: "读书笔记",
                  source_rel_path: stream[3].rel_path,
                  context_line: "重读 [[呐喊]] 的自序，比记忆中更安静。",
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
      // The editor saves a normalized body on open; keep the fixed clock so
      // "Updated" stays reproducible.
      rec.updated_ms = NOW;
      return strip(rec);
    },
    set_document_properties: ({ idOrPath, fields }) => {
      const rec = findDoc(idOrPath);
      const meta = JSON.parse(rec.meta_json || "{}");
      for (const [k, v] of Object.entries(fields)) {
        if (v === null) delete meta[k];
        else meta[k] = v;
      }
      rec.meta_json = JSON.stringify(meta);
      return strip(rec);
    },
    query_view: () => [],
    search_documents: ({ query }) => {
      const q = String(query);
      // Rough stand-in for the bm25 title weighting: title hits, then pages, then notes.
      const rank = (d) => (d.title.includes(q) ? 0 : d.kind === "page" ? 1 : 2);
      const hits = allDocs()
        .filter((d) => d.title.includes(q) || (d.__body ?? pageBodies[d.id] ?? "").includes(q))
        .sort((a, b) => rank(a) - rank(b))
        .slice(0, 30)
        .map((d) => {
          const text = d.__body ?? pageBodies[d.id] ?? d.excerpt;
          const at = Math.max(0, text.indexOf(q));
          // Start the snippet after the nearest sentence break within 30 chars,
          // else at a word boundary, so it never opens mid-word.
          const from = Math.max(0, at - 30);
          const window0 = text.slice(from, at);
          const brk = Math.max(...[..."。！？；.:\n"].map((c) => window0.lastIndexOf(c)));
          const space = from > 0 ? window0.indexOf(" ") : -1;
          const lead = (brk >= 0 ? window0.slice(brk + 1) : window0.slice(space + 1)).trimStart();
          const snippet = `${lead}<mark>${q}</mark>${text.slice(at + q.length, at + q.length + 40)}`;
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
    set_page_favorite: ({ idOrPath, favorite, favoriteOrder }) => {
      const rec = findDoc(idOrPath);
      if (!rec) throw new Error(`not found: ${idOrPath}`);
      const meta = JSON.parse(rec.meta_json || "{}");
      if (favorite) {
        meta.favorite = true;
        if (typeof favoriteOrder === "number") meta.favorite_order = favoriteOrder;
      } else {
        delete meta.favorite;
        delete meta.favorite_order;
      }
      rec.meta_json = JSON.stringify(meta);
      return strip(rec);
    },
    reorder_favorites: ({ orderedIds }) => {
      orderedIds.forEach((id, idx) => {
        const rec = findDoc(id);
        if (!rec) return;
        const meta = JSON.parse(rec.meta_json || "{}");
        meta.favorite = true;
        meta.favorite_order = idx;
        rec.meta_json = JSON.stringify(meta);
      });
      return buildTree(null);
    },
    list_tags: () => ["design", "reading", "rust", "ideas", "weekly"],
    create_page: ({ title }) => strip(pages[0] && { ...pages[0], title }),
    reindex_workspace: () => allDocs().length,
    report_bench_metrics: () => null,
    // Records Cmd/Ctrl+click and "Open Link" requests for the harness to assert on.
    "plugin:opener|open_url": ({ url }) => {
      (window.__QUIET_MOCK_OPENED__ ??= []).push(url);
      return null;
    },
    "plugin:clipboard-manager|read_text": () => window.__QUIET_MOCK_CLIPBOARD__ ?? "",
    "plugin:clipboard-manager|write_text": ({ text }) => {
      window.__QUIET_MOCK_CLIPBOARD__ = text;
      return null;
    },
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
  window.__QUIET_MOCK__ = { NOW, stream, pages, novel, austen, notes, fsFiles };
})();
