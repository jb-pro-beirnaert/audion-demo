package main

import (
	"fmt"
	"os"
	"strconv"
	"strings"
)

// Config comes from the environment (root .env through Compose); missing values fail fast.
type Config struct {
	Port             string
	S3Endpoint       string
	S3Region         string
	S3AccessKeyID    string
	S3SecretKey      string
	CoreAPIURL       string
	ClassifierURL    string
	SpeechThresholdS float64
	WorkDir          string
	RadioDir         string
}

func loadConfig(required ...string) (Config, error) {
	c := Config{
		Port:          getenv("PORT", "8080"),
		S3Endpoint:    os.Getenv("S3_ENDPOINT"),
		S3Region:      getenv("S3_REGION", "garage"),
		S3AccessKeyID: os.Getenv("S3_ACCESS_KEY_ID"),
		S3SecretKey:   os.Getenv("S3_SECRET_ACCESS_KEY"),
		CoreAPIURL:    strings.TrimRight(os.Getenv("CORE_API_URL"), "/"),
		ClassifierURL: strings.TrimRight(os.Getenv("CLASSIFIER_URL"), "/"),
		WorkDir:       getenv("WORK_DIR", os.TempDir()+"/ingest"),
		RadioDir:      os.Getenv("RADIO_DIR"),
	}
	th, err := strconv.ParseFloat(getenv("SPEECH_THRESHOLD_S", "3"), 64)
	if err != nil {
		return c, fmt.Errorf("SPEECH_THRESHOLD_S: %w", err)
	}
	c.SpeechThresholdS = th

	values := map[string]string{
		"S3_ENDPOINT":          c.S3Endpoint,
		"S3_ACCESS_KEY_ID":     c.S3AccessKeyID,
		"S3_SECRET_ACCESS_KEY": c.S3SecretKey,
		"CORE_API_URL":         c.CoreAPIURL,
		"CLASSIFIER_URL":       c.ClassifierURL,
		"RADIO_DIR":            c.RadioDir,
	}
	var missing []string
	for _, k := range required {
		if values[k] == "" {
			missing = append(missing, k)
		}
	}
	if len(missing) > 0 {
		return c, fmt.Errorf("missing environment variables: %s — add them to the root .env (see .env.example)", strings.Join(missing, ", "))
	}
	return c, nil
}

func getenv(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}
