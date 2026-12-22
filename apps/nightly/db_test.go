package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

const migrations = "../server/src/db/migrations"

// testDB creates a database with the app's real migrations and drops it after.
func testDB(t *testing.T) (*pgx.Conn, string) {
	t.Helper()
	ctx := context.Background()
	adminURL := os.Getenv("TEST_DATABASE_URL")
	if adminURL == "" {
		t.Fatal("Set TEST_DATABASE_URL to a server where the user may create databases")
	}
	admin, err := pgx.Connect(ctx, adminURL)
	must(t, err)
	name := fmt.Sprintf("nightly_test_%d", time.Now().UnixNano())
	_, err = admin.Exec(ctx, "CREATE DATABASE "+name)
	must(t, err)

	config, err := pgx.ParseConfig(adminURL)
	must(t, err)
	config.Database = name
	conn, err := pgx.ConnectConfig(ctx, config)
	must(t, err)
	t.Cleanup(func() {
		conn.Close(ctx)
		_, err := admin.Exec(ctx, "DROP DATABASE "+name+" WITH (FORCE)")
		admin.Close(ctx)
		must(t, err)
	})

	raw, err := os.ReadFile(filepath.Join(migrations, "meta/_journal.json"))
	must(t, err)
	var journal struct{ Entries []struct{ Tag string } }
	must(t, json.Unmarshal(raw, &journal))
	for _, entry := range journal.Entries {
		sql, err := os.ReadFile(filepath.Join(migrations, entry.Tag+".sql"))
		must(t, err)
		_, err = conn.Exec(ctx, "BEGIN;"+strings.ReplaceAll(string(sql), "--> statement-breakpoint", "")+";COMMIT")
		must(t, err)
	}
	return conn, name
}

func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func exec(t *testing.T, conn *pgx.Conn, sql string, args ...any) {
	t.Helper()
	_, err := conn.Exec(context.Background(), sql, args...)
	must(t, err)
}

func addPeople(t *testing.T, conn *pgx.Conn, n int, active time.Time) {
	t.Helper()
	exec(t, conn, `WITH u AS (
			INSERT INTO users (email, created_at, last_active_at)
			SELECT gen_random_uuid() || '@example.com', $2, $2 FROM generate_series(1, $1) RETURNING id)
		INSERT INTO profiles (user_id, display_name, gender, year, major, goals, vibes, interests)
		SELECT id, 'User ' || id, 'other', 'year-1', 'japanese', '{study-buddy}', '{Chill}', '{Thesis}' FROM u`, n, active)
}

func batches(t *testing.T, conn *pgx.Conn, date string) map[int32][]int32 {
	t.Helper()
	rows, err := conn.Query(context.Background(),
		"SELECT user_id, candidate_user_ids FROM daily_batches WHERE batch_date = $1::text::date", date)
	must(t, err)
	got := map[int32][]int32{}
	var id int32
	var picks []int32
	_, err = pgx.ForEachRow(rows, []any{&id, &picks}, func() error {
		got[id] = slices.Clone(picks)
		return nil
	})
	must(t, err)
	return got
}

