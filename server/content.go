package server

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"net/url"
	"sort"
	"strings"

	"github.com/abcdlsj/quiet/protocol"
)

type queryer interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
	QueryRowContext(context.Context, string, ...any) *sql.Row
}

type contentRow struct {
	content protocol.Content
	body    string
	created string
	updated string
	deleted string
}

func scanContent(scanner interface{ Scan(...any) error }) (contentRow, error) {
	var row contentRow
	var created, updated, deleted string
	var bodyJSON, plainText, markdown, kind, mutationID string
	var revision int64
	if err := scanner.Scan(&row.content.ID, &kind, &bodyJSON, &plainText, &markdown, &revision, &mutationID, &created, &updated, &deleted); err != nil {
		return row, err
	}
	row.content.Kind = kind
	row.content.PlainText = plainText
	if bodyJSON != "" {
		row.content.Body = json.RawMessage(bodyJSON)
	}
	row.content.Markdown = markdown
	row.content.Revision = revision
	row.content.MutationID = mutationID
	row.body, row.created, row.updated, row.deleted = bodyJSON, created, updated, deleted
	var err error
	if row.content.CreatedAt, err = parseTime(created); err != nil {
		return row, fmt.Errorf("parse created_at: %w", err)
	}
	if row.content.UpdatedAt, err = parseTime(updated); err != nil {
		return row, fmt.Errorf("parse updated_at: %w", err)
	}
	if deleted != "" {
		deletedAt, parseErr := parseTime(deleted)
		if parseErr != nil {
			return row, fmt.Errorf("parse deleted_at: %w", parseErr)
		}
		row.content.DeletedAt = &deletedAt
	}
	return row, nil
}

func (s *Server) loadContent(ctx context.Context, q queryer, id string, includeDeleted bool) (protocol.Content, error) {
	where := "id = ?"
	args := []any{id}
	if !includeDeleted {
		where += " AND deleted_at IS NULL"
	}
	row := q.QueryRowContext(ctx, `SELECT id, kind, body_json, plain_text, markdown, revision,
		mutation_id, created_at, updated_at, COALESCE(deleted_at, '')
		FROM contents WHERE `+where, args...)
	scanned, err := scanContent(row)
	if err == sql.ErrNoRows {
		return protocol.Content{}, ErrNotFound
	}
	if err != nil {
		return protocol.Content{}, err
	}
	content := scanned.content
	if err := s.loadAssociations(ctx, q, &content); err != nil {
		return protocol.Content{}, err
	}
	return content, nil
}

func (s *Server) loadAssociations(ctx context.Context, q queryer, content *protocol.Content) error {
	tags, err := q.QueryContext(ctx, `SELECT t.id, t.name, t.parent_id, t.created_at, t.updated_at
		FROM tags t JOIN content_tags ct ON ct.tag_id = t.id WHERE ct.content_id = ? ORDER BY t.name`, content.ID)
	if err != nil {
		return err
	}
	for tags.Next() {
		var tag protocol.Tag
		var parent, created, updated sql.NullString
		if err := tags.Scan(&tag.ID, &tag.Name, &parent, &created, &updated); err != nil {
			tags.Close()
			return err
		}
		if parent.Valid {
			value := parent.String
			tag.ParentID = &value
		}
		if tag.CreatedAt, err = parseTime(created.String); err != nil {
			tags.Close()
			return err
		}
		if tag.UpdatedAt, err = parseTime(updated.String); err != nil {
			tags.Close()
			return err
		}
		content.Tags = append(content.Tags, tag)
	}
	if err := tags.Err(); err != nil {
		tags.Close()
		return err
	}
	tags.Close()

	containers, err := q.QueryContext(ctx, `SELECT c.id, c.name, c.parent_id, c.created_at, c.updated_at
		FROM containers c JOIN content_containers cc ON cc.container_id = c.id
		WHERE cc.content_id = ? ORDER BY c.name`, content.ID)
	if err != nil {
		return err
	}
	for containers.Next() {
		var container protocol.Container
		var parent, created, updated sql.NullString
		if err := containers.Scan(&container.ID, &container.Name, &parent, &created, &updated); err != nil {
			containers.Close()
			return err
		}
		if parent.Valid {
			value := parent.String
			container.ParentID = &value
		}
		if container.CreatedAt, err = parseTime(created.String); err != nil {
			containers.Close()
			return err
		}
		if container.UpdatedAt, err = parseTime(updated.String); err != nil {
			containers.Close()
			return err
		}
		content.Containers = append(content.Containers, container)
	}
	if err := containers.Err(); err != nil {
		containers.Close()
		return err
	}
	containers.Close()

	attachments, err := q.QueryContext(ctx, `SELECT id, content_id, filename, mime_type, size, sha256, created_at
		FROM attachments WHERE content_id = ? ORDER BY created_at`, content.ID)
	if err != nil {
		return err
	}
	for attachments.Next() {
		var attachment protocol.Attachment
		var created string
		if err := attachments.Scan(&attachment.ID, &attachment.ContentID, &attachment.Filename, &attachment.MimeType, &attachment.Size, &attachment.SHA256, &created); err != nil {
			attachments.Close()
			return err
		}
		attachment.URL = "/v1/attachments/" + url.PathEscape(attachment.ID)
		if attachment.CreatedAt, err = parseTime(created); err != nil {
			attachments.Close()
			return err
		}
		content.Attachments = append(content.Attachments, attachment)
	}
	if err := attachments.Err(); err != nil {
		attachments.Close()
		return err
	}
	attachments.Close()
	return nil
}

