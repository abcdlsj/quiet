import { Editor } from "@tiptap/core"
import StarterKit from "@tiptap/starter-kit"
import { TableKit } from "@tiptap/extension-table"
import { TaskList } from "@tiptap/extension-task-list"
import { TaskItem } from "@tiptap/extension-task-item"
import Image from "@tiptap/extension-image"
import Link from "@tiptap/extension-link"
import Underline from "@tiptap/extension-underline"
import Placeholder from "@tiptap/extension-placeholder"
import { Markdown } from "@tiptap/markdown"
import { TextSelection } from "@tiptap/pm/state"

const bridgeName = "quietEditor"
let serverBaseURL = ""
let authToken = ""

// Tiptap uses JavaScript-friendly camelCase extension names internally. The
// RFC wire format (and the existing Go/Swift codec) uses snake_case node names
// and ProseMirror's conventional `strong`/`em` mark names. Convert only at
// the bridge so the editor keeps its native command/schema behavior while the
// API remains backwards compatible.
const canonicalNodeNames = {
  bulletList: "bullet_list",
  orderedList: "ordered_list",
  listItem: "list_item",
  codeBlock: "code_block",
  hardBreak: "hard_break",
  horizontalRule: "horizontal_rule",
  tableRow: "table_row",
  tableHeader: "table_header",
  tableCell: "table_cell",
  taskList: "task_list",
  taskItem: "task_item",
}

const canonicalMarkNames = {
  bold: "strong",
  italic: "em",
}

const tiptapNodeNames = Object.fromEntries(Object.entries(canonicalNodeNames).map(([key, value]) => [value, key]))
const tiptapMarkNames = Object.fromEntries(Object.entries(canonicalMarkNames).map(([key, value]) => [value, key]))

function toCanonicalJSON(value) {
  if (Array.isArray(value)) return value.map(toCanonicalJSON)
  if (!value || typeof value !== "object") return value
  const result = { ...value }
  if (typeof result.type === "string") result.type = canonicalNodeNames[result.type] || result.type
  if (Array.isArray(result.marks)) {
    result.marks = result.marks.map((mark) => ({
      ...mark,
      type: canonicalMarkNames[mark.type] || mark.type,
    }))
  }
  if (Array.isArray(result.content)) result.content = result.content.map(toCanonicalJSON)
  return result
}

function fromCanonicalJSON(value) {
  if (Array.isArray(value)) return value.map(fromCanonicalJSON)
  if (!value || typeof value !== "object") return value
  const result = { ...value }
  if (typeof result.type === "string") result.type = tiptapNodeNames[result.type] || result.type
  if (Array.isArray(result.marks)) {
    result.marks = result.marks.map((mark) => ({
      ...mark,
      type: tiptapMarkNames[mark.type] || mark.type,
    }))
  }
  if (Array.isArray(result.content)) result.content = result.content.map(fromCanonicalJSON)
  return result
}

function post(type, payload = {}) {
  const message = { type, ...payload }
  try {
    if (window.webkit?.messageHandlers?.[bridgeName]) {
      window.webkit.messageHandlers[bridgeName].postMessage(message)
    }
  } catch (error) {
    // A browser preview does not have the WebKit bridge. Keep editing usable
    // there and only report bridge failures when a native host is present.
    console.warn("quiet editor bridge unavailable", error)
  }
}

function reportError(error) {
  const message = error instanceof Error ? error.message : String(error)
  post("error", { message })
  console.error("quiet editor error", error)
}

function publishChange() {
  if (!editor) return
  try {
    let markdown = ""
    try {
      markdown = typeof editor.getMarkdown === "function" ? editor.getMarkdown() : ""
    } catch (error) {
      // A malformed legacy extension should not hide an otherwise valid JSON
      // edit (notably an uploaded image) from the native save pipeline.
      reportError(error)
    }
    post("change", {
      body: toCanonicalJSON(editor.getJSON()),
      plainText: editor.getText({ blockSeparator: "\n" }),
      markdown,
    })
  } catch (error) {
    reportError(error)
  }
}

