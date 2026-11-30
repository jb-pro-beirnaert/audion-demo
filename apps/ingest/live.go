package main

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const (
	liveSegmentS   = 10
	livePollEvery  = 500 * time.Millisecond
	reconnectStart = 2 * time.Second
	reconnectMax   = 30 * time.Second
)

type segment struct {
	file    string
	startMs int64 // position in the station audio
	durMs   int64
}

// liveReader records a radio stream with ffmpeg into 10 s segments and exposes it as a
// growing timeline. Time is the recorded audio position: a reconnection gap is not counted.
// It stops on its own after maxMs of audio (1 h by default, specs/v6).
type liveReader struct {
	url   string
	dir   string
	maxMs int64

	mu       sync.Mutex
	segments []segment
	totalMs  int64
	finished bool
	cancel   context.CancelFunc
	done     chan struct{}
	titles   icyTitles
}

func newLiveReader(spec SourceSpec, dir string, maxMs int64) (*liveReader, error) {
	if spec.StreamURL == "" {
		return nil, fmt.Errorf("station %s: no stream URL", spec.Station)
	}
	return &liveReader{url: spec.StreamURL, dir: dir, maxMs: maxMs, done: make(chan struct{})}, nil
}

func (r *liveReader) Prepare(ctx context.Context) error {
	if err := os.MkdirAll(r.dir, 0o755); err != nil {
		return err
	}
	rctx, cancel := context.WithCancel(ctx)
	r.cancel = cancel
	go r.record(rctx)
	go r.watch(rctx)
	// Song titles of the stream (ICY), at the audio position being recorded (+~5 s buffer).
	go r.titles.watch(rctx, r.url, func() int64 { return r.AvailableMs() + liveSegmentS*1000/2 })
	return nil
}

// record runs ffmpeg and restarts it (with backoff) whenever the stream drops.
func (r *liveReader) record(ctx context.Context) {
	defer close(r.done)
	wait := reconnectStart
	next := 0
	for ctx.Err() == nil && !r.isFinished() {
		started := time.Now()
		cmd := exec.CommandContext(ctx, "ffmpeg", "-nostdin", "-v", "error",
			"-reconnect", "1", "-reconnect_streamed", "1", "-reconnect_delay_max", "10",
			"-i", r.url, "-map", "0:a:0", "-vn", "-ac", "2", "-ar", "44100",
			"-c:a", "libmp3lame", "-b:a", "128k",
			"-f", "segment", "-segment_time", fmt.Sprint(liveSegmentS), "-reset_timestamps", "1",
			"-segment_start_number", fmt.Sprint(next),
			filepath.Join(r.dir, "seg-%06d.mp3"))
		out, err := cmd.CombinedOutput()
		if ctx.Err() != nil || r.isFinished() {
			return
		}
		slog.Warn("live stream dropped, reconnecting", "url", r.url, "after", time.Since(started).Round(time.Second), "err", err, "ffmpeg", strings.TrimSpace(string(out)))
		next = r.nextIndex()
		if time.Since(started) > time.Minute {
			wait = reconnectStart // it had been running fine: reconnect quickly
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(wait):
		}
		wait = min(wait*2, reconnectMax)
	}
}

// nextIndex is the first segment number not on disk (the new ffmpeg run continues from it).
func (r *liveReader) nextIndex() int {
	files, _ := filepath.Glob(filepath.Join(r.dir, "seg-*.mp3"))
	return len(files)
}

// watch adds each completed segment (a newer one exists) to the timeline.
func (r *liveReader) watch(ctx context.Context) {
	ticker := time.NewTicker(livePollEvery)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			r.finalise()
			return
		case <-r.done:
			r.finalise()
			return
		case <-ticker.C:
			r.scan(false)
		}
	}
}

func (r *liveReader) scan(all bool) {
	files, _ := filepath.Glob(filepath.Join(r.dir, "seg-*.mp3"))
	r.mu.Lock()
	known := len(r.segments)
	r.mu.Unlock()
	limit := len(files) - 1 // the last file is still being written
	if all {
		limit = len(files)
	}
	for i := known; i < limit; i++ {
		d, err := probeDurationMs(context.Background(), files[i])
		if err != nil || d <= 0 {
			continue // empty or broken segment (dropped stream): skipped, not counted
		}
		r.mu.Lock()
		r.segments = append(r.segments, segment{file: files[i], startMs: r.totalMs, durMs: d})
		r.totalMs += d
		reached := r.maxMs > 0 && r.totalMs >= r.maxMs
		r.mu.Unlock()
		if reached {
			slog.Info("live session reached its maximum duration", "url", r.url, "ms", r.maxMs)
			r.stop()
			return
		}
	}
}

func (r *liveReader) finalise() {
	r.scan(true)
	r.mu.Lock()
	r.finished = true
	r.mu.Unlock()
}

func (r *liveReader) stop() {
	r.mu.Lock()
	r.finished = true
	r.mu.Unlock()
	if r.cancel != nil {
		r.cancel()
	}
}

func (r *liveReader) isFinished() bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.finished
}

func (r *liveReader) DurationMs() int64 { return -1 }
func (r *liveReader) Paced() bool       { return false }

// AvailableMs is the recorded audio so far; Finished: nothing more will come.
func (r *liveReader) AvailableMs() int64 {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.maxMs > 0 {
		return min(r.totalMs, r.maxMs)
	}
	return r.totalMs
}

func (r *liveReader) Finished() bool { return r.isFinished() }

// Cut concatenates the segments overlapping [startMs, startMs+durationMs).
func (r *liveReader) Cut(ctx context.Context, startMs, durationMs int64, out string) error {
	r.mu.Lock()
	var files []string
	offset := int64(-1)
	end := startMs + durationMs
	for _, s := range r.segments {
		if s.startMs+s.durMs <= startMs || s.startMs >= end {
			continue
		}
		if offset < 0 {
			offset = startMs - s.startMs
		}
		files = append(files, s.file)
	}
	r.mu.Unlock()
	if len(files) == 0 {
		return fmt.Errorf("no recorded audio at %d ms", startMs)
	}
	list := filepath.Join(r.dir, fmt.Sprintf("cut-%d.txt", startMs))
	defer os.Remove(list)
	if err := writeConcatList(list, files); err != nil {
		return err
	}
	return cutChunk(ctx, list, offset, durationMs, out)
}

func (r *liveReader) Close() {
	r.stop()
	<-r.done
	_ = os.RemoveAll(r.dir)
}

// Title of the stream during [startMs, endMs) (ICY metadata), or "".
func (r *liveReader) Title(startMs, endMs int64) string { return r.titles.at(startMs, endMs) }
