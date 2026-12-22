package main

import (
	"math/rand/v2"
	"slices"
	"time"
)

const (
	// Same as matchConfig.swipesPerDay in apps/server.
	picksPerDay = 15
	// Every fifth pick is random, so people also meet someone unlike them.
	surpriseEvery = 5
	// Past this many appearances a day, a person starts to rank lower. It
	// equals the average, and keeps the same few from being shown to everyone.
	fairShare = picksPerDay
)

type person struct {
	id         int32
	major      string
	year       string
	goals      []string
	vibes      []string
	interests  []string
	classes    []int32
	lastActive time.Time // zero if never seen
}

func shared[T comparable](a, b []T, most int) int {
	n := 0
	for _, v := range a {
		if slices.Contains(b, v) {
			n++
		}
	}
	return min(n, most)
}

// score says how good a study buddy b looks for a. Studying the same thing
// counts most, then wanting the same thing, then getting along.
func score(a, b *person, now time.Time) float64 {
	s := 3 * float64(shared(a.classes, b.classes, 2))
	if a.major == b.major && a.major != "other" {
		s += 2
	}
	if a.year == b.year && a.year != "other" {
		s++
	}
	s += 2 * float64(shared(a.goals, b.goals, 2))
	s += float64(shared(a.interests, b.interests, 4))
	s += float64(shared(a.vibes, b.vibes, 3))
	// Someone who was around this week is more likely to answer.
	if now.Sub(b.lastActive) < 7*24*time.Hour {
		s += 2
	}
	return s
}

// pick returns up to picksPerDay people for a, best first with a surprise in
// every fifth place, and counts them in shown.
func pick(a *person, everyone []*person, skip map[int32]bool, shown map[int32]int, now time.Time, rng *rand.Rand) []int32 {
	type ranked struct {
		id    int32
		score float64
	}
	pool := make([]ranked, 0, len(everyone))
	for _, b := range everyone {
		if b.id == a.id || skip[b.id] {
			continue
		}
		s := score(a, b, now) - 0.5*float64(max(0, shown[b.id]-fairShare))
		pool = append(pool, ranked{b.id, s})
	}

	// Shuffling first makes the stable sort break ties at random.
	rng.Shuffle(len(pool), func(i, j int) { pool[i], pool[j] = pool[j], pool[i] })
	slices.SortStableFunc(pool, func(x, y ranked) int {
		switch {
		case x.score > y.score:
			return -1
		case x.score < y.score:
			return 1
		}
		return 0
	})

	picks := make([]int32, 0, picksPerDay)
	for len(pool) > 0 && len(picks) < picksPerDay {
		i := 0
		if (len(picks)+1)%surpriseEvery == 0 {
			i = rng.IntN(len(pool))
		}
		picks = append(picks, pool[i].id)
		shown[pool[i].id]++
		pool = slices.Delete(pool, i, i+1)
	}
	return picks
}
