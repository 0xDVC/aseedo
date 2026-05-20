package main

import (
	"context"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"aseedo/internal/audio/capturecmd"
	"aseedo/internal/server"
	"aseedo/internal/settings"
)

func main() {
	if len(os.Args) > 1 && os.Args[1] == "audio-capture" {
		if err := capturecmd.Run(); err != nil {
			fmt.Fprintf(os.Stderr, "audio-capture: %v\n", err)
			os.Exit(1)
		}
		return
	}
	runServer()
}

func runServer() {
	store, err := settings.New(settings.DefaultPath(), os.Environ())
	if err != nil {
		log.Fatal(err)
	}

	srv, err := server.New(server.Options{
		Addr:     server.AddrFromEnv(os.Environ()),
		Settings: store,
	})
	if err != nil {
		log.Fatal(err)
	}

	if !server.FastListen() {
		if err := srv.PrepareTranscription(); err != nil {
			log.Fatalf("transcription: %v", err)
		}
	} else if v := strings.TrimSpace(os.Getenv("ASEEDO_FAST_LISTEN")); v != "" {
		log.Printf("aseedo: ASEEDO_FAST_LISTEN=%s (HTTP listens before STT may be ready)", v)
	}

	errc := make(chan error, 1)
	go func() {
		log.Printf("aseedo listening at http://%s", srv.Addr())
		errc <- srv.ListenAndServe()
	}()

	sigc := make(chan os.Signal, 1)
	signal.Notify(sigc, syscall.SIGINT, syscall.SIGTERM)

	select {
	case sig := <-sigc:
		log.Printf("received %s, shutting down", sig)
	case err := <-errc:
		if err != nil && err != http.ErrServerClosed {
			log.Fatal(err)
		}
		return
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := srv.Shutdown(ctx); err != nil {
		log.Fatal(err)
	}
}
