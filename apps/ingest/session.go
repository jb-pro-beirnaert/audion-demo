package main

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"sync"
	"time"
)

const (
	// Chunks prepared (cut, classified, uploaded) ahead of the clock, per station.
	lookahead = 12
	// Parallel preparations per station.
	prepWorkers = 2
)

// StartRequest is the body of POST /control/start.
type StartRequest struct {
	SessionID string       `json:"sessionId"`
	Mode      string       `json:"mode"` // recordings | upload | live (V6)
	Speed     float64      `json:"speed"`
	Sources   []SourceSpec `json:"sources"`
}

type StationStatus struct {
	Station    string `json:"station"`
	DurationMs int64  `json:"durationMs"`
	Chunks     int    `json:"chunks"`
	Emitted    int    `json:"emitted"`
	Finished   bool   `json:"finished"`
	Error      string `json:"error,omitempty"`
}

type RunState struct {
	SessionID string          `json:"sessionId"`
	Mode      string          `json:"mode"`
	State     string          `json:"state"` // preparing | running | paused | finished
	Clock     ClockState      `json:"clock"`
	Stations  []StationStatus `json:"stations"`
}

// Run is one demo session inside Ingest: one pipeline per station, a shared clock.
type Run struct {
	req    StartRequest
	cfg    Config
	store  *Storage
	clock  *Clock
	cancel context.CancelFunc
	done   chan struct{}

	mu       sync.Mutex
	prepared bool
	stations []*StationStatus
}

func startRun(parent context.Context, cfg Config, store *Storage, req StartRequest) (*Run, error) {
	if len(req.Sources) == 0 || len(req.Sources) > 4 {
		return nil, fmt.Errorf("1 to 4 sources expected, got %d", len(req.Sources))
	}
	if req.Mode == "recordings" && !AllowedSpeeds[req.Speed] {
		return nil, fmt.Errorf("speed %v not allowed (1, 2, 5, 10, 50, 100)", req.Speed)
	}
	if req.Speed <= 0 {
		req.Speed = 1
	}
	ctx, cancel := context.WithCancel(parent)
	r := &Run{req: req, cfg: cfg, store: store, cancel: cancel, done: make(chan struct{})}
	// The clock starts paused while files are downloaded, so preparation never eats audio time.
	r.clock = NewClock(req.Speed, nil)
	r.clock.Pause()
	readers := make([]Reader, len(req.Sources))
	for i, src := range req.Sources {
		rd, err := newReader(req.Mode, src, store, filepath.Join(cfg.WorkDir, req.SessionID, src.Station))
		if err != nil {
			cancel()
			return nil, err
		}
		readers[i] = rd
		r.stations = append(r.stations, &StationStatus{Station: src.Station})
	}
	go r.run(ctx, readers)
	return r, nil
}

func (r *Run) run(ctx context.Context, readers []Reader) {
	defer close(r.done)
	defer os.RemoveAll(filepath.Join(r.cfg.WorkDir, r.req.SessionID))

	var wg sync.WaitGroup
	for i, rd := range readers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			err := rd.Prepare(ctx)
			r.mu.Lock()
			st := r.stations[i]
			if err != nil {
				st.Error = err.Error()
				st.Finished = true
			} else {
				st.DurationMs = rd.DurationMs()
				st.Chunks = len(planChunks(st.DurationMs))
			}
			r.mu.Unlock()
			if err != nil {
				slog.Error("station not prepared", "station", st.Station, "err", err)
			}
		}()
	}
	wg.Wait()
	if ctx.Err() != nil {
		return
	}
	r.mu.Lock()
	r.prepared = true
	r.mu.Unlock()
	r.clock.Resume()
	slog.Info("session started", "session", r.req.SessionID, "mode", r.req.Mode, "speed", r.req.Speed)

	for i, rd := range readers {
		if r.stations[i].Error != "" {
			continue
		}
		wg.Add(1)
		go func() {
			defer wg.Done()
			defer rd.Close()
			r.pipeline(ctx, i, rd)
		}()
	}
	wg.Wait()
	slog.Info("session finished", "session", r.req.SessionID)
}

type prepared struct {
	ping ChunkPing
}

