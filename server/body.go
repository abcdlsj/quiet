package server

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strings"
)

// prepareBody accepts ProseMirror JSON, plain strings, or no body at all. It
// stores a normalized document and always returns a searchable text projection.
func prepareBody(raw json.RawMessage, explicitPlainText, explicitMarkdown string) (json.RawMessage, string, string, error) {
	var value any
	if len(bytes.TrimSpace(raw)) == 0 || bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
		value = map[string]any{"type": "doc", "content": []any{}}
		if explicitPlainText != "" || explicitMarkdown != "" {
			text := explicitPlainText
			if text == "" {
				text = markdownToPlain(explicitMarkdown)
			}
			value = documentForText(text)
		}
	} else {
		decoder := json.NewDecoder(bytes.NewReader(raw))
		if err := decoder.Decode(&value); err != nil {
			// A body sent as a bare JSON string is a convenient CLI/API shorthand.
			var text string
			if stringValueErr := json.Unmarshal(raw, &text); stringValueErr != nil {
				return nil, "", "", fmt.Errorf("%w: body must be valid JSON: %v", ErrInvalid, err)
			}
			value = documentForText(text)
		}
		if text, ok := value.(string); ok {
			value = documentForText(text)
		}
	}
	if root, ok := value.(map[string]any); !ok || root["type"] == nil {
		return nil, "", "", fmt.Errorf("%w: body must be a ProseMirror document", ErrInvalid)
	}
	addStableNodeIDs(value)
	body, err := json.Marshal(value)
	if err != nil {
		return nil, "", "", fmt.Errorf("marshal body: %w", err)
	}
	plainText := proseMirrorText(value)
	if explicitPlainText != "" {
		plainText = explicitPlainText
	}
	markdown := explicitMarkdown
	if markdown == "" {
		markdown = plainText
	}
	return body, plainText, markdown, nil
}

func documentForText(text string) map[string]any {
	paragraphs := make([]any, 0)
	for _, paragraph := range strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n\n") {
		paragraph = strings.TrimSpace(paragraph)
		if paragraph == "" {
			continue
		}
		paragraphs = append(paragraphs, map[string]any{
			"type":    "paragraph",
			"content": []any{map[string]any{"type": "text", "text": paragraph}},
		})
	}
	return map[string]any{"type": "doc", "content": paragraphs}
}

func markdownToPlain(markdown string) string {
	lines := strings.Split(strings.ReplaceAll(markdown, "\r\n", "\n"), "\n")
	for i, line := range lines {
		line = strings.TrimSpace(line)
		line = strings.TrimLeft(line, "#")
		line = strings.TrimSpace(strings.TrimLeft(line, "-*> "))
		line = strings.ReplaceAll(line, "**", "")
		line = strings.ReplaceAll(line, "__", "")
		line = strings.ReplaceAll(line, "`", "")
		lines[i] = line
	}
	return strings.TrimSpace(strings.Join(lines, "\n"))
}

func addStableNodeIDs(value any) {
	switch current := value.(type) {
	case map[string]any:
		if nodeType, ok := current["type"].(string); ok && nodeType != "text" {
			if id, ok := current["id"].(string); !ok || strings.TrimSpace(id) == "" {
				current["id"] = newID("node")
			}
		}
		for _, child := range current {
			addStableNodeIDs(child)
		}
	case []any:
		for _, child := range current {
			addStableNodeIDs(child)
		}
	}
}

func proseMirrorText(value any) string {
	var render func(any) string
	render = func(current any) string {
		switch node := current.(type) {
		case map[string]any:
			nodeType, _ := node["type"].(string)
			if nodeType == "text" {
				text, _ := node["text"].(string)
				return text
			}
			if nodeType == "hard_break" {
				return "\n"
			}
			if nodeType == "table" {
				rows, _ := node["content"].([]any)
				rowText := make([]string, 0, len(rows))
				for _, rawRow := range rows {
					row, _ := rawRow.(map[string]any)
					cells, _ := row["content"].([]any)
					cellText := make([]string, 0, len(cells))
					for _, rawCell := range cells {
						cell, _ := rawCell.(map[string]any)
						cellText = append(cellText, strings.TrimRight(render(cell["content"]), "\n"))
					}
					rowText = append(rowText, strings.Join(cellText, "\t"))
				}
				return strings.Join(rowText, "\n") + "\n"
			}
			children, _ := node["content"].([]any)
			parts := make([]string, 0, len(children))
			for _, child := range children {
				parts = append(parts, render(child))
			}
			joined := strings.Join(parts, "")
			// Block nodes define paragraph boundaries; inline nodes do not.
			switch nodeType {
			case "doc", "paragraph", "heading", "blockquote", "code_block", "list_item", "bullet_list", "ordered_list", "task_list":
				return strings.TrimSuffix(joined, "\n") + "\n"
			default:
				return joined
			}
		case []any:
			parts := make([]string, 0, len(node))
			for _, child := range node {
				parts = append(parts, render(child))
			}
			return strings.Join(parts, "")
		default:
			return ""
		}
	}
	return strings.TrimSpace(render(value))
}
