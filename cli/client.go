// Package cli implements the small HTTP client shared by quiet command-line
// commands and future agent integrations. It deliberately talks to the API;
// it never opens the SQLite file directly.
package cli

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"

	"github.com/abcdlsj/quiet/protocol"
)

type Client struct {
	BaseURL    string
	Token      string
	HTTPClient *http.Client
}

func NewClient(baseURL string) *Client {
	return &Client{BaseURL: strings.TrimRight(baseURL, "/"), HTTPClient: http.DefaultClient}
}

func (c *Client) request(ctx context.Context, method, path string, input, output any, mutationID string) error {
	var body io.Reader
	if input != nil {
		encoded, err := json.Marshal(input)
		if err != nil {
			return err
		}
		body = bytes.NewReader(encoded)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.BaseURL+path, body)
	if err != nil {
		return err
	}
	if input != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if mutationID != "" {
		req.Header.Set("X-Mutation-ID", mutationID)
	}
	if strings.TrimSpace(c.Token) != "" {
		req.Header.Set("Authorization", "Bearer "+strings.TrimSpace(c.Token))
	}
	client := c.HTTPClient
	if client == nil {
		client = http.DefaultClient
	}
	response, err := client.Do(req)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		var apiError protocol.ErrorResponse
		if json.NewDecoder(response.Body).Decode(&apiError) == nil && apiError.Error != "" {
			return fmt.Errorf("server: %s: %s", response.Status, apiError.Error)
		}
		return fmt.Errorf("server: %s", response.Status)
	}
	if output == nil {
		return nil
	}
	return json.NewDecoder(response.Body).Decode(output)
}

func (c *Client) CreateContent(ctx context.Context, request protocol.CreateContentRequest) (protocol.Content, error) {
	var content protocol.Content
	err := c.request(ctx, http.MethodPost, "/v1/contents", request, &content, request.MutationID)
	return content, err
}

func (c *Client) GetContent(ctx context.Context, id string) (protocol.Content, error) {
	var content protocol.Content
	err := c.request(ctx, http.MethodGet, "/v1/contents/"+url.PathEscape(id), nil, &content, "")
	return content, err
}

func (c *Client) Stream(ctx context.Context, limit int) (protocol.StreamResponse, error) {
	return c.StreamCursor(ctx, "", limit)
}

func (c *Client) StreamCursor(ctx context.Context, cursor string, limit int) (protocol.StreamResponse, error) {
	var result protocol.StreamResponse
	path := "/v1/stream"
	if cursor != "" {
		path += "?cursor=" + url.QueryEscape(cursor)
	}
	if limit > 0 {
		separator := "?"
		if strings.Contains(path, "?") {
			separator = "&"
		}
		path += separator + "limit=" + fmt.Sprint(limit)
	}
	err := c.request(ctx, http.MethodGet, path, nil, &result, "")
	return result, err
}

func (c *Client) PatchContent(ctx context.Context, id string, request protocol.PatchContentRequest) (protocol.Content, error) {
	var content protocol.Content
	err := c.request(ctx, http.MethodPatch, "/v1/contents/"+url.PathEscape(id), request, &content, request.MutationID)
	return content, err
}

func (c *Client) Search(ctx context.Context, query string, limit int) (protocol.SearchResponse, error) {
	var result protocol.SearchResponse
	path := "/v1/search?q=" + url.QueryEscape(query)
	if limit > 0 {
		path += "&limit=" + fmt.Sprint(limit)
	}
	err := c.request(ctx, http.MethodGet, path, nil, &result, "")
	return result, err
}

func (c *Client) Tags(ctx context.Context) ([]protocol.Tag, error) {
	var result struct {
		Items []protocol.Tag `json:"items"`
	}
	err := c.request(ctx, http.MethodGet, "/v1/tags", nil, &result, "")
	return result.Items, err
}

func (c *Client) Containers(ctx context.Context) ([]protocol.Container, error) {
	var result struct {
		Items []protocol.Container `json:"items"`
	}
	err := c.request(ctx, http.MethodGet, "/v1/containers", nil, &result, "")
	return result.Items, err
}

func (c *Client) CreateTag(ctx context.Context, request protocol.CreateTagRequest) (protocol.Tag, error) {
	var result protocol.Tag
	err := c.request(ctx, http.MethodPost, "/v1/tags", request, &result, request.MutationID)
	return result, err
}

func (c *Client) CreateContainer(ctx context.Context, request protocol.CreateContainerRequest) (protocol.Container, error) {
	var result protocol.Container
	err := c.request(ctx, http.MethodPost, "/v1/containers", request, &result, request.MutationID)
	return result, err
}

func (c *Client) Sync(ctx context.Context, cursor string, limit int) (protocol.SyncResponse, error) {
	var result protocol.SyncResponse
	path := "/v1/sync?cursor=" + url.QueryEscape(cursor)
	if limit > 0 {
		path += "&limit=" + fmt.Sprint(limit)
	}
	err := c.request(ctx, http.MethodGet, path, nil, &result, "")
	return result, err
}
