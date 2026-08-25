package server_test

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/textproto"
	"os"
	"path/filepath"
	"testing"

	"github.com/abcdlsj/quiet/protocol"
	"github.com/abcdlsj/quiet/server"
)

func newTestServer(t *testing.T) (*server.Server, *httptest.Server) {
	t.Helper()
	quiet, err := server.New(context.Background(), server.Config{DataDir: t.TempDir(), DBPath: filepath.Join(t.TempDir(), "quiet.sqlite")})
	if err != nil {
		t.Fatal(err)
	}
	httpServer := httptest.NewServer(quiet.Handler())
	t.Cleanup(func() {
		httpServer.Close()
		quiet.Close()
	})
	return quiet, httpServer
}

func doJSON(t *testing.T, client *http.Client, method, url string, input any, output any) int {
	t.Helper()
	var body io.Reader
	if input != nil {
		encoded, err := json.Marshal(input)
		if err != nil {
			t.Fatal(err)
		}
		body = bytes.NewReader(encoded)
	}
	request, err := http.NewRequest(method, url, body)
	if err != nil {
		t.Fatal(err)
	}
	if input != nil {
		request.Header.Set("Content-Type", "application/json")
	}
	response, err := client.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	if output != nil {
		if err := json.NewDecoder(response.Body).Decode(output); err != nil {
			t.Fatal(err)
		}
	}
	return response.StatusCode
}

func TestContentRevisionSearchAndSync(t *testing.T) {
	_, httpServer := newTestServer(t)
	client := httpServer.Client()
	var content protocol.Content
	status := doJSON(t, client, http.MethodPost, httpServer.URL+"/v1/contents", protocol.CreateContentRequest{
		MutationID: "create-1",
		PlainText:  "hello quiet",
		TagNames:   []string{"随笔"},
	}, &content)
	if status != http.StatusCreated || content.ID == "" || content.Revision != 1 || len(content.Tags) != 1 {
		t.Fatalf("create = status %d content %#v", status, content)
	}
	var retry protocol.Content
	if status := doJSON(t, client, http.MethodPost, httpServer.URL+"/v1/contents", protocol.CreateContentRequest{MutationID: "create-1", PlainText: "different"}, &retry); status != http.StatusOK || retry.ID != content.ID || retry.PlainText != content.PlainText {
		t.Fatalf("idempotent create = status %d content %#v", status, retry)
	}
	var patched protocol.Content
	if status := doJSON(t, client, http.MethodPatch, httpServer.URL+"/v1/contents/"+content.ID, protocol.PatchContentRequest{MutationID: "patch-1", PlainText: stringPtr("updated quiet")}, &patched); status != http.StatusOK || patched.Revision != 2 || patched.PlainText != "updated quiet" {
		t.Fatalf("patch = status %d content %#v", status, patched)
	}
	var search protocol.SearchResponse
	if status := doJSON(t, client, http.MethodGet, httpServer.URL+"/v1/search?q=updated", nil, &search); status != http.StatusOK || len(search.Items) != 1 {
		t.Fatalf("search = status %d response %#v", status, search)
	}
	var sync protocol.SyncResponse
	if status := doJSON(t, client, http.MethodGet, httpServer.URL+"/v1/sync?cursor=0", nil, &sync); status != http.StatusOK || len(sync.Changes) != 2 || sync.NextCursor == "" {
		t.Fatalf("sync = status %d response %#v", status, sync)
	}
	var deleted protocol.Content
	if status := doJSON(t, client, http.MethodDelete, httpServer.URL+"/v1/contents/"+content.ID+"?mutation_id=delete-1", nil, &deleted); status != http.StatusOK || deleted.DeletedAt == nil {
		t.Fatalf("delete = status %d content %#v", status, deleted)
	}
	search = protocol.SearchResponse{}
	if status := doJSON(t, client, http.MethodGet, httpServer.URL+"/v1/search?q=updated", nil, &search); status != http.StatusOK || len(search.Items) != 0 {
		t.Fatalf("deleted search = status %d response %#v", status, search)
	}
}

