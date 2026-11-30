package main

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"sync"
	"time"
)

// Controller holds the single running session (Ingest runs one demo at a time).
type Controller struct {
	cfg   Config
	store *Storage
	ctx   context.Context

	mu  sync.Mutex
	run *Run
}

func serve(ctx context.Context) error {
	cfg, err := loadConfig("S3_ENDPOINT", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY", "CORE_API_URL", "CLASSIFIER_URL")
	if err != nil {
		return err
	}
	c := &Controller{cfg: cfg, store: newStorage(cfg), ctx: ctx}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, _ *http.Request) { writeJSON(w, 200, map[string]bool{"ok": true}) })
	mux.HandleFunc("GET /status", c.status)
	mux.HandleFunc("POST /control/start", c.start)
	mux.HandleFunc("POST /control/pause", c.withRun(func(r *Run, _ *http.Request) error {
		if r.req.Mode != "recordings" {
			return errors.New("only the recordings mode can be paused")
		}
		r.clock.Pause()
		return nil
	}))
	mux.HandleFunc("POST /control/resume", c.withRun(func(r *Run, _ *http.Request) error { r.clock.Resume(); return nil }))
	mux.HandleFunc("POST /control/speed", c.withRun(func(r *Run, req *http.Request) error {
		var body struct {
			Speed float64 `json:"speed"`
		}
		if err := json.NewDecoder(req.Body).Decode(&body); err != nil || !AllowedSpeeds[body.Speed] {
			return errors.New("speed must be one of 1, 2, 5, 10, 50, 100")
		}
		r.clock.SetSpeed(body.Speed)
		return nil
	}))
	mux.HandleFunc("POST /control/reset", c.reset)

	srv := &http.Server{Addr: ":" + cfg.Port, Handler: mux, ReadHeaderTimeout: 10 * time.Second}
	go func() {
		<-ctx.Done()
		c.stop()
		shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = srv.Shutdown(shutdown)
	}()
	slog.Info("ingest listening", "port", cfg.Port)
	if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

func (c *Controller) stop() {
	c.mu.Lock()
	r := c.run
	c.run = nil
	c.mu.Unlock()
	if r != nil {
		r.Stop()
	}
}

func (c *Controller) start(w http.ResponseWriter, req *http.Request) {
	var body StartRequest
	if err := json.NewDecoder(req.Body).Decode(&body); err != nil || body.SessionID == "" {
		writeJSON(w, 400, map[string]string{"error": "sessionId, mode, speed and sources are required"})
		return
	}
	c.stop() // a new session replaces the previous one
	r, err := startRun(c.ctx, c.cfg, c.store, body)
	if err != nil {
		writeJSON(w, 400, map[string]string{"error": err.Error()})
		return
	}
	c.mu.Lock()
	c.run = r
	c.mu.Unlock()
	writeJSON(w, 200, r.State())
}

func (c *Controller) reset(w http.ResponseWriter, _ *http.Request) {
	c.stop()
	writeJSON(w, 200, map[string]string{"state": "idle"})
}

func (c *Controller) status(w http.ResponseWriter, _ *http.Request) {
	c.mu.Lock()
	r := c.run
	c.mu.Unlock()
	if r == nil {
		writeJSON(w, 200, map[string]string{"state": "idle"})
		return
	}
	writeJSON(w, 200, r.State())
}

func (c *Controller) withRun(fn func(*Run, *http.Request) error) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		c.mu.Lock()
		r := c.run
		c.mu.Unlock()
		if r == nil {
			writeJSON(w, 409, map[string]string{"error": "no running session"})
			return
		}
		if err := fn(r, req); err != nil {
			writeJSON(w, 400, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, 200, r.State())
	}
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
