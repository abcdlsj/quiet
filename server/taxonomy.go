package server

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"

	"github.com/abcdlsj/quiet/protocol"
)

func (s *Server) createTag(ctx context.Context, request protocol.CreateTagRequest) (protocol.Tag, bool, error) {
	request.MutationID = strings.TrimSpace(request.MutationID)
	request.Name = strings.TrimSpace(request.Name)
	if request.MutationID == "" || request.Name == "" {
		return protocol.Tag{}, false, fmt.Errorf("%w: mutation_id and name are required", ErrInvalid)
	}
	var id string
	if err := s.db.QueryRowContext(ctx, `SELECT entity_id FROM mutations WHERE mutation_id = ? AND entity = 'tag'`, request.MutationID).Scan(&id); err == nil {
		tag, loadErr := s.tagByID(ctx, s.db, id)
		return tag, true, loadErr
	} else if err != sql.ErrNoRows {
		return protocol.Tag{}, false, err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return protocol.Tag{}, false, err
	}
	defer tx.Rollback()
	var entity string
	if err := tx.QueryRowContext(ctx, `SELECT entity, entity_id FROM mutations WHERE mutation_id = ?`, request.MutationID).Scan(&entity, &id); err == nil {
		if entity != "tag" {
			return protocol.Tag{}, false, ErrConflict
		}
		tag, loadErr := s.tagByID(ctx, tx, id)
		return tag, true, loadErr
	} else if err != sql.ErrNoRows {
		return protocol.Tag{}, false, err
	}
	if err := tx.QueryRowContext(ctx, `SELECT id FROM tags WHERE name = ? COLLATE NOCASE`, request.Name).Scan(&id); err == nil {
		tag, loadErr := s.tagByID(ctx, tx, id)
		return tag, true, loadErr
	} else if err != sql.ErrNoRows {
		return protocol.Tag{}, false, err
	}
	if request.ParentID != nil {
		var exists int
		if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM tags WHERE id = ?`, strings.TrimSpace(*request.ParentID)).Scan(&exists); err != nil {
			return protocol.Tag{}, false, err
		}
		if exists == 0 {
			return protocol.Tag{}, false, fmt.Errorf("%w: parent tag %s", ErrInvalid, *request.ParentID)
		}
	}
	id = newID("tag")
	now := formatTime(nowUTC())
	if _, err := tx.ExecContext(ctx, `INSERT INTO tags(id, name, parent_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`, id, request.Name, nullableString(request.ParentID), now, now); err != nil {
		return protocol.Tag{}, false, err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO mutations(mutation_id, entity, entity_id, operation, revision, created_at) VALUES (?, 'tag', ?, 'create', 1, ?)`, request.MutationID, id, now); err != nil {
		return protocol.Tag{}, false, err
	}
	tag, err := s.tagByID(ctx, tx, id)
	if err != nil {
		return protocol.Tag{}, false, err
	}
	payload, _ := json.Marshal(tag)
	if _, err := tx.ExecContext(ctx, `INSERT INTO changes(entity, entity_id, operation, revision, mutation_id, payload_json, created_at) VALUES ('tag', ?, 'create', 1, ?, ?, ?)`, id, request.MutationID, string(payload), now); err != nil {
		return protocol.Tag{}, false, err
	}
	if err := tx.Commit(); err != nil {
		return protocol.Tag{}, false, err
	}
	return tag, false, nil
}

func (s *Server) tagByID(ctx context.Context, q queryer, id string) (protocol.Tag, error) {
	var tag protocol.Tag
	var parent, created, updated sql.NullString
	if err := q.QueryRowContext(ctx, `SELECT id, name, parent_id, created_at, updated_at FROM tags WHERE id = ?`, id).Scan(&tag.ID, &tag.Name, &parent, &created, &updated); err != nil {
		if err == sql.ErrNoRows {
			return tag, ErrNotFound
		}
		return tag, err
	}
	if parent.Valid {
		value := parent.String
		tag.ParentID = &value
	}
	var err error
	if tag.CreatedAt, err = parseTime(created.String); err != nil {
		return tag, err
	}
	if tag.UpdatedAt, err = parseTime(updated.String); err != nil {
		return tag, err
	}
	return tag, nil
}

func (s *Server) createContainer(ctx context.Context, request protocol.CreateContainerRequest) (protocol.Container, bool, error) {
	request.MutationID = strings.TrimSpace(request.MutationID)
	request.Name = strings.TrimSpace(request.Name)
	if request.MutationID == "" || request.Name == "" {
		return protocol.Container{}, false, fmt.Errorf("%w: mutation_id and name are required", ErrInvalid)
	}
	var id string
	if err := s.db.QueryRowContext(ctx, `SELECT entity_id FROM mutations WHERE mutation_id = ? AND entity = 'container'`, request.MutationID).Scan(&id); err == nil {
		container, loadErr := s.containerByID(ctx, s.db, id)
		return container, true, loadErr
	} else if err != sql.ErrNoRows {
		return protocol.Container{}, false, err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return protocol.Container{}, false, err
	}
	defer tx.Rollback()
	var entity string
	if err := tx.QueryRowContext(ctx, `SELECT entity, entity_id FROM mutations WHERE mutation_id = ?`, request.MutationID).Scan(&entity, &id); err == nil {
		if entity != "container" {
			return protocol.Container{}, false, ErrConflict
		}
		container, loadErr := s.containerByID(ctx, tx, id)
		return container, true, loadErr
	} else if err != sql.ErrNoRows {
		return protocol.Container{}, false, err
	}
	parent := nullableString(request.ParentID)
	if err := tx.QueryRowContext(ctx, `SELECT id FROM containers WHERE name = ? AND parent_id IS ?`, request.Name, parent).Scan(&id); err == nil {
		container, loadErr := s.containerByID(ctx, tx, id)
		return container, true, loadErr
	} else if err != sql.ErrNoRows {
		return protocol.Container{}, false, err
	}
	if request.ParentID != nil {
		var exists int
		if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM containers WHERE id = ?`, strings.TrimSpace(*request.ParentID)).Scan(&exists); err != nil {
			return protocol.Container{}, false, err
		}
		if exists == 0 {
			return protocol.Container{}, false, fmt.Errorf("%w: parent container %s", ErrInvalid, *request.ParentID)
		}
	}
	id = newID("box")
	now := formatTime(nowUTC())
	if _, err := tx.ExecContext(ctx, `INSERT INTO containers(id, name, parent_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`, id, request.Name, nullableString(request.ParentID), now, now); err != nil {
		return protocol.Container{}, false, err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO mutations(mutation_id, entity, entity_id, operation, revision, created_at) VALUES (?, 'container', ?, 'create', 1, ?)`, request.MutationID, id, now); err != nil {
		return protocol.Container{}, false, err
	}
	container, err := s.containerByID(ctx, tx, id)
	if err != nil {
		return protocol.Container{}, false, err
	}
	payload, _ := json.Marshal(container)
	if _, err := tx.ExecContext(ctx, `INSERT INTO changes(entity, entity_id, operation, revision, mutation_id, payload_json, created_at) VALUES ('container', ?, 'create', 1, ?, ?, ?)`, id, request.MutationID, string(payload), now); err != nil {
		return protocol.Container{}, false, err
	}
	if err := tx.Commit(); err != nil {
		return protocol.Container{}, false, err
	}
	return container, false, nil
}

func (s *Server) containerByID(ctx context.Context, q queryer, id string) (protocol.Container, error) {
	var container protocol.Container
	var parent, created, updated sql.NullString
	if err := q.QueryRowContext(ctx, `SELECT id, name, parent_id, created_at, updated_at FROM containers WHERE id = ?`, id).Scan(&container.ID, &container.Name, &parent, &created, &updated); err != nil {
		if err == sql.ErrNoRows {
			return container, ErrNotFound
		}
		return container, err
	}
	if parent.Valid {
		value := parent.String
		container.ParentID = &value
	}
	var err error
	if container.CreatedAt, err = parseTime(created.String); err != nil {
		return container, err
	}
	if container.UpdatedAt, err = parseTime(updated.String); err != nil {
		return container, err
	}
	return container, nil
}

func nullableString(value *string) any {
	if value == nil || strings.TrimSpace(*value) == "" {
		return nil
	}
	return strings.TrimSpace(*value)
}