func contentMutation(ctx context.Context, q queryer, mutationID string) (entity, entityID, operation string, revision int64, found bool, err error) {
	if mutationID == "" {
		return "", "", "", 0, false, nil
	}
	err = q.QueryRowContext(ctx, `SELECT entity, entity_id, operation, revision FROM mutations WHERE mutation_id = ?`, mutationID).Scan(&entity, &entityID, &operation, &revision)
	if err == sql.ErrNoRows {
		return "", "", "", 0, false, nil
	}
	if err != nil {
		return "", "", "", 0, false, err
	}
	return entity, entityID, operation, revision, true, nil
}

func normalizeNames(names []string) []string {
	seen := make(map[string]struct{}, len(names))
	result := make([]string, 0, len(names))
	for _, value := range names {
		value = strings.TrimSpace(value)
		if value == "" {
			continue
		}
		key := strings.ToLower(value)
		if _, ok := seen[key]; ok {
			continue
		}
		seen[key] = struct{}{}
		result = append(result, value)
	}
	sort.Strings(result)
	return result
}

func (s *Server) loadContentByMutation(ctx context.Context, mutationID string) (protocol.Content, bool, error) {
	if mutationID == "" {
		return protocol.Content{}, false, nil
	}
	var entity, entityID string
	if err := s.db.QueryRowContext(ctx, `SELECT entity, entity_id FROM mutations WHERE mutation_id = ?`, mutationID).Scan(&entity, &entityID); err != nil {
		if err == sql.ErrNoRows {
			return protocol.Content{}, false, nil
		}
		return protocol.Content{}, false, err
	}
	if entity != "content" {
		return protocol.Content{}, true, ErrConflict
	}
	content, err := s.loadContent(ctx, s.db, entityID, true)
	return content, true, err
}

