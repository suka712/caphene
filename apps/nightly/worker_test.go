package main

import (
	"context"
	"net/url"
	"os"
	"testing"
	"time"

	"github.com/suka712/retsu"
)

func TestHandler(t *testing.T) {
	conn, name := testDB(t)
	addPeople(t, conn, 5, time.Now())
	exec(t, conn, `INSERT INTO daily_batches (user_id, batch_date, candidate_user_ids) VALUES (1, '2020-01-01', '{2}')`)
	db := databaseURL(t, name)

	ctx := context.Background()
	h := handler(db, false)
	want := comingDay(time.Now().UTC()).Format(time.DateOnly)
	for range 2 { // Retsu may deliver a job twice
		must(t, h(ctx, &retsu.Task{Kind: "suggestions"}))
	}
	if got := len(batches(t, conn, want)); got != 5 {
		t.Errorf("%d people have suggestions for %s, want 5", got, want)
	}
	must(t, h(ctx, &retsu.Task{Kind: "cleanup"}))
	if len(batches(t, conn, "2020-01-01")) != 1 {
		t.Error("cleanup deleted without -delete")
	}
	must(t, handler(db, true)(ctx, &retsu.Task{Kind: "cleanup"}))
	if len(batches(t, conn, "2020-01-01")) != 0 {
		t.Error("cleanup with -delete kept an old row")
	}

	// Failures must reach Retsu, or it would not retry.
	if h(ctx, &retsu.Task{Kind: "unknown"}) == nil {
		t.Error("an unknown kind counted as done")
	}
	if handler(databaseURL(t, "missing_database"), false)(ctx, &retsu.Task{Kind: "suggestions"}) == nil {
		t.Error("a failed connection counted as done")
	}
}

// databaseURL is TEST_DATABASE_URL with another database name.
func databaseURL(t *testing.T, name string) string {
	t.Helper()
	u, err := url.Parse(os.Getenv("TEST_DATABASE_URL"))
	must(t, err)
	u.Path = "/" + name
	return u.String()
}
