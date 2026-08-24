# quiet demo

一个面向个人输出的 UI demo：打开即阅读过去的内容，点击右下角 `+` 开始写入。

直接用浏览器打开 `index.html` 即可预览，无需安装依赖。

已包含：

- 连续自由滚动的混合内容流
- 短句、长文、图片内容的不同排版密度
- 独立写入弹窗，支持自动回到顶部展示新内容
- 富文本输入：粗体、斜体、下划线、标题、列表、引用和图片
- 搜索
- Tag 筛选抽屉
- 目录抽屉
- iPhone / macOS 响应式布局

## Headless server

RFC-0001 的第一版 Go 服务端位于 `server/`，使用 SQLite（含 FTS5）自动建库和迁移；静态 demo 文件仍然只是视觉参考，不依赖服务端。

```sh
go run ./cmd/quiet-server -addr 127.0.0.1:8080 -data ./data
go run ./cmd/quiet --server http://127.0.0.1:8080 add "写下一条输出"
go run ./cmd/quiet --server http://127.0.0.1:8080 search 输出
go run ./cmd/quiet --server http://127.0.0.1:8080 export > notes.jsonl
```

服务端提供 RFC 中的 `/v1/contents`、`/v1/stream`、`/v1/search`、`/v1/tags`、`/v1/containers`、`/v1/sync`、`/v1/attachments` 和 `/healthz`。内容写入必须带 `mutation_id`；重复 mutation 会返回已保存结果，PATCH/删除会产生新的 revision，删除为软删除。
