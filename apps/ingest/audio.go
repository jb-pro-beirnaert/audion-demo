package main

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
)

// Chunking constants: same values as core-api (apps/core-api/src/processing/timeline.ts).
const (
	ChunkMs   = 30_000
	OverlapMs = 2_000
	StrideMs  = ChunkMs - OverlapMs
)

type Chunk struct {
	Index      int
	StartMs    int64
	DurationMs int64
}

func (c Chunk) EndMs() int64 { return c.StartMs + c.DurationMs }

// planChunks covers [0, durationMs) with 30 s chunks every 28 s.
func planChunks(durationMs int64) []Chunk {
	var out []Chunk
	for i, start := 0, int64(0); start < durationMs; i, start = i+1, start+StrideMs {
		out = append(out, Chunk{Index: i, StartMs: start, DurationMs: min(ChunkMs, durationMs-start)})
		if start+ChunkMs >= durationMs {
			break
		}
	}
	return out
}

// probeDurationMs reads an audio file's duration with ffprobe.
func probeDurationMs(ctx context.Context, file string) (int64, error) {
	out, err := exec.CommandContext(ctx, "ffprobe", "-v", "error",
		"-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", file).Output()
	if err != nil {
		return 0, fmt.Errorf("ffprobe %s: %w", filepath.Base(file), err)
	}
	s, err := strconv.ParseFloat(strings.TrimSpace(string(out)), 64)
	if err != nil || s <= 0 {
		return 0, fmt.Errorf("ffprobe %s: unreadable duration %q", filepath.Base(file), strings.TrimSpace(string(out)))
	}
	return int64(s * 1000), nil
}

// writeConcatList writes an ffmpeg concat demuxer list of the files.
func writeConcatList(path string, files []string) error {
	var b strings.Builder
	for _, f := range files {
		fmt.Fprintf(&b, "file '%s'\n", strings.ReplaceAll(f, "'", `'\''`))
	}
	return os.WriteFile(path, []byte(b.String()), 0o644)
}

// cutChunk encodes [startMs, startMs+durationMs) of a concat list as a 128 kb/s MP3: good
// enough to listen to in the front end, and accepted as is by the transcription APIs.
// The encoding is deterministic, so the same chunk always has the same hash (caches).
func cutChunk(ctx context.Context, concatList string, startMs, durationMs int64, out string) error {
	cmd := exec.CommandContext(ctx, "ffmpeg", "-v", "error", "-y",
		"-f", "concat", "-safe", "0",
		"-ss", fmt.Sprintf("%.3f", float64(startMs)/1000),
		"-i", concatList,
		"-t", fmt.Sprintf("%.3f", float64(durationMs)/1000),
		"-vn", "-map_metadata", "-1", "-ar", "44100",
		"-c:a", "libmp3lame", "-b:a", "128k",
		out)
	if b, err := cmd.CombinedOutput(); err != nil {
		return fmt.Errorf("ffmpeg cut at %d ms: %w: %s", startMs, err, strings.TrimSpace(string(b)))
	}
	return nil
}