func TestTaskListBodyProjection(t *testing.T) {
	_, httpServer := newTestServer(t)
	var content protocol.Content
	body := json.RawMessage(`{"type":"doc","content":[{"type":"task_list","content":[{"type":"task_item","attrs":{"checked":false},"content":[{"type":"paragraph","content":[{"type":"text","text":"first"}]}]},{"type":"task_item","attrs":{"checked":true},"content":[{"type":"paragraph","content":[{"type":"text","text":"done"}]}]}]}]}`)
	status := doJSON(t, httpServer.Client(), http.MethodPost, httpServer.URL+"/v1/contents", protocol.CreateContentRequest{
		MutationID: "task-list-1",
		Body:       body,
	}, &content)
	if status != http.StatusCreated || content.PlainText != "first\ndone" || len(content.Body) == 0 {
		t.Fatalf("task list = status %d content %#v", status, content)
	}
}

func TestTableBodyProjection(t *testing.T) {
	_, httpServer := newTestServer(t)
	var content protocol.Content
	body := json.RawMessage(`{"type":"doc","content":[{"type":"table","attrs":{"id":"table-1","hasHeader":true},"content":[{"type":"table_row","content":[{"type":"table_header","content":[{"type":"paragraph","content":[{"type":"text","text":"name"}]}]},{"type":"table_header","content":[{"type":"paragraph","content":[{"type":"text","text":"status"}]}]}]},{"type":"table_row","content":[{"type":"table_cell","content":[{"type":"paragraph","content":[{"type":"text","text":"quiet"}]}]},{"type":"table_cell","content":[{"type":"paragraph","content":[{"type":"text","text":"ready"}]}]}]}]}]}`)
	status := doJSON(t, httpServer.Client(), http.MethodPost, httpServer.URL+"/v1/contents", protocol.CreateContentRequest{
		MutationID: "table-1",
		Body:       body,
	}, &content)
	if status != http.StatusCreated || content.PlainText != "name\tstatus\nquiet\tready" || len(content.Body) == 0 {
		t.Fatalf("table = status %d content %#v", status, content)
	}
}

func TestAttachmentJSONRoundTrip(t *testing.T) {
	_, httpServer := newTestServer(t)
	var attachment protocol.Attachment
	status := doJSON(t, httpServer.Client(), http.MethodPost, httpServer.URL+"/v1/attachments", map[string]any{
		"mutation_id": "attachment-1",
		"filename":    "hello.txt",
		"mime_type":   "text/plain",
		"data_base64": base64.StdEncoding.EncodeToString([]byte("hello")),
	}, &attachment)
	if status != http.StatusCreated || attachment.Size != 5 || attachment.SHA256 == "" {
		t.Fatalf("attachment = status %d %#v", status, attachment)
	}
	var retry protocol.Attachment
	if status := doJSON(t, httpServer.Client(), http.MethodPost, httpServer.URL+"/v1/attachments", map[string]any{
		"mutation_id": "attachment-1",
		"filename":    "different.txt",
		"data_base64": base64.StdEncoding.EncodeToString([]byte("different")),
	}, &retry); status != http.StatusOK || retry.ID != attachment.ID {
		t.Fatalf("attachment retry = status %d %#v", status, retry)
	}
	request, err := http.NewRequest(http.MethodGet, httpServer.URL+attachment.URL, nil)
	if err != nil {
		t.Fatal(err)
	}
	response, err := httpServer.Client().Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	data, _ := io.ReadAll(response.Body)
	if response.StatusCode != http.StatusOK || string(data) != "hello" {
		t.Fatalf("download = status %d data %q", response.StatusCode, data)
	}
}

func TestFTSSearchChineseProjection(t *testing.T) {
	_, httpServer := newTestServer(t)
	var content protocol.Content
	if status := doJSON(t, httpServer.Client(), http.MethodPost, httpServer.URL+"/v1/contents", protocol.CreateContentRequest{MutationID: "chinese-1", PlainText: "海边的风很大"}, &content); status != http.StatusCreated {
		t.Fatalf("create = status %d", status)
	}
	var result protocol.SearchResponse
	if status := doJSON(t, httpServer.Client(), http.MethodGet, httpServer.URL+"/v1/search?q=海边", nil, &result); status != http.StatusOK || len(result.Items) != 1 {
		t.Fatalf("search = status %d response %#v", status, result)
	}
}

