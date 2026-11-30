package main

import (
	"context"
	"fmt"
	"io/fs"
	"log/slog"
	"path/filepath"
	"strings"
	"sync"
)

var audioExtensions = map[string]bool{".mp3": true, ".wav": true, ".m4a": true, ".aac": true, ".ogg": true, ".flac": true}

// importRecordings copies the audio files of RADIO_DIR into the `recordings` bucket, keeping
// the relative path as key (`<date>/<station>/<file>.mp3`). Files already present with the
// same size are skipped, so a second `docker compose up` uploads nothing.
func importRecordings(ctx context.Context) error {
	cfg, err := loadConfig("S3_ENDPOINT", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY", "RADIO_DIR")
	if err != nil {
		return err
	}
	store := newStorage(cfg)

	type job struct {
		path, key string
		size      int64
	}
	var jobs []job
	err = filepath.WalkDir(cfg.RadioDir, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() || !audioExtensions[strings.ToLower(filepath.Ext(path))] {
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(cfg.RadioDir, path)
		if err != nil {
			return err
		}
		jobs = append(jobs, job{path: path, key: filepath.ToSlash(rel), size: info.Size()})
		return nil
	})
	if err != nil {
		return err
	}

	var (
		mu                       sync.Mutex
		uploaded, skipped, fails int
		wg                       sync.WaitGroup
		sem                      = make(chan struct{}, 4)
	)
	for _, j := range jobs {
		wg.Add(1)
		sem <- struct{}{}
		go func() {
			defer wg.Done()
			defer func() { <-sem }()
			size, err := store.Size(ctx, BucketRecordings, j.key)
			if err == nil && size == j.size {
				mu.Lock()
				skipped++
				mu.Unlock()
				return
			}
			if err == nil {
				err = store.Upload(ctx, BucketRecordings, j.key, j.path, "audio/mpeg")
			}
			mu.Lock()
			defer mu.Unlock()
			if err != nil {
				fails++
				slog.Error("import failed", "key", j.key, "err", err)
				return
			}
			uploaded++
			slog.Info("imported", "key", j.key)
		}()
	}
	wg.Wait()
	slog.Info("recordings import done", "files", len(jobs), "uploaded", uploaded, "alreadyPresent", skipped, "failed", fails)
	if fails > 0 {
		return fmt.Errorf("%d recording(s) could not be imported", fails) // non-zero exit
	}
	return nil
}