// pipeline prepares chunks ahead (bounded), then emits them in order once the clock has
// reached their end (recordings) or right away (upload).
func (r *Run) pipeline(ctx context.Context, idx int, rd Reader) {
	station := r.req.Sources[idx].Station
	chunks := planChunks(rd.DurationMs())
	slots := make([]chan prepared, len(chunks))
	for i := range slots {
		slots[i] = make(chan prepared, 1)
	}
	work := make(chan int)
	window := make(chan struct{}, lookahead)

	go func() {
		defer close(work)
		for i := range chunks {
			select {
			case window <- struct{}{}:
			case <-ctx.Done():
				return
			}
			select {
			case work <- i:
			case <-ctx.Done():
				return
			}
		}
	}()
	for w := 0; w < prepWorkers; w++ {
		go func() {
			for i := range work {
				slots[i] <- prepared{ping: r.prepare(ctx, station, rd, chunks[i], i == len(chunks)-1)}
			}
		}()
	}

	for i, c := range chunks {
		var p prepared
		select {
		case p = <-slots[i]:
		case <-ctx.Done():
			return
		}
		if rd.Paced() && !r.waitClock(ctx, c.EndMs()) {
			return
		}
		if err := postJSON(ctx, r.cfg.CoreAPIURL+"/chunks", p.ping); err != nil {
			if ctx.Err() != nil {
				return
			}
			slog.Error("chunk ping failed", "station", station, "index", i, "err", err)
		}
		<-window
		r.mu.Lock()
		r.stations[idx].Emitted = i + 1
		r.stations[idx].Finished = i == len(chunks)-1
		r.mu.Unlock()
	}
}

// waitClock blocks until the simulated clock reaches ms; false when cancelled.
func (r *Run) waitClock(ctx context.Context, ms int64) bool {
	for {
		pos := r.clock.PositionMs()
		if pos >= ms {
			return true
		}
		wait := 50 * time.Millisecond
		if speed := r.clock.Speed(); speed > 0 {
			if d := time.Duration(float64(ms-pos)/speed) * time.Millisecond; d < wait {
				wait = max(d, time.Millisecond)
			}
		}
		select {
		case <-ctx.Done():
			return false
		case <-time.After(wait):
		}
	}
}

// prepare cuts, classifies and uploads one chunk. Failures are retried; a chunk that still
// fails is reported as "failed" so core-api never waits for it (no silent loss).
func (r *Run) prepare(ctx context.Context, station string, rd Reader, c Chunk, last bool) ChunkPing {
	ping := ChunkPing{
		SessionID: r.req.SessionID, Station: station, Index: c.Index,
		StartMs: c.StartMs, EndMs: c.EndMs(), Last: last,
		Key: fmt.Sprintf("%s/%s/%05d.mp3", r.req.SessionID, station, c.Index),
	}
	file := filepath.Join(r.cfg.WorkDir, r.req.SessionID, station, fmt.Sprintf("chunk-%05d.mp3", c.Index))
	defer os.Remove(file)

	var err error
	for attempt := 1; attempt <= 3; attempt++ {
		if err = rd.Cut(ctx, c.StartMs, c.DurationMs, file); err != nil {
			goto retry
		}
		{
			cl, cerr := classify(ctx, r.cfg.ClassifierURL, file)
			if cerr != nil && ctx.Err() != nil {
				break // session stopped or reset
			}
			if cerr != nil {
				// Safer to transcribe a chunk than to lose an ad: unknown → speech.
				slog.Warn("classification failed, chunk treated as speech", "station", station, "index", c.Index, "err", cerr)
				cl = Classification{SpeechS: -1}
			}
			ping.SpeechS, ping.MusicS = cl.SpeechS, cl.MusicS
			ping.Type = "music"
			if cl.SpeechS < 0 || cl.SpeechS >= r.cfg.SpeechThresholdS {
				ping.Type = "speech"
			}
		}
		if err = r.store.Upload(ctx, BucketChunks, ping.Key, file, "audio/mpeg"); err != nil {
			goto retry
		}
		return ping
	retry:
		if ctx.Err() != nil {
			break
		}
		slog.Warn("chunk preparation failed, retrying", "station", station, "index", c.Index, "attempt", attempt, "err", err)
		time.Sleep(time.Duration(attempt) * time.Second)
	}
	ping.Type = "failed"
	ping.Key = ""
	if err != nil {
		ping.Error = err.Error()
	}
	return ping
}

func (r *Run) State() RunState {
	r.mu.Lock()
	defer r.mu.Unlock()
	s := RunState{SessionID: r.req.SessionID, Mode: r.req.Mode, Clock: r.clock.State()}
	allDone := true
	for _, st := range r.stations {
		s.Stations = append(s.Stations, *st)
		allDone = allDone && st.Finished
	}
	switch {
	case !r.prepared:
		s.State = "preparing"
	case allDone:
		s.State = "finished"
	case s.Clock.Paused:
		s.State = "paused"
	default:
		s.State = "running"
	}
	return s
}

func (r *Run) Stop() {
	r.cancel()
	<-r.done
}