function publishSelection() {
  if (!editor) return
  const formats = {
    bold: "bold", italic: "italic", underline: "underline", heading: "heading",
    bullet: "bulletList", task: "taskList", quote: "blockquote", table: "table", link: "link",
  }
  post("selection", {
    activeCommands: Object.entries(formats)
      .filter(([, name]) => editor.isActive(name))
      .map(([command]) => command),
  })
}

function absoluteAssetURL(source) {
  if (!source || !serverBaseURL || /^(?:https?:|data:|blob:)/i.test(source)) return source
  try {
    return new URL(source, serverBaseURL).toString()
  } catch {
    return source
  }
}

async function hydrateImages() {
  const images = document.querySelectorAll(".ProseMirror img")
  for (const image of images) {
    if (image.dataset.quietHydrated === "true") continue
    const original = image.dataset.quietSource || image.getAttribute("src")
    const source = absoluteAssetURL(original)
    if (!source) continue
    image.dataset.quietHydrated = "true"
    if (!authToken) {
      if (source !== original) image.src = source
      continue
    }
    try {
      const response = await fetch(source, { headers: { Authorization: `Bearer ${authToken}` } })
      if (!response.ok) throw new Error(`图片加载失败（${response.status}）`)
      const blob = await response.blob()
      image.src = URL.createObjectURL(blob)
    } catch (error) {
      // Keep the original URL as a useful fallback if a protected asset is
      // temporarily unavailable; saving still preserves the canonical src.
      image.src = source
      console.warn("quiet image hydration failed", error)
    }
  }
}

function cycleHeading() {
  if (editor.isActive("heading", { level: 2 })) {
    return editor.chain().focus().toggleHeading({ level: 3 }).run()
  }
  if (editor.isActive("heading", { level: 3 })) {
    return editor.chain().focus().setParagraph().run()
  }
  return editor.chain().focus().toggleHeading({ level: 2 }).run()
}

function runCommand(command) {
  try {
    switch (command) {
      case "bold": return editor.chain().focus().toggleBold().run()
      case "italic": return editor.chain().focus().toggleItalic().run()
      case "underline": return editor.chain().focus().toggleUnderline().run()
      case "heading": return cycleHeading()
      case "bullet": return editor.chain().focus().toggleBulletList().run()
      case "task": return editor.chain().focus().toggleTaskList().run()
      case "quote": return editor.chain().focus().toggleBlockquote().run()
      case "table": return insertTable({ rows: 2, cols: 3, withHeaderRow: true })
      case "link": {
        if (editor.isActive("link")) return editor.chain().focus().unsetLink().run()
        const url = window.prompt("链接地址", "https://")
        if (url && url.trim()) return editor.chain().focus().setLink({ href: url.trim() }).run()
        return false
      }
      case "undo": return editor.chain().focus().undo().run()
      case "redo": return editor.chain().focus().redo().run()
      default: return false
    }
  } catch (error) {
    reportError(error)
    return false
  }
}

function insertTable(payload = {}) {
  try {
    const rows = Math.max(1, Math.min(30, Number.parseInt(payload.rows, 10) || 2))
    const cols = Math.max(1, Math.min(16, Number.parseInt(payload.cols, 10) || 3))
    const withHeaderRow = payload.withHeaderRow !== false
    return editor.chain().focus().insertTable({ rows, cols, withHeaderRow }).run()
  } catch (error) {
    reportError(error)
    return false
  }
}

let tableControls
let activeTableWrapper

function selectionTableContext() {
  if (!editor) return false
  const { $from } = editor.state.selection
  for (let depth = $from.depth; depth >= 0; depth -= 1) {
    if ($from.node(depth)?.type?.name === "table") return true
  }
  return false
}

