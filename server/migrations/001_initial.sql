CREATE TABLE IF NOT EXISTS contents (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL DEFAULT 'content',
    body_json TEXT NOT NULL,
    plain_text TEXT NOT NULL DEFAULT '',
    markdown TEXT NOT NULL DEFAULT '',
    revision INTEGER NOT NULL DEFAULT 1,
    mutation_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS contents_mutation_id_idx ON contents(mutation_id);
CREATE INDEX IF NOT EXISTS contents_updated_idx ON contents(updated_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS contents_deleted_idx ON contents(deleted_at);

CREATE TABLE IF NOT EXISTS revisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    content_id TEXT NOT NULL REFERENCES contents(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    mutation_id TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL,
    body_json TEXT NOT NULL,
    plain_text TEXT NOT NULL DEFAULT '',
    markdown TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    UNIQUE(content_id, revision)
);
CREATE INDEX IF NOT EXISTS revisions_content_idx ON revisions(content_id, revision DESC);

CREATE TABLE IF NOT EXISTS tags (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL COLLATE NOCASE UNIQUE,
    parent_id TEXT REFERENCES tags(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS content_tags (
    content_id TEXT NOT NULL REFERENCES contents(id) ON DELETE CASCADE,
    tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    PRIMARY KEY(content_id, tag_id)
);
CREATE INDEX IF NOT EXISTS content_tags_tag_idx ON content_tags(tag_id, content_id);

CREATE TABLE IF NOT EXISTS containers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    parent_id TEXT REFERENCES containers(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(parent_id, name)
);
CREATE TABLE IF NOT EXISTS content_containers (
    content_id TEXT NOT NULL REFERENCES contents(id) ON DELETE CASCADE,
    container_id TEXT NOT NULL REFERENCES containers(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    PRIMARY KEY(content_id, container_id)
);
CREATE INDEX IF NOT EXISTS content_containers_container_idx ON content_containers(container_id, content_id);

CREATE TABLE IF NOT EXISTS attachments (
    id TEXT PRIMARY KEY,
    content_id TEXT REFERENCES contents(id) ON DELETE SET NULL,
    filename TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    path TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS attachments_content_idx ON attachments(content_id);

CREATE TABLE IF NOT EXISTS mutations (
    mutation_id TEXT PRIMARY KEY,
    entity TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    operation TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS changes (
    cursor INTEGER PRIMARY KEY AUTOINCREMENT,
    entity TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    operation TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 0,
    mutation_id TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS changes_cursor_idx ON changes(cursor);

CREATE VIRTUAL TABLE IF NOT EXISTS contents_fts USING fts5(
    content_id UNINDEXED,
    plain_text,
    content='contents',
    content_rowid='rowid',
    tokenize='unicode61'
);

CREATE TRIGGER IF NOT EXISTS contents_ai AFTER INSERT ON contents BEGIN
    INSERT INTO contents_fts(rowid, content_id, plain_text) VALUES (new.rowid, new.id, new.plain_text);
END;
CREATE TRIGGER IF NOT EXISTS contents_ad AFTER DELETE ON contents BEGIN
    INSERT INTO contents_fts(contents_fts, rowid, content_id, plain_text) VALUES ('delete', old.rowid, old.id, old.plain_text);
END;
CREATE TRIGGER IF NOT EXISTS contents_au AFTER UPDATE OF id, plain_text ON contents BEGIN
    INSERT INTO contents_fts(contents_fts, rowid, content_id, plain_text) VALUES ('delete', old.rowid, old.id, old.plain_text);
    INSERT INTO contents_fts(rowid, content_id, plain_text) VALUES (new.rowid, new.id, new.plain_text);
END;
