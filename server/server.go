package server

import (
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"

	"github.com/abcdlsj/quiet/protocol"
)

const defaultMaxUploadSize int64 = 50 << 20

type Config struct {
	DataDir        string
	DBPath         string
	MaxUploadSize  int64
	MaxRequestSize int64
	// AuthToken enables Bearer token authentication for /v1 endpoints. An
	// empty token intentionally keeps local development unauthenticated.
	AuthToken string
}

// Server is the HTTP/API facade for the quiet domain.
type Server struct {
	db             *DB
	dataDir        string
	maxUploadSize  int64
	maxRequestSize int64
	authToken      string
	handler        http.Handler
}

func New(ctx context.Context, config Config) (*Server, error) {
	if config.DataDir == "" {
		config.DataDir = "data"
	}
	if err := os.MkdirAll(config.DataDir, 0o755); err != nil {
		return nil, fmt.Errorf("create data directory: %w", err)
	}
	if config.DBPath == "" {
		config.DBPath = filepath.Join(config.DataDir, "quiet.sqlite")
	}
	if config.MaxUploadSize <= 0 {
		config.MaxUploadSize = defaultMaxUploadSize
	}
	if config.MaxRequestSize <= 0 {
		config.MaxRequestSize = 4 << 20
	}
	if strings.TrimSpace(config.AuthToken) == "" {
		config.AuthToken = strings.TrimSpace(os.Getenv("QUIET_AUTH_TOKEN"))
	}
	db, err := openDB(ctx, config.DBPath)
	if err != nil {
		return nil, err
	}
	s := &Server{db: db, dataDir: config.DataDir, maxUploadSize: config.MaxUploadSize, maxRequestSize: config.MaxRequestSize, authToken: config.AuthToken}
	if err := os.MkdirAll(filepath.Join(config.DataDir, "attachments"), 0o755); err != nil {
		db.Close()
		return nil, fmt.Errorf("create attachment directory: %w", err)
	}
	s.handler = s.routes()
	return s, nil
}

// NewInMemory is useful for tests and embedders that do not need persistence.
func NewInMemory(ctx context.Context) (*Server, error) {
	return New(ctx, Config{DataDir: ".", DBPath: ":memory:"})
}

func (s *Server) Close() error { return s.db.Close() }

func (s *Server) Handler() http.Handler { return s.handler }

func (s *Server) DB() *DB { return s.db }

func (s *Server) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", s.handleHealth)
	mux.HandleFunc("/v1/contents", s.handleContents)
	mux.HandleFunc("/v1/contents/", s.handleContent)
	mux.HandleFunc("/v1/stream", s.handleStream)
	mux.HandleFunc("/v1/search", s.handleSearch)
	mux.HandleFunc("/v1/tags", s.handleTags)
	mux.HandleFunc("/v1/containers", s.handleContainers)
	mux.HandleFunc("/v1/sync", s.handleSync)
	mux.HandleFunc("/v1/attachments", s.handleAttachments)
	mux.HandleFunc("/v1/attachments/", s.handleAttachment)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requestID := strings.TrimSpace(r.Header.Get("X-Request-ID"))
		if requestID == "" {
			requestID = newID("req")
		}
		w.Header().Set("X-Request-ID", requestID)
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Mutation-ID, X-Request-ID")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if s.authToken != "" && strings.HasPrefix(r.URL.Path, "/v1/") && !s.authorized(r) {
			w.Header().Set("WWW-Authenticate", `Bearer realm="quiet"`)
			writeErrorCode(w, http.StatusUnauthorized, ErrUnauthorized, "unauthorized")
			return
		}
		mux.ServeHTTP(w, r)
	})
}

func (s *Server) authorized(r *http.Request) bool {
	value := strings.TrimSpace(r.Header.Get("Authorization"))
	if len(value) >= len("Bearer ") && strings.EqualFold(value[:len("Bearer ")], "Bearer ") {
		value = strings.TrimSpace(value[len("Bearer "):])
	} else {
		value = strings.TrimSpace(r.Header.Get("X-Quiet-Token"))
	}
	if value == "" {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(value), []byte(s.authToken)) == 1
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		methodNotAllowed(w, http.MethodGet)
		return
	}
	if err := s.db.PingContext(r.Context()); err != nil {
		writeError(w, http.StatusServiceUnavailable, errors.New("database unavailable"))
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"status": "ok", "service": "quiet"})
}

