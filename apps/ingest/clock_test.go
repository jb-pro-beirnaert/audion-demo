package main

import (
	"testing"
	"time"
)

type fakeTime struct{ t time.Time }

func (f *fakeTime) now() time.Time          { return f.t }
func (f *fakeTime) advance(d time.Duration) { f.t = f.t.Add(d) }

func TestClockAdvancesAtSpeed(t *testing.T) {
	ft := &fakeTime{t: time.Unix(0, 0)}
	c := NewClock(10, ft.now)
	ft.advance(3 * time.Second)
	if got := c.PositionMs(); got != 30_000 {
		t.Fatalf("position = %d, want 30000", got)
	}
}

func TestClockPauseResumeHasNoDrift(t *testing.T) {
	ft := &fakeTime{t: time.Unix(0, 0)}
	c := NewClock(2, ft.now)
	ft.advance(5 * time.Second) // 10 s of audio
	c.Pause()
	ft.advance(time.Hour) // paused: nothing moves
	if got := c.PositionMs(); got != 10_000 {
		t.Fatalf("paused position = %d, want 10000", got)
	}
	c.Resume()
	ft.advance(1 * time.Second)
	if got := c.PositionMs(); got != 12_000 {
		t.Fatalf("resumed position = %d, want 12000", got)
	}
}

func TestClockSpeedChangeKeepsPosition(t *testing.T) {
	ft := &fakeTime{t: time.Unix(0, 0)}
	c := NewClock(1, ft.now)
	ft.advance(10 * time.Second)
	c.SetSpeed(100)
	if got := c.PositionMs(); got != 10_000 {
		t.Fatalf("position after speed change = %d, want 10000", got)
	}
	ft.advance(1 * time.Second)
	if got := c.PositionMs(); got != 110_000 {
		t.Fatalf("position = %d, want 110000", got)
	}
}

func TestPlanChunks(t *testing.T) {
	got := planChunks(70_000)
	want := []Chunk{{0, 0, 30_000}, {1, 28_000, 30_000}, {2, 56_000, 14_000}}
	if len(got) != len(want) {
		t.Fatalf("got %v, want %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("chunk %d = %v, want %v", i, got[i], want[i])
		}
	}
}

func TestIcyTitlesAndSongs(t *testing.T) {
	var ti icyTitles
	ti.titles = []titleAt{{0, "NRJ - Hit Music Only"}, {20_000, "Dua Lipa - Houdini"}, {60_000, "Pub"}}
	if got := ti.at(28_000, 58_000); got != "Dua Lipa - Houdini" {
		t.Fatalf("title = %q", got)
	}
	if !looksLikeSong("Dua Lipa - Houdini") || looksLikeSong("NRJ - Hit Music Only") || looksLikeSong("Pub") {
		t.Fatal("looksLikeSong is wrong")
	}
}

func TestClockFinishFreezesAtEnd(t *testing.T) {
	ft := &fakeTime{t: time.Unix(0, 0)}
	c := NewClock(100, ft.now)
	ft.advance(10 * time.Second)
	c.Finish(900_000)
	c.Resume()
	c.SetSpeed(50)
	ft.advance(time.Hour)
	s := c.State()
	if s.PositionMs != 900_000 || !s.Paused {
		t.Fatalf("state = %+v, want frozen at 900000", s)
	}
}