func TestAttachmentMultipart(t *testing.T) {
	_, httpServer := newTestServer(t)
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	_ = writer.WriteField("mutation_id", "multipart-1")
	part, err := writer.CreateFormFile("file", "photo.txt")
	if err != nil {
		t.Fatal(err)
	}
	_, _ = part.Write([]byte("multipart hello"))
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	request, err := http.NewRequest(http.MethodPost, httpServer.URL+"/v1/attachments", &body)
	if err != nil {
		t.Fatal(err)
	}
	request.Header.Set("Content-Type", writer.FormDataContentType())
	response, err := httpServer.Client().Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusCreated {
		data, _ := io.ReadAll(response.Body)
		t.Fatalf("multipart status %d body %s", response.StatusCode, data)
	}
}

func TestAttachmentLinkedFromImageBody(t *testing.T) {
	_, httpServer := newTestServer(t)
	var upload bytes.Buffer
	writer := multipart.NewWriter(&upload)
	if err := writer.WriteField("mutation_id", "linked-attachment"); err != nil {
		t.Fatal(err)
	}
	header := make(textproto.MIMEHeader)
	header.Set("Content-Disposition", `form-data; name="file"; filename="pixel.png"`)
	header.Set("Content-Type", "image/png")
	part, err := writer.CreatePart(header)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := part.Write([]byte("pixel")); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	request, err := http.NewRequest(http.MethodPost, httpServer.URL+"/v1/attachments", &upload)
	if err != nil {
		t.Fatal(err)
	}
	request.Header.Set("Content-Type", writer.FormDataContentType())
	response, err := httpServer.Client().Do(request)
	if err != nil {
		t.Fatal(err)
	}
	var attachment protocol.Attachment
	if err := json.NewDecoder(response.Body).Decode(&attachment); err != nil {
		response.Body.Close()
		t.Fatal(err)
	}
	response.Body.Close()
	if response.StatusCode != http.StatusCreated || attachment.ID == "" || attachment.ContentID != "" {
		t.Fatalf("upload = status %d attachment %#v", response.StatusCode, attachment)
	}

	body := json.RawMessage(`{"type":"doc","content":[{"type":"paragraph","content":[{"type":"image","attrs":{"id":"` + attachment.ID + `","src":"` + attachment.URL + `","alt":"pixel.png"}}]}]}`)
	var content protocol.Content
	status := doJSON(t, httpServer.Client(), http.MethodPost, httpServer.URL+"/v1/contents", protocol.CreateContentRequest{
		MutationID: "linked-content",
		Body:       body,
	}, &content)
	if status != http.StatusCreated || len(content.Attachments) != 1 || content.Attachments[0].ID != attachment.ID || content.Attachments[0].ContentID != content.ID {
		t.Fatalf("create with image = status %d content %#v", status, content)
	}

	var loaded protocol.Content
	status = doJSON(t, httpServer.Client(), http.MethodGet, httpServer.URL+"/v1/contents/"+content.ID, nil, &loaded)
	if status != http.StatusOK || len(loaded.Attachments) != 1 || loaded.Attachments[0].ContentID != content.ID {
		t.Fatalf("loaded image attachment = status %d content %#v", status, loaded)
	}
}

func TestMigrationPersistsContents(t *testing.T) {
	dataDir := t.TempDir()
	dbPath := filepath.Join(dataDir, "quiet.sqlite")
	quiet, err := server.New(context.Background(), server.Config{DataDir: dataDir, DBPath: dbPath})
	if err != nil {
		t.Fatal(err)
	}
	httpServer := httptest.NewServer(quiet.Handler())
	var created protocol.Content
	if status := doJSON(t, httpServer.Client(), http.MethodPost, httpServer.URL+"/v1/contents", protocol.CreateContentRequest{MutationID: "persist-1", PlainText: "persists"}, &created); status != http.StatusCreated {
		t.Fatalf("create = %d", status)
	}
	httpServer.Close()
	quiet.Close()

	reopened, err := server.New(context.Background(), server.Config{DataDir: dataDir, DBPath: dbPath})
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	checkServer := httptest.NewServer(reopened.Handler())
	defer checkServer.Close()
	var loaded protocol.Content
	if status := doJSON(t, checkServer.Client(), http.MethodGet, checkServer.URL+"/v1/contents/"+created.ID, nil, &loaded); status != http.StatusOK || loaded.PlainText != "persists" {
		t.Fatalf("loaded = status %d content %#v", status, loaded)
	}
}

