package main

import (
	"fmt"
	"math/rand/v2"
	"slices"
	"testing"
	"time"
)

var now = time.Date(2026, 12, 23, 23, 30, 0, 0, time.UTC)

func newRNG() *rand.Rand { return rand.New(rand.NewPCG(1, 2)) }

func crowd(n int) []*person {
	people := make([]*person, n)
	for i := range people {
		people[i] = &person{id: int32(i + 1), major: fmt.Sprint("m", i%7), year: fmt.Sprint("y", i%4), lastActive: now}
	}
	return people
}

func TestScorePrefersPeopleWhoStudyTheSameThing(t *testing.T) {
	me := &person{id: 1, major: "japanese", year: "year-2", goals: []string{"study-buddy"},
		vibes: []string{"Chill", "Library"}, interests: []string{"Thesis", "Music"}, classes: []int32{7}}
	inOrder := []*person{
		{id: 2, major: "japanese", classes: []int32{7}, lastActive: now},
		{id: 3, major: "korean", classes: []int32{7}, lastActive: now},
		{id: 4, major: "korean", goals: []string{"study-buddy"}, lastActive: now},
		{id: 5, major: "korean", interests: []string{"Music"}, lastActive: now},
		{id: 6, major: "korean", lastActive: now},
		{id: 7, major: "korean", lastActive: now.Add(-8 * day)},
	}
	for i := 1; i < len(inOrder); i++ {
		if a, b := score(me, inOrder[i-1], now), score(me, inOrder[i], now); a <= b {
			t.Errorf("person %d scored %v, not above person %d with %v", inOrder[i-1].id, a, inOrder[i].id, b)
		}
	}
}

func TestScoreIgnoresSharedOther(t *testing.T) {
	a := &person{major: "other", year: "other"}
	b := &person{major: "other", year: "other"}
	if s := score(a, b, now); s != 0 {
		t.Errorf("got %v, want 0", s)
	}
}

func TestPickLeavesOutSelfAndSkippedAndRepeats(t *testing.T) {
	people := crowd(40)
	skip := map[int32]bool{2: true, 9: true, 16: true}
	picks := pick(people[0], people, skip, map[int32]int{}, now, newRNG())
	if len(picks) != picksPerDay {
		t.Fatalf("got %d picks, want %d", len(picks), picksPerDay)
	}
	seen := map[int32]bool{1: true}
	for _, id := range picks {
		if seen[id] || skip[id] {
			t.Errorf("unexpected pick %d in %v", id, picks)
		}
		seen[id] = true
	}
}

func TestPickWithFewPeople(t *testing.T) {
	people := crowd(3)
	if got := pick(people[0], people, nil, map[int32]int{}, now, newRNG()); len(got) != 2 {
		t.Errorf("got %v, want the 2 others", got)
	}
	if got := pick(people[0], people[:1], nil, map[int32]int{}, now, newRNG()); len(got) != 0 {
		t.Errorf("got %v, want nobody", got)
	}
}

func TestBestMatchComesFirst(t *testing.T) {
	people := crowd(60)
	people[0].classes, people[41].classes = []int32{5, 6}, []int32{5, 6}
	if got := pick(people[0], people, nil, map[int32]int{}, now, newRNG()); got[0] != people[41].id {
		t.Errorf("first pick is %d, want classmate %d", got[0], people[41].id)
	}
}

// One person everybody would rank first must not end up in every list.
func TestPopularPeopleAreSharedOut(t *testing.T) {
	people := crowd(300)
	star := people[0]
	for _, p := range people {
		p.goals = []string{"study-buddy"}
		p.interests = []string{fmt.Sprint(p.id % 5)}
	}
	star.interests = []string{"0", "1", "2", "3", "4"}
	shown := map[int32]int{}
	for _, p := range people {
		pick(p, people, nil, shown, now, newRNG())
	}
	counts := make([]int, 0, len(shown))
	for _, n := range shown {
		counts = append(counts, n)
	}
	if most := slices.Max(counts); most > 2*fairShare {
		t.Errorf("someone was shown %d times, want at most %d", most, 2*fairShare)
	}
	if len(shown) < 295 {
		t.Errorf("only %d of 300 people were shown to anyone", len(shown))
	}
}
