// Package protocol contains the wire types shared by the quiet server and CLI.
package protocol

import (
	"encoding/json"
	"time"
)

// Content is the canonical representation of a saved output.
type Content struct {
	ID          string          `json:"id"`
	Kind        string          `json:"kind"`
	PlainText   string          `json:"plain_text"`
	Body        json.RawMessage `json:"body,omitempty"`
	Markdown    string          `json:"markdown,omitempty"`
	Revision    int64           `json:"revision"`
	MutationID  string          `json:"mutation_id,omitempty"`
	CreatedAt   time.Time       `json:"created_at"`
	UpdatedAt   time.Time       `json:"updated_at"`
	DeletedAt   *time.Time      `json:"deleted_at,omitempty"`
	Tags        []Tag           `json:"tags,omitempty"`
	Containers  []Container     `json:"containers,omitempty"`
	Attachments []Attachment    `json:"attachments,omitempty"`
}

type Tag struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	ParentID  *string   `json:"parent_id,omitempty"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

type Container struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	ParentID  *string   `json:"parent_id,omitempty"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

type Attachment struct {
	ID        string    `json:"id"`
	ContentID string    `json:"content_id,omitempty"`
	Filename  string    `json:"filename"`
	MimeType  string    `json:"mime_type"`
	Size      int64     `json:"size"`
	SHA256    string    `json:"sha256"`
	URL       string    `json:"url,omitempty"`
	CreatedAt time.Time `json:"created_at"`
}

type CreateContentRequest struct {
	MutationID   string          `json:"mutation_id"`
	Kind         string          `json:"kind,omitempty"`
	PlainText    string          `json:"plain_text,omitempty"`
	Body         json.RawMessage `json:"body,omitempty"`
	Markdown     string          `json:"markdown,omitempty"`
	TagNames     []string        `json:"tags,omitempty"`
	ContainerIDs []string        `json:"container_ids,omitempty"`
}

type PatchContentRequest struct {
	MutationID   string           `json:"mutation_id"`
	Kind         *string          `json:"kind,omitempty"`
	PlainText    *string          `json:"plain_text,omitempty"`
	Body         *json.RawMessage `json:"body,omitempty"`
	Markdown     *string          `json:"markdown,omitempty"`
	TagNames     *[]string        `json:"tags,omitempty"`
	ContainerIDs *[]string        `json:"container_ids,omitempty"`
	Deleted      *bool            `json:"deleted,omitempty"`
}

type StreamResponse struct {
	Items      []Content `json:"items"`
	NextCursor string    `json:"next_cursor,omitempty"`
	HasMore    bool      `json:"has_more,omitempty"`
}

type SearchResponse struct {
	Query string    `json:"query"`
	Items []Content `json:"items"`
}

type Change struct {
	Cursor     int64           `json:"cursor"`
	Entity     string          `json:"entity"`
	EntityID   string          `json:"entity_id"`
	Operation  string          `json:"operation"`
	Revision   int64           `json:"revision,omitempty"`
	MutationID string          `json:"mutation_id"`
	CreatedAt  time.Time       `json:"created_at"`
	Content    *Content        `json:"content,omitempty"`
	Payload    json.RawMessage `json:"payload,omitempty"`
}

type SyncResponse struct {
	Changes    []Change `json:"changes"`
	NextCursor string   `json:"next_cursor"`
	HasMore    bool     `json:"has_more"`
}

type CreateTagRequest struct {
	MutationID string  `json:"mutation_id"`
	Name       string  `json:"name"`
	ParentID   *string `json:"parent_id,omitempty"`
}

type CreateContainerRequest struct {
	MutationID string  `json:"mutation_id"`
	Name       string  `json:"name"`
	ParentID   *string `json:"parent_id,omitempty"`
}

type ErrorResponse struct {
	Error     string `json:"error"`
	Code      string `json:"code,omitempty"`
	Message   string `json:"message,omitempty"`
	RequestID string `json:"request_id,omitempty"`
}