func TestOptionalBearerAuthenticationAndRequestID(t *testing.T) {
	quiet, err := server.New(context.Background(), server.Config{DataDir: t.TempDir(), DBPath: filepath.Join(t.TempDir(), "quiet.sqlite"), AuthToken: "test-token"})
	if err != nil {
		t.Fatal(err)
	}
	defer quiet.Close()
	httpServer := httptest.NewServer(quiet.Handler())
	defer httpServer.Close()

	response, err := httpServer.Client().Get(httpServer.URL + "/healthz")
	if err != nil {
		t.Fatal(err)
	}
	if response.StatusCode != http.StatusOK || response.Header.Get("X-Request-ID") == "" {
		t.Fatalf("health = status %d request_id %q", response.StatusCode, response.Header.Get("X-Request-ID"))
	}
	response.Body.Close()

	response, err = httpServer.Client().Get(httpServer.URL + "/v1/stream")
	if err != nil {
		t.Fatal(err)
	}
	var denied protocol.ErrorResponse
	if decodeErr := json.NewDecoder(response.Body).Decode(&denied); decodeErr != nil {
		t.Fatal(decodeErr)
	}
	response.Body.Close()
	if response.StatusCode != http.StatusUnauthorized || denied.Code != "unauthorized" || denied.RequestID == "" {
		t.Fatalf("denied = status %d response %#v", response.StatusCode, denied)
	}

	request, err := http.NewRequest(http.MethodGet, httpServer.URL+"/v1/stream", nil)
	if err != nil {
		t.Fatal(err)
	}
	request.Header.Set("Authorization", "Bearer test-token")
	response, err = httpServer.Client().Do(request)
	if err != nil {
		t.Fatal(err)
	}
	response.Body.Close()
	if response.StatusCode != http.StatusOK {
		t.Fatalf("authorized status = %d", response.StatusCode)
	}
}

func TestBackupContainsDatabaseProjectionsAndAttachments(t *testing.T) {
	quiet, httpServer := newTestServer(t)
	var content protocol.Content
	if status := doJSON(t, httpServer.Client(), http.MethodPost, httpServer.URL+"/v1/contents", protocol.CreateContentRequest{MutationID: "backup-content", PlainText: "backup me", Markdown: "# backup me"}, &content); status != http.StatusCreated {
		t.Fatalf("create = %d", status)
	}
	var attachment protocol.Attachment
	if status := doJSON(t, httpServer.Client(), http.MethodPost, httpServer.URL+"/v1/attachments", map[string]any{
		"mutation_id": "backup-attachment",
		"filename":    "backup.txt",
		"data_base64": base64.StdEncoding.EncodeToString([]byte("backup")),
	}, &attachment); status != http.StatusCreated {
		t.Fatalf("attachment = %d", status)
	}
	destination := filepath.Join(t.TempDir(), "snapshot")
	summary, err := quiet.Backup(context.Background(), destination)
	if err != nil {
		t.Fatal(err)
	}
	if summary.Contents != 1 || summary.AttachmentN != 1 {
		t.Fatalf("summary = %#v", summary)
	}
	for _, path := range []string{
		filepath.Join(destination, "database.sqlite"),
		filepath.Join(destination, "contents.jsonl"),
		filepath.Join(destination, "manifest.json"),
		filepath.Join(destination, "markdown", content.ID+".md"),
		filepath.Join(destination, "attachments", "att-"+attachment.ID[len("att-"):]+".txt"),
	} {
		if _, err := os.Stat(path); err != nil {
			t.Fatalf("backup file %s: %v", path, err)
		}
	}
}

func stringPtr(value string) *string { return &value }
