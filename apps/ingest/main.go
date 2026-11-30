// Ingest: reads the audio sources, cuts 30 s chunks (2 s overlap), asks the classifier
// whether each chunk is speech or music, uploads it to Garage and pings core-api.
//
// Commands:
//
//	ingest serve    control API for core-api (default)
//	ingest import   one-shot: copies new recordings from RADIO_DIR into the `recordings` bucket
package main

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"os/signal"
	"syscall"
)

func main() {
	slog.SetDefault(slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: slog.LevelInfo})))
	cmd := "serve"
	if len(os.Args) > 1 {
		cmd = os.Args[1]
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	var err error
	switch cmd {
	case "serve":
		err = serve(ctx)
	case "import":
		err = importRecordings(ctx)
	default:
		err = fmt.Errorf("unknown command %q (expected serve or import)", cmd)
	}
	if err != nil {
		slog.Error(err.Error())
		os.Exit(1)
	}
}
