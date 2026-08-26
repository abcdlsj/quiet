package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"github.com/abcdlsj/quiet/server"
)

func main() {
	flags := flag.NewFlagSet(os.Args[0], flag.ExitOnError)
	addr := flags.String("addr", envOr("QUIET_ADDR", ":8080"), "HTTP listen address")
	dataDir := flags.String("data", envOr("QUIET_DATA_DIR", "data"), "data directory")
	dbPath := flags.String("db", "", "SQLite path (default: <data>/quiet.sqlite)")
	authToken := flags.String("token", envOr("QUIET_AUTH_TOKEN", ""), "Bearer token for /v1 endpoints (optional)")
	flags.Parse(os.Args[1:])

	ctx := context.Background()
	quiet, err := server.New(ctx, server.Config{DataDir: *dataDir, DBPath: *dbPath, AuthToken: *authToken})
	if err != nil {
		log.Fatalf("quiet: %v", err)
	}
	defer quiet.Close()

	httpServer := &http.Server{Addr: *addr, Handler: quiet.Handler(), ReadHeaderTimeout: 5 * time.Second}
	listener, err := net.Listen("tcp", *addr)
	if err != nil {
		log.Fatalf("quiet: listen on %s: %v", *addr, err)
	}
	go func() {
		log.Printf("quiet server listening on %s (data %s)", *addr, filepath.Clean(*dataDir))
		if err := httpServer.Serve(listener); err != nil && err != http.ErrServerClosed {
			log.Printf("quiet: %v", err)
		}
	}()

	signals := make(chan os.Signal, 1)
	signal.Notify(signals, syscall.SIGINT, syscall.SIGTERM)
	<-signals
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := httpServer.Shutdown(shutdownCtx); err != nil {
		fmt.Fprintf(os.Stderr, "quiet: shutdown: %v\n", err)
	}
}

func envOr(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}