func (s *Server) handleContents(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path != "/v1/contents" {
		http.NotFound(w, r)
		return
	}
	switch r.Method {
	case http.MethodPost:
		var request protocol.CreateContentRequest
		if err := decodeJSON(r, &request, s.maxRequestSize); err != nil {
			writeError(w, http.StatusBadRequest, err)
			return
		}
		fillMutationID(r, &request.MutationID)
		content, idempotent, err := s.createContent(r.Context(), request)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		status := http.StatusCreated
		if idempotent {
			status = http.StatusOK
		}
		writeJSON(w, status, content)
	case http.MethodGet:
		// The collection GET is a convenient alias for the stream endpoint.
		s.handleStream(w, r)
	default:
		methodNotAllowed(w, http.MethodGet, http.MethodPost)
	}
}

func (s *Server) handleContent(w http.ResponseWriter, r *http.Request) {
	path := strings.TrimPrefix(r.URL.Path, "/v1/contents/")
	path = strings.Trim(path, "/")
	if path == "" || strings.Contains(path, "/") {
		http.NotFound(w, r)
		return
	}
	id, err := urlPathUnescape(path)
	if err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	switch r.Method {
	case http.MethodGet:
		content, err := s.loadContent(r.Context(), s.db, id, r.URL.Query().Get("include_deleted") == "true")
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, content)
	case http.MethodPatch:
		var request protocol.PatchContentRequest
		if err := decodeJSON(r, &request, s.maxRequestSize); err != nil {
			writeError(w, http.StatusBadRequest, err)
			return
		}
		fillMutationID(r, &request.MutationID)
		content, idempotent, err := s.patchContent(r.Context(), id, request)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		_ = idempotent
		writeJSON(w, http.StatusOK, content)
	case http.MethodDelete:
		mutationID := r.URL.Query().Get("mutation_id")
		fillMutationID(r, &mutationID)
		deleted := true
		content, _, err := s.patchContent(r.Context(), id, protocol.PatchContentRequest{MutationID: mutationID, Deleted: &deleted})
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, content)
	default:
		methodNotAllowed(w, http.MethodGet, http.MethodPatch, http.MethodDelete)
	}
}

func (s *Server) handleStream(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		methodNotAllowed(w, http.MethodGet)
		return
	}
	offset, err := parseCursor(r.URL.Query().Get("cursor"))
	if err != nil {
		writeDomainError(w, err)
		return
	}
	result, err := s.stream(r.Context(), int(offset), parseLimit(r.URL.Query().Get("limit"), 50), r.URL.Query().Get("include_deleted") == "true")
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, result)
}

func (s *Server) handleSearch(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		methodNotAllowed(w, http.MethodGet)
		return
	}
	result, err := s.search(r.Context(), r.URL.Query().Get("q"), parseLimit(r.URL.Query().Get("limit"), 50))
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, result)
}

func (s *Server) handleTags(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		tags, err := s.listTags(r.Context())
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, encodeItems(tags))
	case http.MethodPost:
		var request protocol.CreateTagRequest
		if err := decodeJSON(r, &request, s.maxRequestSize); err != nil {
			writeError(w, http.StatusBadRequest, err)
			return
		}
		fillMutationID(r, &request.MutationID)
		tag, idempotent, err := s.createTag(r.Context(), request)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		status := http.StatusCreated
		if idempotent {
			status = http.StatusOK
		}
		writeJSON(w, status, tag)
	default:
		methodNotAllowed(w, http.MethodGet, http.MethodPost)
	}
}

func (s *Server) handleContainers(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		containers, err := s.listContainers(r.Context())
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, encodeItems(containers))
	case http.MethodPost:
		var request protocol.CreateContainerRequest
		if err := decodeJSON(r, &request, s.maxRequestSize); err != nil {
			writeError(w, http.StatusBadRequest, err)
			return
		}
		fillMutationID(r, &request.MutationID)
		container, idempotent, err := s.createContainer(r.Context(), request)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		status := http.StatusCreated
		if idempotent {
			status = http.StatusOK
		}
		writeJSON(w, status, container)
	default:
		methodNotAllowed(w, http.MethodGet, http.MethodPost)
	}
}

