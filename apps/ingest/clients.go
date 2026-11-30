package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"time"
)

var httpClient = &http.Client{Timeout: 120 * time.Second}

// Classification as returned by the audio classifier's POST /classify.
type Classification struct {
	SpeechS float64 `json:"speechS"`
	MusicS  float64 `json:"musicS"`
	Cached  bool    `json:"cached"`
}

func classify(ctx context.Context, baseURL, file string) (Classification, error) {
	var c Classification
	data, err := os.ReadFile(file)
	if err != nil {
		return c, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, baseURL+"/classify", bytes.NewReader(data))
	if err != nil {
		return c, err
	}
	req.Header.Set("Content-Type", "audio/mpeg")
	res, err := httpClient.Do(req)
	if err != nil {
		return c, fmt.Errorf("classifier: %w", err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		b, _ := io.ReadAll(io.LimitReader(res.Body, 300))
		return c, fmt.Errorf("classifier HTTP %d: %s", res.StatusCode, b)
	}
	return c, json.NewDecoder(res.Body).Decode(&c)
}

// ChunkPing is the body of core-api's POST /chunks.
type ChunkPing struct {
	SessionID string  `json:"sessionId"`
	Station   string  `json:"station"`
	Index     int     `json:"index"`
	StartMs   int64   `json:"startMs"`
	EndMs     int64   `json:"endMs"`
	Key       string  `json:"key"`
	Type      string  `json:"type"` // speech | music | failed
	SpeechS   float64 `json:"speechS"`
	MusicS    float64 `json:"musicS"`
	Last      bool    `json:"last"`
	Error     string  `json:"error,omitempty"`
	// MetadataTitle: stream title (ICY) during the chunk, live mode (V7).
	MetadataTitle string `json:"metadataTitle,omitempty"`
}

// postJSON POSTs to core-api with a few retries (core-api restarts in dev mode).
func postJSON(ctx context.Context, url string, body any) error {
	raw, err := json.Marshal(body)
	if err != nil {
		return err
	}
	var last error
	for attempt := 1; attempt <= 5; attempt++ {
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(raw))
		if err != nil {
			return err
		}
		req.Header.Set("Content-Type", "application/json")
		res, err := httpClient.Do(req)
		if err == nil {
			b, _ := io.ReadAll(io.LimitReader(res.Body, 300))
			res.Body.Close()
			if res.StatusCode < 300 {
				return nil
			}
			last = fmt.Errorf("POST %s: HTTP %d: %s", url, res.StatusCode, b)
			if res.StatusCode < 500 && res.StatusCode != http.StatusTooManyRequests {
				return last
			}
		} else {
			last = err
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(time.Duration(attempt) * time.Second):
		}
	}
	return last
}
