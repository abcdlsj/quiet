package server

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"

	"github.com/abcdlsj/quiet/protocol"
)

func parseLimit(value string, fallback int) int {
	limit, err := strconv.Atoi(value)
	if err != nil || limit <= 0 {
		return fallback
	}
	if limit > 200 {
		return 200
	}
	return limit
}

func (s *Server) stream(ctx context.Context, offset, limit int, includeDeleted bool) (protocol.StreamResponse, error) {
	where := ""
	if !includeDeleted {
		where = "WHERE deleted_at IS NULL"
	}
	rows, err := s.db.QueryContext(ctx, `SELECT id, kind, body_json, plain_text, markdown, revision,
		mutation_id, created_at, updated_at, COALESCE(deleted_at, '') FROM contents `+where+
		` ORDER BY updated_at DESC, id DESC LIMIT ? OFFSET ?`, limit+1, offset)
	if err != nil {
		return protocol.StreamResponse{}, err
	}
	defer rows.Close()
	result := protocol.StreamResponse{Items: make([]protocol.Content, 0, limit)}
	contents := make([]protocol.Content, 0, limit)
	for rows.Next() {
		row, err := scanContent(rows)
		if err != nil {
			return protocol.StreamResponse{}, err
		}
		if len(result.Items) == limit {
			result.HasMore = true
			break
		}
		contents = append(contents, row.content)
		result.Items = append(result.Items, row.content)
	}
	if err := rows.Err(); err != nil {
		return protocol.StreamResponse{}, err
	}
	rows.Close()
	result.Items = result.Items[:0]
	for _, content := range contents {
		if err := s.loadAssociations(ctx, s.db, &content); err != nil {
			return protocol.StreamResponse{}, err
		}
		result.Items = append(result.Items, content)
	}
	if len(result.Items) > 0 {
		result.NextCursor = strconv.Itoa(offset + len(result.Items))
	}
	return result, nil
}

func ftsQuery(input string) string {
	parts := strings.Fields(strings.TrimSpace(input))
	quoted := make([]string, 0, len(parts))
	for _, part := range parts {
		part = strings.ReplaceAll(part, `"`, `""`)
		if part != "" {
			quoted = append(quoted, `"`+part+`"*`)
		}
	}
	return strings.Join(quoted, " AND ")
}

func (s *Server) search(ctx context.Context, query string, limit int) (protocol.SearchResponse, error) {
	query = strings.TrimSpace(query)
	result := protocol.SearchResponse{Query: query, Items: []protocol.Content{}}
	if query == "" {
		stream, err := s.stream(ctx, 0, limit, false)
		if err != nil {
			return result, err
		}
		result.Items = stream.Items
		return result, nil
	}
	match := ftsQuery(query)
	if match == "" {
		return result, nil
	}
	rows, err := s.db.QueryContext(ctx, `SELECT c.id, c.kind, c.body_json, c.plain_text, c.markdown,
		c.revision, c.mutation_id, c.created_at, c.updated_at, COALESCE(c.deleted_at, '')
		FROM contents_fts f JOIN contents c ON c.id = f.content_id
		WHERE f MATCH ? AND c.deleted_at IS NULL
		ORDER BY bm25(f), c.updated_at DESC LIMIT ?`, match, limit)
	if err != nil {
		// MATCH syntax differs between SQLite builds for punctuation. A LIKE
		// fallback keeps search useful and, importantly, never exposes raw SQL.
		like := "%" + strings.ReplaceAll(query, "%", "\\%") + "%"
		rows, err = s.db.QueryContext(ctx, `SELECT id, kind, body_json, plain_text, markdown,
			revision, mutation_id, created_at, updated_at, COALESCE(deleted_at, '')
			FROM contents WHERE deleted_at IS NULL AND (plain_text LIKE ? ESCAPE '\' OR markdown LIKE ? ESCAPE '\')
			ORDER BY updated_at DESC LIMIT ?`, like, like, limit)
	}
	if err != nil {
		return result, err
	}
	defer rows.Close()
	contents := make([]protocol.Content, 0, limit)
	for rows.Next() {
		row, err := scanContent(rows)
		if err != nil {
			return result, err
		}
		contents = append(contents, row.content)
	}
	if err := rows.Err(); err != nil {
		return result, err
	}
	rows.Close()
	for _, content := range contents {
		if err := s.loadAssociations(ctx, s.db, &content); err != nil {
			return result, err
		}
		result.Items = append(result.Items, content)
	}
	return result, nil
}

