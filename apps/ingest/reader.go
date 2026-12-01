package main

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
)

// Reader is the audio of one station, cut on demand. Implementations:
//   - filesReader: files from Garage (recordings bucket, paced by the simulated clock;
//     uploads bucket, as fast as possible);
//   - liveReader: a radio stream recorded with ffmpeg (V6), endless (DurationMs = -1).
type Reader interface {
	// Prepare readies the source (downloads, probes durations).
	Prepare(ctx context.Context) error
	// DurationMs of the whole source; -1 for an endless live stream.
	DurationMs() int64
	// Cut writes [startMs, startMs+durationMs) as an MP3 file.
	Cut(ctx context.Context, startMs, durationMs int64, out string) error
	// Paced: chunks wait for the simulated clock before being emitted.
	Paced() bool
	Close()
}

type SourceSpec struct {
	Station string   `json:"station"`
	Bucket  string   `json:"bucket"`
	Keys    []string `json:"keys"`
	// StreamURL is for the live mode (V6).
	StreamURL string `json:"streamUrl,omitempty"`
}

// Growing is a reader whose audio keeps arriving (live radio).
type Growing interface {
	AvailableMs() int64
	Finished() bool
}

func newReader(mode string, spec SourceSpec, store *Storage, dir string, maxMs int64) (Reader, error) {
	switch mode {
	case "recordings":
		return &filesReader{spec: spec, store: store, dir: dir, paced: true}, nil
	case "upload":
		return &filesReader{spec: spec, store: store, dir: dir, paced: false}, nil
	case "live":
		return newLiveReader(spec, dir, maxMs)
	default:
		return nil, fmt.Errorf("unknown mode %q", mode)
	}
}

// filesReader concatenates one or more audio files of a bucket into a continuous timeline.
type filesReader struct {
	spec       SourceSpec
	store      *Storage
	dir        string
	paced      bool
	segments   []segment // readable files, end to end
	durationMs int64
}

func (r *filesReader) Prepare(ctx context.Context) error {
	if len(r.spec.Keys) == 0 {
		return fmt.Errorf("station %s: no file to read", r.spec.Station)
	}
	for i, key := range r.spec.Keys {
		local := filepath.Join(r.dir, fmt.Sprintf("%04d%s", i, filepath.Ext(key)))
		if err := r.store.Download(ctx, r.spec.Bucket, key, local); err != nil {
			return err
		}
		d, err := probeDurationMs(ctx, local)
		if err != nil {
			// Known recorder pitfall (poc/RESULTS.md § 7): the last file of a run can be truncated.
			slog.Warn("skipping unreadable file", "station", r.spec.Station, "key", key, "err", err)
			continue
		}
		r.segments = append(r.segments, segment{file: local, startMs: r.durationMs, durMs: d})
		r.durationMs += d
	}
	if len(r.segments) == 0 {
		return fmt.Errorf("station %s: no readable file", r.spec.Station)
	}
	return nil
}

func (r *filesReader) DurationMs() int64 { return r.durationMs }
func (r *filesReader) Paced() bool       { return r.paced }

func (r *filesReader) Cut(ctx context.Context, startMs, durationMs int64, out string) error {
	return cutSegments(ctx, r.dir, r.segments, startMs, durationMs, out)
}

func (r *filesReader) Close() { _ = os.RemoveAll(r.dir) }
