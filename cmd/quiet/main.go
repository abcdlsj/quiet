package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"strings"

	"github.com/abcdlsj/quiet/cli"
	"github.com/abcdlsj/quiet/protocol"
)

func main() {
	global := flag.NewFlagSet("quiet", flag.ContinueOnError)
	global.SetOutput(os.Stderr)
	serverURL := global.String("server", envOr("QUIET_SERVER", "http://127.0.0.1:8080"), "quiet server URL")
	token := global.String("token", envOr("QUIET_TOKEN", ""), "Bearer token (optional)")
	if err := global.Parse(os.Args[1:]); err != nil {
		os.Exit(2)
	}
	args := global.Args()
	if len(args) == 0 {
		usage()
		os.Exit(2)
	}
	client := cli.NewClient(*serverURL)
	client.Token = *token
	ctx := context.Background()
	var err error
	switch args[0] {
	case "add", "write":
		text := strings.TrimSpace(strings.Join(args[1:], " "))
		if text == "" {
			err = fmt.Errorf("add requires text")
			break
		}
		var content protocol.Content
		content, err = client.CreateContent(ctx, protocol.CreateContentRequest{MutationID: newMutationID(), PlainText: text})
		if err == nil {
			err = printJSON(content)
		}
	case "list", "stream":
		var result protocol.StreamResponse
		result, err = client.Stream(ctx, 0)
		if err == nil {
			err = printJSON(result.Items)
		}
	case "get":
		if len(args) != 2 {
			err = fmt.Errorf("get requires content id")
			break
		}
		var content protocol.Content
		content, err = client.GetContent(ctx, args[1])
		if err == nil {
			err = printJSON(content)
		}
	case "search":
		query := strings.TrimSpace(strings.Join(args[1:], " "))
		if query == "" {
			err = fmt.Errorf("search requires a query")
			break
		}
		var result protocol.SearchResponse
		result, err = client.Search(ctx, query, 0)
		if err == nil {
			err = printJSON(result.Items)
		}
	case "tags":
		var tags []protocol.Tag
		tags, err = client.Tags(ctx)
		if err == nil {
			err = printJSON(tags)
		}
	case "tag":
		if len(args) != 2 && len(args) != 3 {
			err = fmt.Errorf("tag requires a name, or content id and name")
			break
		}
		if len(args) == 2 {
			var tag protocol.Tag
			tag, err = client.CreateTag(ctx, protocol.CreateTagRequest{MutationID: newMutationID(), Name: args[1]})
			if err == nil {
				err = printJSON(tag)
			}
			break
		}
		var content protocol.Content
		content, err = client.GetContent(ctx, args[1])
		if err == nil {
			names := make([]string, 0, len(content.Tags)+1)
			for _, tag := range content.Tags {
				names = append(names, tag.Name)
			}
			names = append(names, args[2])
			content, err = client.PatchContent(ctx, content.ID, protocol.PatchContentRequest{MutationID: newMutationID(), TagNames: &names})
		}
		if err == nil {
			err = printJSON(content)
		}
	case "containers":
		var containers []protocol.Container
		containers, err = client.Containers(ctx)
		if err == nil {
			err = printJSON(containers)
		}
	case "container":
		if len(args) != 2 && len(args) != 3 {
			err = fmt.Errorf("container requires a name, or content id and name")
			break
		}
		if len(args) == 2 {
			var container protocol.Container
			container, err = client.CreateContainer(ctx, protocol.CreateContainerRequest{MutationID: newMutationID(), Name: args[1]})
			if err == nil {
				err = printJSON(container)
			}
			break
		}
		var content protocol.Content
		content, err = client.GetContent(ctx, args[1])
		if err == nil {
			ids := make([]string, 0, len(content.Containers)+1)
			for _, container := range content.Containers {
				ids = append(ids, container.ID)
			}
			var container protocol.Container
			container, err = client.CreateContainer(ctx, protocol.CreateContainerRequest{MutationID: newMutationID(), Name: args[2]})
			if err == nil {
				ids = append(ids, container.ID)
				content, err = client.PatchContent(ctx, content.ID, protocol.PatchContentRequest{MutationID: newMutationID(), ContainerIDs: &ids})
			}
		}
		if err == nil {
			err = printJSON(content)
		}
	case "export":
		cursor := ""
		for {
			var result protocol.StreamResponse
			result, err = client.StreamCursor(ctx, cursor, 100)
			if err != nil {
				break
			}
			for _, content := range result.Items {
				if printErr := printJSONLine(content); printErr != nil {
					err = printErr
					break
				}
			}
			if err != nil || !result.HasMore || result.NextCursor == "" {
				break
			}
			cursor = result.NextCursor
		}
	case "sync":
		cursor := "0"
		if len(args) > 1 {
			cursor = args[1]
		}
		var result protocol.SyncResponse
		result, err = client.Sync(ctx, cursor, 0)
		if err == nil {
			err = printJSON(result)
		}
	default:
		err = fmt.Errorf("unknown command %q", args[0])
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "quiet:", err)
		os.Exit(1)
	}
}

func usage() {
	fmt.Fprintln(os.Stderr, "usage: quiet [--server URL] add|list|get|search|tags|tag|containers|container|sync ...")
}

func printJSON(value any) error {
	encoder := json.NewEncoder(os.Stdout)
	encoder.SetIndent("", "  ")
	return encoder.Encode(value)
}

func newMutationID() string {
	var random [8]byte
	if _, err := rand.Read(random[:]); err == nil {
		return "cli-" + hex.EncodeToString(random[:])
	}
	return fmt.Sprintf("cli-%d", os.Getpid())
}

func printJSONLine(value any) error {
	return json.NewEncoder(os.Stdout).Encode(value)
}

func envOr(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}