func (s *Server) handleSync(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		methodNotAllowed(w, http.MethodGet)
		return
	}
	cursor, err := parseCursor(r.URL.Query().Get("cursor"))
	if err != nil {
		writeDomainError(w, err)
		return
	}
	result, err := s.sync(r.Context(), cursor, parseLimit(r.URL.Query().Get("limit"), 100))
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, result)
}

func (s *Server) handleAttachments(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path != "/v1/attachments" {
		http.NotFound(w, r)
		return
	}
	if r.Method != http.MethodPost {
		methodNotAllowed(w, http.MethodPost)
		return
	}
	attachment, idempotent, err := s.createAttachment(r)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	status := http.StatusCreated
	if idempotent {
		status = http.StatusOK
	}
	writeJSON(w, status, attachment)
}

func (s *Server) handleAttachment(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		methodNotAllowed(w, http.MethodGet)
		return
	}
	id := strings.Trim(strings.TrimPrefix(r.URL.Path, "/v1/attachments/"), "/")
	if id == "" || strings.Contains(id, "/") {
		http.NotFound(w, r)
		return
	}
	var path, mimeType, filename string
	if err := s.db.QueryRowContext(r.Context(), `SELECT path, mime_type, filename FROM attachments WHERE id = ?`, id).Scan(&path, &mimeType, &filename); err != nil {
		if err == sql.ErrNoRows {
			writeDomainError(w, ErrNotFound)
			return
		}
		writeDomainError(w, err)
		return
	}
	w.Header().Set("Content-Type", mimeType)
	w.Header().Set("Content-Disposition", `inline; filename="`+safeHeaderFilename(filename)+`"`)
	http.ServeFile(w, r, path)
}

