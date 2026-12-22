package main

import (
	"context"
	"fmt"
	"log"
	"math/rand/v2"
	"time"

	"github.com/jackc/pgx/v5"
)

// People who haven't been around for this long don't get suggestions prepared.
// If they come back, the app gives them random ones that day.
const inactiveAfter = 30 * 24 * time.Hour

// suggestBuddies fills daily_batches for day. Batches that already exist are
// left alone, so running it twice, or late, changes nothing for anyone.
func suggestBuddies(ctx context.Context, conn *pgx.Conn, day, now time.Time) error {
	everyone, skip, err := load(ctx, conn)
	if err != nil {
		return err
	}

	rng := rand.New(rand.NewPCG(uint64(day.Unix()), 0))
	// Nobody should always get first choice.
	rng.Shuffle(len(everyone), func(i, j int) { everyone[i], everyone[j] = everyone[j], everyone[i] })

	shown := make(map[int32]int, len(everyone))
	batch := &pgx.Batch{}
	for _, p := range everyone {
		if now.Sub(p.lastActive) > inactiveAfter {
			continue
		}
		picks := pick(p, everyone, skip[p.id], shown, now, rng)
		if len(picks) == 0 {
			continue
		}
		batch.Queue(`INSERT INTO daily_batches (user_id, batch_date, candidate_user_ids)
			VALUES ($1, $2, $3) ON CONFLICT (user_id, batch_date) DO NOTHING`, p.id, day, picks)
	}

	queued := batch.Len()
	saved := int64(0)
	err = pgx.BeginFunc(ctx, conn, func(tx pgx.Tx) error {
		results := tx.SendBatch(ctx, batch)
		for range queued {
			tag, err := results.Exec()
			if err != nil {
				results.Close()
				return err
			}
			saved += tag.RowsAffected()
		}
		return results.Close()
	})
	if err != nil {
		return fmt.Errorf("save: %w", err)
	}

	log.Printf("suggestions for %s: %d people prepared, %d already had some, %d profiles in total",
		day.Format(time.DateOnly), saved, int64(queued)-saved, len(everyone))
	return nil
}

// load reads everyone with a profile, and for each of them the people not to
// suggest: anyone they matched with or swiped on, and anyone who passed on them.
func load(ctx context.Context, conn *pgx.Conn) ([]*person, map[int32]map[int32]bool, error) {
	rows, err := conn.Query(ctx, `
		SELECT p.user_id, p.major, p.year, p.goals, p.vibes, p.interests,
			coalesce((SELECT array_agg(m.class_id) FROM class_members m
				WHERE m.user_id = p.user_id AND m.removed_at IS NULL), '{}'),
			greatest(u.last_active_at, u.created_at)
		FROM profiles p JOIN users u ON u.id = p.user_id
		ORDER BY p.user_id`)
	if err != nil {
		return nil, nil, fmt.Errorf("load profiles: %w", err)
	}
	everyone, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (*person, error) {
		p := &person{}
		return p, row.Scan(&p.id, &p.major, &p.year, &p.goals, &p.vibes, &p.interests, &p.classes, &p.lastActive)
	})
	if err != nil {
		return nil, nil, fmt.Errorf("load profiles: %w", err)
	}

	rows, err = conn.Query(ctx, `
		SELECT user_id, matched_user_id FROM matches
		UNION SELECT matched_user_id, user_id FROM matches
		UNION SELECT user_id, target_user_id FROM swipes
		UNION SELECT target_user_id, user_id FROM swipes WHERE decision = 'pass'`)
	if err != nil {
		return nil, nil, fmt.Errorf("load history: %w", err)
	}
	skip := map[int32]map[int32]bool{}
	var who, other int32
	_, err = pgx.ForEachRow(rows, []any{&who, &other}, func() error {
		if skip[who] == nil {
			skip[who] = map[int32]bool{}
		}
		skip[who][other] = true
		return nil
	})
	if err != nil {
		return nil, nil, fmt.Errorf("load history: %w", err)
	}
	return everyone, skip, nil
}