func (s *Server) listTags(ctx context.Context) ([]protocol.Tag, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id, name, parent_id, created_at, updated_at FROM tags ORDER BY name`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []protocol.Tag{}
	for rows.Next() {
		var tag protocol.Tag
		var parent, created, updated sql.NullString
		if err := rows.Scan(&tag.ID, &tag.Name, &parent, &created, &updated); err != nil {
			return nil, err
		}
		if parent.Valid {
			value := parent.String
			tag.ParentID = &value
		}
		var err error
		if tag.CreatedAt, err = parseTime(created.String); err != nil {
			return nil, err
		}
		if tag.UpdatedAt, err = parseTime(updated.String); err != nil {
			return nil, err
		}
		result = append(result, tag)
	}
	return result, rows.Err()
}

func (s *Server) listContainers(ctx context.Context) ([]protocol.Container, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id, name, parent_id, created_at, updated_at FROM containers ORDER BY name`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []protocol.Container{}
	for rows.Next() {
		var container protocol.Container
		var parent, created, updated sql.NullString
		if err := rows.Scan(&container.ID, &container.Name, &parent, &created, &updated); err != nil {
			return nil, err
		}
		if parent.Valid {
			value := parent.String
			container.ParentID = &value
		}
		if container.CreatedAt, err = parseTime(created.String); err != nil {
			return nil, err
		}
		if container.UpdatedAt, err = parseTime(updated.String); err != nil {
			return nil, err
		}
		result = append(result, container)
	}
	return result, rows.Err()
}

func (s *Server) sync(ctx context.Context, cursor int64, limit int) (protocol.SyncResponse, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT cursor, entity, entity_id, operation, revision, mutation_id, payload_json, created_at
		FROM changes WHERE cursor > ? ORDER BY cursor LIMIT ?`, cursor, limit+1)
	if err != nil {
		return protocol.SyncResponse{}, err
	}
	defer rows.Close()
	result := protocol.SyncResponse{Changes: []protocol.Change{}}
	for rows.Next() {
		if len(result.Changes) == limit {
			result.HasMore = true
			break
		}
		var change protocol.Change
		var payload, created string
		if err := rows.Scan(&change.Cursor, &change.Entity, &change.EntityID, &change.Operation, &change.Revision, &change.MutationID, &payload, &created); err != nil {
			return result, err
		}
		var err error
		if change.CreatedAt, err = parseTime(created); err != nil {
			return result, err
		}
		change.Payload = json.RawMessage(payload)
		if change.Entity == "content" {
			var content protocol.Content
			if err := json.Unmarshal([]byte(payload), &content); err == nil {
				change.Content = &content
			}
		}
		result.Changes = append(result.Changes, change)
	}
	if err := rows.Err(); err != nil {
		return result, err
	}
	result.NextCursor = strconv.FormatInt(cursor, 10)
	if len(result.Changes) > 0 {
		result.NextCursor = strconv.FormatInt(result.Changes[len(result.Changes)-1].Cursor, 10)
	}
	return result, nil
}

func encodeItems[T any](items []T) map[string]any { return map[string]any{"items": items} }

func parseCursor(value string) (int64, error) {
	if strings.TrimSpace(value) == "" {
		return 0, nil
	}
	cursor, err := strconv.ParseInt(value, 10, 64)
	if err != nil || cursor < 0 {
		return 0, fmt.Errorf("%w: invalid cursor", ErrInvalid)
	}
	return cursor, nil
}