function tableWrapperForSelection() {
  const selection = window.getSelection?.()
  let node = selection?.anchorNode
  if (!node && editor?.view) {
    try {
      node = editor.view.domAtPos(editor.state.selection.from).node
    } catch {
      node = null
    }
  }
  if (node && node.nodeType !== 1) node = node.parentElement
  return node?.closest?.(".tableWrapper") || null
}

function hideTableControls() {
  if (!tableControls) return
  activeTableWrapper = undefined
  tableControls.hidden = true
}

function positionTableControls() {
  if (!tableControls || tableControls.hidden || !activeTableWrapper?.isConnected) return
  const tableRect = activeTableWrapper.getBoundingClientRect()
  const controlsRect = tableControls.getBoundingClientRect()
  const gap = 8
  const maxLeft = Math.max(8, window.innerWidth - controlsRect.width - 8)
  const left = Math.min(Math.max(8, tableRect.left), maxLeft)
  let top = tableRect.top - controlsRect.height - gap
  if (top < 8) top = Math.min(window.innerHeight - controlsRect.height - 8, tableRect.bottom + gap)
  tableControls.style.transform = `translate(${Math.round(left)}px, ${Math.round(Math.max(8, top))}px)`
}

function updateTableControls() {
  if (!tableControls) return
  if (!selectionTableContext()) {
    hideTableControls()
    return
  }
  const wrapper = tableWrapperForSelection()
  if (!wrapper) {
    hideTableControls()
    return
  }
  activeTableWrapper = wrapper
  tableControls.hidden = false
  // Measure after the hidden attribute is removed, then place the controls
  // above the active table (or below it when there is no room above).
  requestAnimationFrame(positionTableControls)
}

function runTableControl(event) {
  const button = event.target.closest?.("[data-table-command]")
  if (!button || !editor || !selectionTableContext()) return
  event.preventDefault()
  const command = button.dataset.tableCommand
  const chain = editor.chain().focus()
  if (typeof chain[command] !== "function") return
  chain[command]().run()
  updateTableControls()
}

function installTableControls() {
  tableControls = document.querySelector("#table-controls")
  if (!tableControls) return
  tableControls.addEventListener("pointerdown", (event) => {
    // Keep the cell selection/caret alive while pressing a control.
    if (event.target.closest?.("button")) event.preventDefault()
  })
  tableControls.addEventListener("click", runTableControl)
  editor.on("selectionUpdate", updateTableControls)
  editor.on("update", updateTableControls)
  editor.on("focus", updateTableControls)
  editor.on("blur", () => {
    window.setTimeout(() => {
      if (!tableControls.matches(":hover")) updateTableControls()
    }, 120)
  })
  document.querySelector("#editor")?.addEventListener("scroll", positionTableControls, { passive: true })
  window.addEventListener("resize", positionTableControls, { passive: true })
}

function loadContent(payload = {}) {
  try {
    serverBaseURL = typeof payload.baseURL === "string" ? payload.baseURL : ""
    authToken = typeof payload.token === "string" ? payload.token : ""
    document.body.dataset.quietFont = payload.fontChoice === "serif" ? "serif" : "system"
    const options = { emitUpdate: false }
    if (payload.body && typeof payload.body === "object" && payload.body.type === "doc") {
      editor.commands.setContent(fromCanonicalJSON(payload.body), options)
    } else if (typeof payload.markdown === "string" && payload.markdown.trim()) {
      editor.commands.setContent(payload.markdown, { ...options, contentType: "markdown" })
    } else if (typeof payload.text === "string" && payload.text.length) {
      editor.commands.setContent(payload.text, options)
    } else {
      editor.commands.clearContent(options)
    }
    publishChange()
    publishSelection()
    void hydrateImages()
    editor.commands.focus("start")
  } catch (error) {
    reportError(error)
  }
}