func (s *Server) insertChange(ctx context.Context, tx *sql.Tx, content protocol.Content, operation string, mutationID string) error {
	payload, err := json.Marshal(content)
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO changes(entity, entity_id, operation, revision, mutation_id, payload_json, created_at)
		VALUES ('content', ?, ?, ?, ?, ?, ?)`, content.ID, operation, content.Revision, mutationID, string(payload), formatTime(content.UpdatedAt))
	return err
}

func (s *Server) createContent(ctx context.Context, request protocol.CreateContentRequest) (protocol.Content, bool, error) {
	request.MutationID = strings.TrimSpace(request.MutationID)
	if request.MutationID == "" {
		return protocol.Content{}, false, fmt.Errorf("%w: mutation_id is required", ErrInvalid)
	}
	if existing, found, err := s.loadContentByMutation(ctx, request.MutationID); found || err != nil {
		return existing, found, err
	}
	body, plainText, markdown, err := prepareBody(request.Body, request.PlainText, request.Markdown)
	if err != nil {
		return protocol.Content{}, false, err
	}
	kind := strings.TrimSpace(request.Kind)
	if kind == "" {
		kind = "content"
	}
	now := nowUTC()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return protocol.Content{}, false, err
	}
	defer tx.Rollback()
	if _, _, _, _, found, err := contentMutation(ctx, tx, request.MutationID); err != nil {
		return protocol.Content{}, false, err
	} else if found {
		// This branch is only reachable when a concurrent request won the
		// mutation. The row is looked up by the mutation table below.
		var entityID string
		if err := tx.QueryRowContext(ctx, `SELECT entity_id FROM mutations WHERE mutation_id = ?`, request.MutationID).Scan(&entityID); err != nil {
			return protocol.Content{}, false, err
		}
		content, loadErr := s.loadContent(ctx, tx, entityID, true)
		return content, true, loadErr
	}
	id := newID("cnt")
	if _, err := tx.ExecContext(ctx, `INSERT INTO contents(id, kind, body_json, plain_text, markdown, revision, mutation_id, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)`, id, kind, string(body), plainText, markdown, request.MutationID, formatTime(now), formatTime(now)); err != nil {
		return protocol.Content{}, false, err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO revisions(content_id, revision, mutation_id, kind, body_json, plain_text, markdown, created_at)
		VALUES (?, 1, ?, ?, ?, ?, ?, ?)`, id, request.MutationID, kind, string(body), plainText, markdown, formatTime(now)); err != nil {
		return protocol.Content{}, false, err
	}
	if err := s.replaceTags(ctx, tx, id, request.TagNames); err != nil {
		return protocol.Content{}, false, err
	}
	if err := s.replaceContainers(ctx, tx, id, request.ContainerIDs); err != nil {
		return protocol.Content{}, false, err
	}
	if err := linkBodyAttachments(ctx, tx, id, body); err != nil {
		return protocol.Content{}, false, err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO mutations(mutation_id, entity, entity_id, operation, revision, created_at)
		VALUES (?, 'content', ?, 'create', 1, ?)`, request.MutationID, id, formatTime(now)); err != nil {
		return protocol.Content{}, false, err
	}
	content, err := s.loadContent(ctx, tx, id, true)
	if err != nil {
		return protocol.Content{}, false, err
	}
	if err := s.insertChange(ctx, tx, content, "create", request.MutationID); err != nil {
		return protocol.Content{}, false, err
	}
	if err := tx.Commit(); err != nil {
		return protocol.Content{}, false, err
	}
	return content, false, nil
}

func (s *Server) patchContent(ctx context.Context, id string, request protocol.PatchContentRequest) (protocol.Content, bool, error) {
	request.MutationID = strings.TrimSpace(request.MutationID)
	if request.MutationID == "" {
		return protocol.Content{}, false, fmt.Errorf("%w: mutation_id is required", ErrInvalid)
	}
	if existing, found, err := s.loadContentByMutation(ctx, request.MutationID); found || err != nil {
		return existing, found, err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return protocol.Content{}, false, err
	}
	defer tx.Rollback()
	if _, _, _, _, found, err := contentMutation(ctx, tx, request.MutationID); err != nil {
		return protocol.Content{}, false, err
	} else if found {
		var entityID string
		if err := tx.QueryRowContext(ctx, `SELECT entity_id FROM mutations WHERE mutation_id = ?`, request.MutationID).Scan(&entityID); err != nil {
			return protocol.Content{}, false, err
		}
		content, err := s.loadContent(ctx, tx, entityID, true)
		return content, true, err
	}
	current, err := s.loadContent(ctx, tx, id, true)
	if err != nil {
		return protocol.Content{}, false, err
	}
	body := append(json.RawMessage(nil), current.Body...)
	plainText := current.PlainText
	markdown := current.Markdown
	kind := current.Kind
	if request.Kind != nil {
		kind = strings.TrimSpace(*request.Kind)
		if kind == "" {
			kind = "content"
		}
	}
	if request.Body != nil {
		var bodyErr error
		body, plainText, markdown, bodyErr = prepareBody(*request.Body, valueOrEmpty(request.PlainText), valueOrEmpty(request.Markdown))
		if bodyErr != nil {
			return protocol.Content{}, false, bodyErr
		}
	}
	if request.Body == nil && request.PlainText != nil {
		// Plain-text writes are a first-class CLI/agent input. Keep the
		// ProseMirror document and its projection in sync instead of leaving an
		// old rich body beside new text.
		var bodyErr error
		body, plainText, markdown, bodyErr = prepareBody(nil, *request.PlainText, valueOrEmpty(request.Markdown))
		if bodyErr != nil {
			return protocol.Content{}, false, bodyErr
		}
	}
	if request.PlainText != nil {
		plainText = *request.PlainText
	}
	if request.Markdown != nil {
		markdown = *request.Markdown
	}
	deletedAt := ""
	if current.DeletedAt != nil {
		deletedAt = formatTime(*current.DeletedAt)
	}
	operation := "update"
	if request.Deleted != nil {
		if *request.Deleted {
			deletedAt = formatTime(nowUTC())
			operation = "delete"
		} else {
			deletedAt = ""
		}
	}
	revision := current.Revision + 1
	now := nowUTC()
	if _, err := tx.ExecContext(ctx, `UPDATE contents SET kind = ?, body_json = ?, plain_text = ?, markdown = ?, revision = ?, mutation_id = ?, updated_at = ?, deleted_at = NULLIF(?, '') WHERE id = ?`, kind, string(body), plainText, markdown, revision, request.MutationID, formatTime(now), deletedAt, id); err != nil {
		return protocol.Content{}, false, err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO revisions(content_id, revision, mutation_id, kind, body_json, plain_text, markdown, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, id, revision, request.MutationID, kind, string(body), plainText, markdown, formatTime(now)); err != nil {
		return protocol.Content{}, false, err
	}
	if request.TagNames != nil {
		if err := s.replaceTags(ctx, tx, id, *request.TagNames); err != nil {
			return protocol.Content{}, false, err
		}
	}
	if request.ContainerIDs != nil {
		if err := s.replaceContainers(ctx, tx, id, *request.ContainerIDs); err != nil {
			return protocol.Content{}, false, err
		}
	}
	if err := linkBodyAttachments(ctx, tx, id, body); err != nil {
		return protocol.Content{}, false, err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO mutations(mutation_id, entity, entity_id, operation, revision, created_at)
		VALUES (?, 'content', ?, ?, ?, ?)`, request.MutationID, id, operation, revision, formatTime(now)); err != nil {
		return protocol.Content{}, false, err
	}
	content, err := s.loadContent(ctx, tx, id, true)
	if err != nil {
		return protocol.Content{}, false, err
	}
	if err := s.insertChange(ctx, tx, content, operation, request.MutationID); err != nil {
		return protocol.Content{}, false, err
	}
	if err := tx.Commit(); err != nil {
		return protocol.Content{}, false, err
	}
	return content, false, nil
}

