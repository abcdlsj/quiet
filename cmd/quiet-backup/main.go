package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"os"

	"github.com/abcdlsj/quiet/server"
)

// quiet-backup is an administrative local backup command. Unlike the API CLI,
// it intentionally opens the configured SQLite file so it can include the
// database itself as well as attachments and projections.
func main() {
	flags := flag.NewFlagSet("quiet-backup", flag.ExitOnError)
	dataDir := flags.String("data", envOr("QUIET_DATA_DIR", "data"), "quiet data directory")
	dbPath := flags.String("db", "", "SQLite path (default: <data>/quiet.sqlite)")
	destination := flags.String("output", "", "new backup directory")
	flags.Parse(os.Args[1:])
	if *destination == "" {
		fmt.Fprintln(os.Stderr, "quiet-backup: -output is required")
		os.Exit(2)
	}
	quiet, err := server.New(context.Background(), server.Config{DataDir: *dataDir, DBPath: *dbPath, AuthToken: ""})
	if err != nil {
		fatal(err)
	}
	defer quiet.Close()
	summary, err := quiet.Backup(context.Background(), *destination)
	if err != nil {
		fatal(err)
	}
	encoder := json.NewEncoder(os.Stdout)
	encoder.SetIndent("", "  ")
	if err := encoder.Encode(summary); err != nil {
		fatal(err)
	}
}

func envOr(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}

func fatal(err error) {
	fmt.Fprintln(os.Stderr, "quiet-backup:", err)
	os.Exit(1)
}
