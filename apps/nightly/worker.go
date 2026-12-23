package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"log/slog"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/suka712/retsu"
	"google.golang.org/grpc/credentials"
)

const (
	queue      = "caphene-nightly"
	jobTimeout = 10 * time.Minute
)

// Both jobs are safe to repeat, which Retsu may do. If a run is late, "now" has
// moved past midnight and suggestions are made for the day that has begun.
var schedules = []retsu.Schedule{
	{Name: "caphene-suggestions", Cron: "30 23 * * *", Job: retsu.Job{Queue: queue, Kind: "suggestions", MaxAttempts: 8}, SkipIfRunning: true},
	{Name: "caphene-cleanup", Cron: "45 23 * * *", Job: retsu.Job{Queue: queue, Kind: "cleanup", MaxAttempts: 8}, SkipIfRunning: true},
}

// work registers the schedules with a Retsu cluster and runs their jobs until
// it is told to stop.
func work(apply bool) error {
	url, addrs, token, ca := os.Getenv("DATABASE_URL"), os.Getenv("RETSU_ADDRS"), os.Getenv("RETSU_TOKEN"), os.Getenv("RETSU_CA")
	if url == "" || addrs == "" {
		return errors.New("-worker needs DATABASE_URL and RETSU_ADDRS")
	}
	var opts []retsu.Option
	if token != "" {
		opts = append(opts, retsu.WithToken(token))
	}
	if ca != "" {
		creds, err := credentials.NewClientTLSFromFile(ca, "")
		if err != nil {
			return fmt.Errorf("RETSU_CA: %w", err)
		}
		opts = append(opts, retsu.WithTLS(creds))
	}
	client, err := retsu.Dial(strings.Split(addrs, ","), opts...)
	if err != nil {
		return err
	}
	defer client.Close()

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	// With 8 attempts this keeps trying for over two hours, longer than most
	// outages of the database.
	if err := configure(ctx, client); err != nil {
		return err
	}
	for _, s := range schedules {
		// Keeps trying while the cluster is away; systemd restarts us if it's long.
		sctx, cancel := context.WithTimeout(ctx, time.Minute)
		next, err := client.PutSchedule(sctx, s)
		cancel()
		if err != nil {
			return fmt.Errorf("schedule %s: %w", s.Name, err)
		}
		log.Printf("%s: next run %s", s.Name, time.UnixMilli(next.NextMs).UTC().Format(time.RFC3339))
	}
	w := &retsu.Worker{Client: client, Queue: queue, Concurrency: 1, Handler: handler(url, apply), Logger: slog.Default()}
	return w.Run(ctx)
}

func configure(ctx context.Context, client *retsu.Client) error {
	ctx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	err := client.ConfigureQueue(ctx, queue, retsu.QueueConfig{BackoffBase: time.Minute, BackoffMax: time.Hour})
	if err != nil {
		return fmt.Errorf("configure queue: %w", err)
	}
	return nil
}

func handler(url string, apply bool) retsu.Handler {
	job := func(do func(context.Context, *pgx.Conn, time.Time) error) retsu.Handler {
		return func(ctx context.Context, t *retsu.Task) error {
			err := withDB(ctx, url, func(ctx context.Context, conn *pgx.Conn) error { return do(ctx, conn, time.Now().UTC()) })
			if err != nil {
				log.Printf("%s: attempt %d of %d failed: %v", t.Kind, t.Attempt, t.MaxAttempts, err)
			}
			return err
		}
	}
	return retsu.Kinds(map[string]retsu.Handler{
		"suggestions": job(func(ctx context.Context, conn *pgx.Conn, now time.Time) error {
			return suggestBuddies(ctx, conn, comingDay(now), now)
		}),
		"cleanup": job(func(ctx context.Context, conn *pgx.Conn, now time.Time) error {
			return cleanUp(ctx, conn, now, apply)
		}),
	})
}

func withDB(ctx context.Context, url string, do func(context.Context, *pgx.Conn) error) error {
	ctx, cancel := context.WithTimeout(ctx, jobTimeout)
	defer cancel()
	conn, err := pgx.Connect(ctx, url)
	if err != nil {
		return fmt.Errorf("connect: %w", err)
	}
	defer conn.Close(context.Background())
	return do(ctx, conn)
}