func (s *Server) createAttachment(r *http.Request) (protocol.Attachment, bool, error) {
	ctx := r.Context()
	if r.ContentLength > s.maxUploadSize && r.ContentLength > 0 {
		return protocol.Attachment{}, false, fmt.Errorf("%w: attachment exceeds %d bytes", ErrInvalid, s.maxUploadSize)
	}
	var mutationID, contentID, filename, mimeType string
	var reader io.Reader
	var closer io.Closer
	var expectedSize int64
	if strings.HasPrefix(strings.ToLower(r.Header.Get("Content-Type")), "multipart/") {
		if err := r.ParseMultipartForm(s.maxUploadSize); err != nil {
			return protocol.Attachment{}, false, fmt.Errorf("%w: parse multipart: %v", ErrInvalid, err)
		}
		mutationID = r.FormValue("mutation_id")
		contentID = r.FormValue("content_id")
		file, header, err := r.FormFile("file")
		if err != nil {
			// Accept the common `attachment` field as well.
			file, header, err = r.FormFile("attachment")
		}
		if err != nil {
			return protocol.Attachment{}, false, fmt.Errorf("%w: file is required", ErrInvalid)
		}
		reader, closer, filename, mimeType, expectedSize = file, file, header.Filename, header.Header.Get("Content-Type"), header.Size
	} else {
		var request struct {
			MutationID string `json:"mutation_id"`
			ContentID  string `json:"content_id"`
			Filename   string `json:"filename"`
			MimeType   string `json:"mime_type"`
			DataBase64 string `json:"data_base64"`
			Data       string `json:"data"`
		}
		if err := decodeJSON(r, &request, s.maxRequestSize); err != nil {
			return protocol.Attachment{}, false, err
		}
		mutationID, contentID, filename, mimeType = request.MutationID, request.ContentID, request.Filename, request.MimeType
		encoded := request.DataBase64
		if encoded == "" {
			encoded = request.Data
		}
		data, err := base64.StdEncoding.DecodeString(encoded)
		if err != nil {
			return protocol.Attachment{}, false, fmt.Errorf("%w: data_base64 is invalid", ErrInvalid)
		}
		reader = strings.NewReader(string(data))
		expectedSize = int64(len(data))
	}
	defer func() {
		if closer != nil {
			closer.Close()
		}
	}()
	fillMutationID(r, &mutationID)
	mutationID = strings.TrimSpace(mutationID)
	if mutationID == "" || strings.TrimSpace(filename) == "" {
		return protocol.Attachment{}, false, fmt.Errorf("%w: mutation_id and filename are required", ErrInvalid)
	}
	if existing, found, err := s.attachmentByMutation(ctx, mutationID); found || err != nil {
		return existing, found, err
	}
	filename = filepath.Base(filename)
	if mimeType == "" {
		mimeType = "application/octet-stream"
	}
	id := newID("att")
	tmp, err := os.CreateTemp(filepath.Join(s.dataDir, "attachments"), ".upload-*")
	if err != nil {
		return protocol.Attachment{}, false, err
	}
	tmpPath := tmp.Name()
	defer os.Remove(tmpPath)
	hash := sha256.New()
	written, copyErr := io.Copy(io.MultiWriter(tmp, hash), io.LimitReader(reader, s.maxUploadSize+1))
	if closeErr := tmp.Close(); copyErr == nil {
		copyErr = closeErr
	}
	if copyErr != nil {
		return protocol.Attachment{}, false, copyErr
	}
	if written > s.maxUploadSize {
		return protocol.Attachment{}, false, fmt.Errorf("%w: attachment exceeds %d bytes", ErrInvalid, s.maxUploadSize)
	}
	if expectedSize > s.maxUploadSize {
		return protocol.Attachment{}, false, fmt.Errorf("%w: attachment exceeds %d bytes", ErrInvalid, s.maxUploadSize)
	}
	path := filepath.Join(s.dataDir, "attachments", id+filepath.Ext(filename))
	if err := os.Rename(tmpPath, path); err != nil {
		return protocol.Attachment{}, false, err
	}
	now := nowUTC()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		os.Remove(path)
		return protocol.Attachment{}, false, err
	}
	defer tx.Rollback()
	var existingEntity, existingID string
	if err := tx.QueryRowContext(ctx, `SELECT entity, entity_id FROM mutations WHERE mutation_id = ?`, mutationID).Scan(&existingEntity, &existingID); err == nil {
		if existingEntity != "attachment" {
			os.Remove(path)
			return protocol.Attachment{}, false, ErrConflict
		}
		attachment, _, loadErr := s.attachmentByMutationQuery(ctx, tx, mutationID)
		os.Remove(path)
		return attachment, true, loadErr
	} else if err != sql.ErrNoRows {
		os.Remove(path)
		return protocol.Attachment{}, false, err
	}
	if contentID != "" {
		var exists int
		if err := tx.QueryRowContext(ctx, "SELECT COUNT(*) FROM contents WHERE id = ? AND deleted_at IS NULL", contentID).Scan(&exists); err != nil {
			os.Remove(path)
			return protocol.Attachment{}, false, err
		}
		if exists == 0 {
			os.Remove(path)
			return protocol.Attachment{}, false, ErrNotFound
		}
	}
	digest := hex.EncodeToString(hash.Sum(nil))
	if _, err := tx.ExecContext(ctx, `INSERT INTO attachments(id, content_id, filename, mime_type, size, sha256, path, created_at) VALUES (?, NULLIF(?, ''), ?, ?, ?, ?, ?, ?)`, id, contentID, filename, mimeType, written, digest, path, formatTime(now)); err != nil {
		os.Remove(path)
		return protocol.Attachment{}, false, err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO mutations(mutation_id, entity, entity_id, operation, revision, created_at) VALUES (?, 'attachment', ?, 'create', 1, ?)`, mutationID, id, formatTime(now)); err != nil {
		os.Remove(path)
		return protocol.Attachment{}, false, err
	}
	attachment := protocol.Attachment{ID: id, ContentID: contentID, Filename: filename, MimeType: mimeType, Size: written, SHA256: digest, URL: "/v1/attachments/" + id, CreatedAt: now}
	payload, _ := json.Marshal(attachment)
	if _, err := tx.ExecContext(ctx, `INSERT INTO changes(entity, entity_id, operation, revision, mutation_id, payload_json, created_at) VALUES ('attachment', ?, 'create', 1, ?, ?, ?)`, id, mutationID, string(payload), formatTime(now)); err != nil {
		os.Remove(path)
		return protocol.Attachment{}, false, err
	}
	if err := tx.Commit(); err != nil {
		os.Remove(path)
		return protocol.Attachment{}, false, err
	}
	return attachment, false, nil
}

func (s *Server) attachmentByMutation(ctx context.Context, mutationID string) (protocol.Attachment, bool, error) {
	return s.attachmentByMutationQuery(ctx, s.db, mutationID)
}

func (s *Server) attachmentByMutationQuery(ctx context.Context, q queryer, mutationID string) (protocol.Attachment, bool, error) {
	var id string
	var entity string
	if err := q.QueryRowContext(ctx, `SELECT entity, entity_id FROM mutations WHERE mutation_id = ?`, mutationID).Scan(&entity, &id); err != nil {
		if err == sql.ErrNoRows {
			return protocol.Attachment{}, false, nil
		}
		return protocol.Attachment{}, false, err
	}
	if entity != "attachment" {
		return protocol.Attachment{}, true, ErrConflict
	}
	var attachment protocol.Attachment
	var created string
	if err := q.QueryRowContext(ctx, `SELECT id, COALESCE(content_id, ''), filename, mime_type, size, sha256, created_at FROM attachments WHERE id = ?`, id).Scan(&attachment.ID, &attachment.ContentID, &attachment.Filename, &attachment.MimeType, &attachment.Size, &attachment.SHA256, &created); err != nil {
		return attachment, true, err
	}
	attachment.URL = "/v1/attachments/" + id
	attachment.CreatedAt, _ = parseTime(created)
	return attachment, true, nil
}

func decodeJSON(r *http.Request, target any, maxSize int64) error {
	data, err := io.ReadAll(r.Body)
	if err != nil {
		return fmt.Errorf("%w: read request body: %v", ErrInvalid, err)
	}
	if maxSize > 0 && int64(len(data)) > maxSize {
		return fmt.Errorf("%w: request body exceeds %d bytes", ErrInvalid, maxSize)
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.UseNumber()
	if err := decoder.Decode(target); err != nil {
		if errors.Is(err, io.EOF) {
			return fmt.Errorf("%w: request body is required", ErrInvalid)
		}
		return fmt.Errorf("%w: invalid JSON: %v", ErrInvalid, err)
	}
	var extra any
	if err := decoder.Decode(&extra); err != io.EOF {
		return fmt.Errorf("%w: request body must contain one JSON value", ErrInvalid)
	}
	return nil
}

func fillMutationID(r *http.Request, target *string) {
	if strings.TrimSpace(*target) == "" {
		*target = r.Header.Get("X-Mutation-ID")
	}
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

func writeError(w http.ResponseWriter, status int, err error) {
	writeErrorCode(w, status, err, errorCode(err))
}

func writeErrorCode(w http.ResponseWriter, status int, err error, code string) {
	message := err.Error()
	if errors.Is(err, ErrInvalid) {
		message = strings.TrimSpace(strings.TrimPrefix(message, ErrInvalid.Error()+":"))
	}
	if errors.Is(err, ErrUnauthorized) {
		message = "authentication required"
	}
	writeJSON(w, status, protocol.ErrorResponse{Error: message, Code: code, Message: message, RequestID: w.Header().Get("X-Request-ID")})
}

func errorCode(err error) string {
	switch {
	case errors.Is(err, ErrInvalid):
		return "invalid_request"
	case errors.Is(err, ErrNotFound):
		return "not_found"
	case errors.Is(err, ErrConflict):
		return "conflict"
	case errors.Is(err, ErrUnauthorized):
		return "unauthorized"
	default:
		return "internal_error"
	}
}

func writeDomainError(w http.ResponseWriter, err error) {
	status := http.StatusInternalServerError
	switch {
	case errors.Is(err, ErrInvalid):
		status = http.StatusBadRequest
	case errors.Is(err, ErrUnauthorized):
		status = http.StatusUnauthorized
	case errors.Is(err, ErrNotFound):
		status = http.StatusNotFound
	case errors.Is(err, ErrConflict):
		status = http.StatusConflict
	case errors.Is(err, os.ErrNotExist):
		status = http.StatusNotFound
	}
	writeError(w, status, err)
}

func methodNotAllowed(w http.ResponseWriter, methods ...string) {
	w.Header().Set("Allow", strings.Join(methods, ", "))
	writeErrorCode(w, http.StatusMethodNotAllowed, errors.New("method not allowed"), "method_not_allowed")
}

func urlPathUnescape(value string) (string, error) {
	result, err := url.PathUnescape(value)
	if err != nil {
		return "", fmt.Errorf("%w: invalid path", ErrInvalid)
	}
	return result, nil
}

func safeHeaderFilename(value string) string {
	value = strings.NewReplacer("\"", "", "\r", "", "\n", "").Replace(filepath.Base(value))
	if value == "" || value == "." {
		return "attachment"
	}
	return value
}