func TestSuggestBuddies(t *testing.T) {
	conn, _ := testDB(t)
	ctx := context.Background()
	addPeople(t, conn, 30, now.Add(-time.Hour)) // ids 1-30
	addPeople(t, conn, 1, now.Add(-40*day))     // id 31, inactive
	exec(t, conn, `INSERT INTO users (email) VALUES ('no-profile@example.com')`)

	exec(t, conn, `INSERT INTO matches (user_id, matched_user_id) VALUES (1, 2), (3, 1)`)
	exec(t, conn, `INSERT INTO swipes (user_id, target_user_id, decision) VALUES (1, 4, 'pass'), (5, 1, 'pass'), (6, 1, 'like')`)
	exec(t, conn, `INSERT INTO classes (id, name, subject, invite_code) VALUES (1, 'c', 's', 'x')`)
	exec(t, conn, `INSERT INTO class_members (class_id, user_id, role, removed_at)
		VALUES (1, 1, 'owner', NULL), (1, 6, 'member', NULL), (1, 7, 'member', now())`)
	exec(t, conn, `INSERT INTO daily_batches (user_id, batch_date, candidate_user_ids) VALUES (10, '2026-12-24', '{1}')`)

	target := time.Date(2026, 12, 24, 0, 0, 0, 0, time.UTC)
	must(t, suggestBuddies(ctx, conn, target, now))
	got := batches(t, conn, "2026-12-24")

	if len(got) != 30 {
		t.Errorf("%d people have suggestions, want the 30 active ones", len(got))
	}
	if !slices.Equal(got[10], []int32{1}) {
		t.Errorf("an existing batch was changed to %v", got[10])
	}
	for id, picks := range got {
		if id != 10 && len(picks) != picksPerDay {
			t.Errorf("person %d got %d suggestions", id, len(picks))
		}
		if slices.Contains(picks, id) || slices.Contains(picks, 32) {
			t.Errorf("person %d was suggested themselves or someone without a profile: %v", id, picks)
		}
	}
	for _, id := range []int32{2, 3, 4, 5} {
		if slices.Contains(got[1], id) {
			t.Errorf("person 1 was suggested %d, who they matched, swiped or were passed by", id)
		}
	}
	if got[1][0] != 6 {
		t.Errorf("person 1's first suggestion is %d, want classmate 6", got[1][0])
	}

	must(t, suggestBuddies(ctx, conn, target, now))
	if again := batches(t, conn, "2026-12-24"); fmt.Sprint(again) != fmt.Sprint(got) {
		t.Error("a second run changed the suggestions")
	}
}

func TestSuggestBuddiesWithNobody(t *testing.T) {
	conn, _ := testDB(t)
	must(t, suggestBuddies(context.Background(), conn, now, now))
}

func TestCleanUp(t *testing.T) {
	conn, _ := testDB(t)
	ctx := context.Background()
	addPeople(t, conn, 2, now)
	exec(t, conn, `INSERT INTO daily_batches (user_id, batch_date, candidate_user_ids)
		VALUES (1, $1::timestamptz - interval '31 days', '{2}'), (1, $1::timestamptz - interval '29 days', '{2}')`, now)
	// 1 unused and old; 2 unused but new; 3 old with a message; 4 old with a
	// second member; 5 old with sessions, one long over and one recent.
	exec(t, conn, `INSERT INTO classes (id, name, subject, invite_code, created_at)
		SELECT i, 'c', 's', i::text, $1::timestamptz - CASE i WHEN 2 THEN interval '59 days' ELSE interval '100 days' END
		FROM generate_series(1, 5) i`, now)
	exec(t, conn, `INSERT INTO class_members (class_id, user_id, role) SELECT i, 1, 'owner' FROM generate_series(1, 5) i`)
	exec(t, conn, `INSERT INTO class_members (class_id, user_id) VALUES (4, 2)`)
	exec(t, conn, `INSERT INTO class_messages (class_id, sender_id, content) VALUES (3, 1, 'hi')`)
	exec(t, conn, `INSERT INTO study_sessions (class_id, created_by, title, starts_at, duration_minutes)
		VALUES (5, 1, 'old', $1::timestamptz - interval '91 days', 60), (5, 1, 'recent', $1::timestamptz - interval '89 days', 60)`, now)

	counts := func() string {
		var a, b, c string
		must(t, conn.QueryRow(ctx, `SELECT (SELECT count(*)::text FROM daily_batches),
			(SELECT string_agg(title, ',') FROM study_sessions),
			(SELECT string_agg(id::text, ',' ORDER BY id) FROM classes)`).Scan(&a, &b, &c))
		return a + " | " + b + " | " + c
	}

	before := counts()
	must(t, cleanUp(ctx, conn, now, false))
	if after := counts(); after != before {
		t.Fatalf("a dry run changed data: %s, was %s", after, before)
	}
	must(t, cleanUp(ctx, conn, now, true))
	if got, want := counts(), "1 | recent | 2,3,4,5"; got != want {
		t.Errorf("after cleanup: %s, want %s", got, want)
	}
}