// linkBodyAttachments associates attachments referenced by image nodes with
// the content being saved. Uploads can happen before a new content receives an
// ID, so this keeps the attachment relation correct without copying binaries
// into the document body. An attachment already owned by another content is
// left untouched.
func linkBodyAttachments(ctx context.Context, tx *sql.Tx, contentID string, body json.RawMessage) error {
	ids := imageAttachmentIDs(body)
	for _, attachmentID := range ids {
		if _, err := tx.ExecContext(ctx, `UPDATE attachments SET content_id = ? WHERE id = ? AND (content_id IS NULL OR content_id = ?)`, contentID, attachmentID, contentID); err != nil {
			return err
		}
	}
	return nil
}

func imageAttachmentIDs(body json.RawMessage) []string {
	var value any
	if len(bytes.TrimSpace(body)) == 0 || json.Unmarshal(body, &value) != nil {
		return nil
	}
	seen := make(map[string]struct{})
	var ids []string
	var walk func(any)
	walk = func(current any) {
		switch node := current.(type) {
		case map[string]any:
			if nodeType, _ := node["type"].(string); nodeType == "image" {
				if attrs, ok := node["attrs"].(map[string]any); ok {
					if id, ok := attrs["id"].(string); ok && strings.TrimSpace(id) != "" {
						if _, exists := seen[id]; !exists {
							seen[id] = struct{}{}
							ids = append(ids, id)
						}
					}
				}
				return
			}
			for _, child := range node {
				walk(child)
			}
		case []any:
			for _, child := range node {
				walk(child)
			}
		}
	}
	walk(value)
	return ids
}

func valueOrEmpty(value *string) string {
	if value == nil {
		return ""
	}
	return *value
}

func (s *Server) replaceTags(ctx context.Context, tx *sql.Tx, contentID string, names []string) error {
	if _, err := tx.ExecContext(ctx, "DELETE FROM content_tags WHERE content_id = ?", contentID); err != nil {
		return err
	}
	for _, name := range normalizeNames(names) {
		var tagID string
		err := tx.QueryRowContext(ctx, "SELECT id FROM tags WHERE name = ? COLLATE NOCASE", name).Scan(&tagID)
		if err == sql.ErrNoRows {
			tagID = newID("tag")
			now := formatTime(nowUTC())
			if _, err := tx.ExecContext(ctx, `INSERT INTO tags(id, name, created_at, updated_at) VALUES (?, ?, ?, ?)`, tagID, name, now, now); err != nil {
				return err
			}
		} else if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO content_tags(content_id, tag_id, created_at) VALUES (?, ?, ?)`, contentID, tagID, formatTime(nowUTC())); err != nil {
			return err
		}
	}
	return nil
}

func (s *Server) replaceContainers(ctx context.Context, tx *sql.Tx, contentID string, ids []string) error {
	if _, err := tx.ExecContext(ctx, "DELETE FROM content_containers WHERE content_id = ?", contentID); err != nil {
		return err
	}
	seen := map[string]struct{}{}
	for _, id := range ids {
		id = strings.TrimSpace(id)
		if id == "" {
			continue
		}
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		var exists int
		if err := tx.QueryRowContext(ctx, "SELECT COUNT(*) FROM containers WHERE id = ?", id).Scan(&exists); err != nil {
			return err
		}
		if exists == 0 {
			return fmt.Errorf("%w: container %s", ErrInvalid, id)
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO content_containers(content_id, container_id, created_at) VALUES (?, ?, ?)`, contentID, id, formatTime(nowUTC())); err != nil {
			return err
		}
	}
	return nil
}
