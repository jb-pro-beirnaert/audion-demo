package main

import (
	"bufio"
	"context"
	"io"
	"log/slog"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

// ICY stream metadata (V7): Icecast/Shoutcast streams send "StreamTitle='Artist - Title'"
// every icy-metaint bytes when asked with "Icy-MetaData: 1". During songs, the title is a
// free "music" signal; HLS streams (RMC) have none.

type titleAt struct {
	positionMs int64
	title      string
}

type icyTitles struct {
	mu     sync.Mutex
	titles []titleAt
}

var streamTitle = regexp.MustCompile(`StreamTitle='([^']*)'`)

// watchICY reads the stream's metadata in parallel with ffmpeg; position() maps a reception
// time to the recorded audio position (approximate: a few seconds of buffering).
func (t *icyTitles) watch(ctx context.Context, url string, position func() int64) {
	for ctx.Err() == nil {
		if err := t.read(ctx, url, position); err != nil && ctx.Err() == nil {
			slog.Debug("icy metadata unavailable", "url", url, "err", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(30 * time.Second):
		}
	}
}

func (t *icyTitles) read(ctx context.Context, url string, position func() int64) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Icy-MetaData", "1")
	res, err := (&http.Client{}).Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	metaint, err := strconv.Atoi(res.Header.Get("icy-metaint"))
	if err != nil || metaint <= 0 {
		return nil // no ICY metadata on this stream: stop quietly (retried later)
	}
	r := bufio.NewReader(res.Body)
	for {
		if _, err := io.CopyN(io.Discard, r, int64(metaint)); err != nil {
			return err
		}
		n, err := r.ReadByte()
		if err != nil {
			return err
		}
		if n == 0 {
			continue
		}
		buf := make([]byte, int(n)*16)
		if _, err := io.ReadFull(r, buf); err != nil {
			return err
		}
		if m := streamTitle.FindSubmatch(buf); m != nil {
			title := strings.TrimSpace(string(m[1]))
			t.mu.Lock()
			if len(t.titles) == 0 || t.titles[len(t.titles)-1].title != title {
				t.titles = append(t.titles, titleAt{positionMs: position(), title: title})
			}
			t.mu.Unlock()
		}
	}
}

// at returns the title in effect during most of [startMs, endMs), or "".
func (t *icyTitles) at(startMs, endMs int64) string {
	t.mu.Lock()
	defer t.mu.Unlock()
	best, bestMs := "", int64(0)
	for i, x := range t.titles {
		to := endMs
		if i+1 < len(t.titles) {
			to = min(to, t.titles[i+1].positionMs)
		}
		from := max(startMs, x.positionMs)
		if to-from > bestMs {
			best, bestMs = x.title, to-from
		}
	}
	return best
}

// looksLikeSong: "Artist - Title", not the station's own text or an ad.
func looksLikeSong(title string) bool {
	t := strings.ToLower(title)
	if !strings.Contains(t, " - ") {
		return false
	}
	for _, w := range []string{"pub", "nrj", "skyrock", "rtl", "rmc", "info", "flash", "publicit"} {
		if strings.Contains(t, w) {
			return false
		}
	}
	return true
}

// MusicSpeechMaxS: during a song (ICY title), a chunk needs this much speech to be
// transcribed (the host talking over an intro), instead of the usual threshold.
const MusicSpeechMaxS = 8.0
