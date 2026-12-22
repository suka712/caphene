package main

import (
	"context"
	"fmt"
	"log"
	"time"

	"github.com/jackc/pgx/v5"
)

type chore struct {
	name  string
	table string
	where string // $1 is the cutoff
	age   time.Duration
}

const day = 24 * time.Hour

var chores = []chore{
	{
		name:  "suggestions older than 30 days",
		table: "daily_batches",
		where: "batch_date < $1",
		age:   30 * day,
	},
	{
		name:  "study sessions that ended over 90 days ago",
		table: "study_sessions",
		where: "starts_at + duration_minutes * interval '1 minute' < $1",
		age:   90 * day,
	},
	{
		// Someone tried the button and never came back to it.
		name:  "classes never used in their first 60 days",
		table: "classes",
		where: `created_at < $1
			AND NOT EXISTS (SELECT 1 FROM class_messages m WHERE m.class_id = classes.id)
			AND NOT EXISTS (SELECT 1 FROM study_sessions s WHERE s.class_id = classes.id)
			AND (SELECT count(*) FROM class_members cm WHERE cm.class_id = classes.id) <= 1`,
		age: 60 * day,
	},
}

// cleanUp counts old rows, and deletes them only when apply is set.
func cleanUp(ctx context.Context, conn *pgx.Conn, now time.Time, apply bool) error {
	for _, c := range chores {
		cutoff := now.Add(-c.age)
		if apply {
			tag, err := conn.Exec(ctx, "DELETE FROM "+c.table+" WHERE "+c.where, cutoff)
			if err != nil {
				return fmt.Errorf("%s: %w", c.name, err)
			}
			log.Printf("cleanup: deleted %d %s", tag.RowsAffected(), c.name)
			continue
		}
		var n int
		if err := conn.QueryRow(ctx, "SELECT count(*) FROM "+c.table+" WHERE "+c.where, cutoff).Scan(&n); err != nil {
			return fmt.Errorf("%s: %w", c.name, err)
		}
		log.Printf("cleanup: would delete %d %s (run with -delete to do it)", n, c.name)
	}
	return nil
}
