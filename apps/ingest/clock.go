package main

import (
	"sync"
	"time"
)

// Clock is the simulated clock of a recordings session: the audio position advances at
// `speed` times real time while running. Time is always a position in the audio, never the
// wall clock, so pausing or changing speed never makes chunks drift.
type Clock struct {
	mu       sync.Mutex
	now      func() time.Time
	baseMs   float64 // position at `since`
	since    time.Time
	speed    float64
	paused   bool
	finished bool // frozen for good: Resume and SetSpeed no longer move it
}

// ClockState is a snapshot: the position was PositionMs at AtUnixMs (wall clock), and
// advances at Speed while not paused. The front end interpolates from it.
type ClockState struct {
	PositionMs int64   `json:"positionMs"`
	Speed      float64 `json:"speed"`
	Paused     bool    `json:"paused"`
	AtUnixMs   int64   `json:"atUnixMs"`
}

func NewClock(speed float64, now func() time.Time) *Clock {
	if now == nil {
		now = time.Now
	}
	return &Clock{now: now, since: now(), speed: speed}
}

func (c *Clock) positionLocked(t time.Time) float64 {
	if c.paused {
		return c.baseMs
	}
	return c.baseMs + float64(t.Sub(c.since).Milliseconds())*c.speed
}

// rebase folds the elapsed time into baseMs; called before any change of rate.
func (c *Clock) rebase() {
	t := c.now()
	c.baseMs = c.positionLocked(t)
	c.since = t
}

func (c *Clock) PositionMs() int64 {
	c.mu.Lock()
	defer c.mu.Unlock()
	return int64(c.positionLocked(c.now()))
}

func (c *Clock) Pause() {
	c.mu.Lock()
	defer c.mu.Unlock()
	if !c.paused {
		c.rebase()
		c.paused = true
	}
}

func (c *Clock) Resume() {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.paused && !c.finished {
		c.since = c.now()
		c.paused = false
	}
}

// Finish freezes the clock for good once the session is over, at endMs when it is known
// (the longest station), else where it stands.
func (c *Clock) Finish(endMs int64) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.rebase()
	if endMs >= 0 {
		c.baseMs = float64(endMs)
	}
	c.paused = true
	c.finished = true
}

func (c *Clock) SetSpeed(speed float64) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.rebase()
	c.speed = speed
}

func (c *Clock) State() ClockState {
	c.mu.Lock()
	defer c.mu.Unlock()
	t := c.now()
	return ClockState{
		PositionMs: int64(c.positionLocked(t)),
		Speed:      c.speed,
		Paused:     c.paused,
		AtUnixMs:   t.UnixMilli(),
	}
}

func (c *Clock) Speed() float64 {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.speed
}

// AllowedSpeeds of the recordings mode (specs/v2).
var AllowedSpeeds = map[float64]bool{1: true, 2: true, 5: true, 10: true, 50: true, 100: true}
