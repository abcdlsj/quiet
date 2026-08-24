package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/abcdlsj/quiet/protocol"
)

// BackupSummary describes the files written by Backup.
type BackupSummary struct {
	Directory   string    `json:"directory"`
	Database    string    `json:"database"`
	JSONL       string    `json:"jsonl"`
	MarkdownDir string    `json:"markdown_dir"`
	Attachments string    `json:"attachments_dir"`
	Contents    int       `json:"contents"`
	AttachmentN int       `json:"attachments"`
	CreatedAt   time.Time `json:"created_at"`
}

// Backup writes a self-contained, recoverable snapshot. destination must not
// already exist; writing to a sibling temporary directory makes a completed
// backup visible only after every component has been written successfully.
func (s *Server) Backup(ctx context.Context, destination string) (BackupSummary, error) {
	destination = filepath.Clean(strings.TrimSpace(destination))
	if destination == "" || destination == "." {
		return BackupSummary{}, fmt.Errorf("%w: backup destination is required", ErrInvalid)
	}
	if _, err := os.Stat(destination); err == nil {
		return BackupSummary{}, fmt.Errorf("%w: backup destination already exists", ErrConflict)
	} else if !errors.Is(err, os.ErrNotExist) {
		return BackupSummary{}, err
	}
	parent := filepath.Dir(destination)
	if err := os.MkdirAll(parent, 0o755); err != nil {
		return BackupSummary{}, fmt.Errorf("create backup parent: %w", err)
	}
	temporary, err := os.MkdirTemp(parent, ".quiet-backup-*")
	if err != nil {
		return BackupSummary{}, err
	}
	defer os.RemoveAll(temporary)
	if err := os.MkdirAll(filepath.Join(temporary, "markdown"), 0o755); err != nil {
		return BackupSummary{}, err
	}
	if err := os.MkdirAll(filepath.Join(temporary, "attachments"), 0o755); err != nil {
		return BackupSummary{}, err
	}

	dbBackup := filepath.Join(temporary, "database.sqlite")
	if s.db.path == ":memory:" {
		return BackupSummary{}, fmt.Errorf("%w: in-memory databases cannot be backed up", ErrInvalid)
	}
	if _, err := s.db.ExecContext(ctx, `VACUUM INTO ?`, dbBackup); err != nil {
		return BackupSummary{}, fmt.Errorf("copy sqlite database: %w", err)
	}

	jsonlPath := filepath.Join(temporary, "contents.jsonl")
	jsonl, err := os.OpenFile(jsonlPath, os.O_CREATE|os.O_WRONLY|os.O_EXCL, 0o644)
	if err != nil {
		return BackupSummary{}, err
	}
	encoder := json.NewEncoder(jsonl)
	contents := 0
	for offset := 0; ; {
		stream, streamErr := s.stream(ctx, offset, 200, true)
		if streamErr != nil {
			jsonl.Close()
			return BackupSummary{}, fmt.Errorf("read contents for backup: %w", streamErr)
		}
		for _, content := range stream.Items {
			if err := encoder.Encode(content); err != nil {
				jsonl.Close()
				return BackupSummary{}, fmt.Errorf("write jsonl backup: %w", err)
			}
			if err := writeMarkdown(temporary, content); err != nil {
				jsonl.Close()
				return BackupSummary{}, err
			}
			contents++
		}
		if !stream.HasMore || len(stream.Items) == 0 {
			break
		}
		offset += len(stream.Items)
	}
	if err := jsonl.Close(); err != nil {
		return BackupSummary{}, err
	}

	attachmentN, err := s.copyAttachments(ctx, temporary)
	if err != nil {
		return BackupSummary{}, err
	}
	summary := BackupSummary{
		Directory: destination, Database: "database.sqlite", JSONL: "contents.jsonl",
		MarkdownDir: "markdown", Attachments: "attachments", Contents: contents,
		AttachmentN: attachmentN, CreatedAt: nowUTC(),
	}
	manifest, err := os.OpenFile(filepath.Join(temporary, "manifest.json"), os.O_CREATE|os.O_WRONLY|os.O_EXCL, 0o644)
	if err != nil {
		return BackupSummary{}, err
	}
	if err := json.NewEncoder(manifest).Encode(summary); err != nil {
		manifest.Close()
		return BackupSummary{}, err
	}
	if err := manifest.Close(); err != nil {
		return BackupSummary{}, err
	}
	if err := os.Rename(temporary, destination); err != nil {
		return BackupSummary{}, fmt.Errorf("publish backup: %w", err)
	}
	return summary, nil
}

func writeMarkdown(root string, content protocol.Content) error {
	value := content.Markdown
	if value == "" {
		value = content.PlainText
	}
	path := filepath.Join(root, "markdown", content.ID+".md")
	file, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_EXCL, 0o644)
	if err != nil {
		return fmt.Errorf("create markdown export for %s: %w", content.ID, err)
	}
	defer file.Close()
	if _, err := io.WriteString(file, value+"\n"); err != nil {
		return fmt.Errorf("write markdown export for %s: %w", content.ID, err)
	}
	return nil
}

func (s *Server) copyAttachments(ctx context.Context, root string) (int, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id, path FROM attachments ORDER BY id`)
	if err != nil {
		return 0, err
	}
	type attachmentFile struct{ id, path string }
	files := make([]attachmentFile, 0)
	for rows.Next() {
		var file attachmentFile
		if err := rows.Scan(&file.id, &file.path); err != nil {
			rows.Close()
			return 0, err
		}
		files = append(files, file)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return 0, err
	}
	rows.Close()
	for _, file := range files {
		if err := copyFile(file.path, filepath.Join(root, "attachments", filepath.Base(file.path))); err != nil {
			return 0, fmt.Errorf("copy attachment %s: %w", file.id, err)
		}
	}
	return len(files), nil
}

func copyFile(source, destination string) error {
	input, err := os.Open(source)
	if err != nil {
		return err
	}
	defer input.Close()
	output, err := os.OpenFile(destination, os.O_CREATE|os.O_WRONLY|os.O_EXCL, 0o644)
	if err != nil {
		return err
	}
	if _, err := io.Copy(output, input); err != nil {
		output.Close()
		return err
	}
	return output.Close()
}