function insertImage(payload = {}) {
  try {
    if (!payload.src) return false
    const attrs = {
      src: String(payload.src),
      alt: payload.alt ? String(payload.alt) : null,
      title: payload.title ? String(payload.title) : null,
      id: payload.id ? String(payload.id) : null,
    }
    const inserted = editor.chain().focus().setImage(attrs).run()
    if (inserted && payload.previewBase64) {
      const preview = `data:${payload.previewMimeType || "image/jpeg"};base64,${payload.previewBase64}`
      // Keep the remote src in ProseMirror JSON, but show the selected bytes
      // immediately while the server URL/authenticated fetch settles.
      const images = document.querySelectorAll(".ProseMirror img")
      const image = images[images.length - 1]
      if (image) {
        image.dataset.quietSource = attrs.src
        image.src = preview
      }
    }
    void hydrateImages()
    return inserted
  } catch (error) {
    reportError(error)
    return false
  }
}

let editor

// The server uses the attachment ID to associate an uploaded binary with its
// content. Tiptap's stock Image extension intentionally knows only about
// src/alt/title, so retain the extra canonical attribute without changing its
// rendering or Markdown projection.
const QuietImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      id: { default: null },
    }
  },
})

try {
  editor = new Editor({
    element: document.querySelector("#editor"),
    extensions: [
      StarterKit.configure({ link: false, underline: false }),
      TableKit.configure({
        table: { resizable: true },
        tableHeader: {},
        tableCell: {},
        tableRow: {},
      }),
      TaskList,
      TaskItem.configure({ nested: true }),
      QuietImage.configure({ allowBase64: false, inline: false }),
      Link.configure({ openOnClick: false, autolink: true, linkOnPaste: true }),
      Underline,
      Placeholder.configure({
        placeholder: "写下此刻想留下的东西…",
        showOnlyCurrent: true,
      }),
      Markdown,
    ],
    content: { type: "doc", content: [{ type: "paragraph" }] },
    editorProps: {
      attributes: {
        spellcheck: "true",
        autocapitalize: "sentences",
        autocomplete: "off",
        autocorrect: "on",
      },
      handleKeyDown: (view, event) => {
        const key = event.key.toLowerCase()
        const modifier = event.metaKey || event.ctrlKey
        if (!modifier || event.altKey) return false

        // ProseMirror already handles Mod-A in most hosts. Keeping the
        // explicit branch makes the behavior consistent in a WKWebView.
        if (event.metaKey && key === "a") {
          editor.commands.selectAll()
          return true
        }

        // Emacs/Unix line navigation is useful on both macOS keyboards and
        // iPad hardware keyboards. Ctrl-A is line start; Cmd/Ctrl-E is line
        // end. A selection collapses at its head, matching native editors.
        if (key === "a" && event.ctrlKey && !event.metaKey) {
          const { $head } = view.state.selection
          const start = $head.start()
          view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, start)))
          return true
        }
        if (key === "e") {
          const { $head } = view.state.selection
          const end = $head.end()
          view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, end)))
          return true
        }
        return false
      },
    },
    // Defer the handshake until `window.QuietEditor` is assigned below. The
    // native side may answer the ready message immediately.
    onCreate: () => queueMicrotask(() => post("ready")),
    onUpdate: () => {
      publishChange()
      updateTableControls()
    },
    onTransaction: () => publishSelection(),
    onFocus: () => post("focus", { focused: true }),
    onBlur: () => post("focus", { focused: false }),
  })

  installTableControls()

  window.QuietEditor = {
    load: loadContent,
    command: runCommand,
    insertTable,
    insertImage,
    focus: () => editor.commands.focus(),
    blur: () => editor.commands.blur(),
    getValue: () => ({
      body: toCanonicalJSON(editor.getJSON()),
      plainText: editor.getText({ blockSeparator: "\n" }),
      markdown: typeof editor.getMarkdown === "function" ? editor.getMarkdown() : "",
    }),
  }
} catch (error) {
  reportError(error)
}
