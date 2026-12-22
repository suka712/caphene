// Command nightly prepares the next day's study buddy suggestions and clears
// out old rows. The app works without it: anyone who has no suggestions waiting
// gets random ones when they open the matches page.
package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"os"
	"time"

	"github.com/jackc/pgx/v5"
)

func main() {
	log.SetFlags(0) // journald adds the time

	date := flag.String("date", "", "day to prepare suggestions for, YYYY-MM-DD (default: the UTC date an hour from now)")
	apply := flag.Bool("delete", false, "delete old rows instead of only counting them")
	flag.Parse()

	if err := run(*date, *apply); err != nil {
		log.Fatalf("nightly failed: %v", err)
	}
}

func run(date string, apply bool) error {
	now := time.Now().UTC()

	// The app decides what "today" is by UTC date. Running shortly before
	// midnight UTC prepares the day that is about to start.
	day := now.Add(time.Hour).Truncate(24 * time.Hour)
	if date != "" {
		parsed, err := time.Parse(time.DateOnly, date)
		if err != nil {
			return fmt.Errorf("-date must look like 2026-12-31: %w", err)
		}
		day = parsed
	}

	url := os.Getenv("DATABASE_URL")
	if url == "" {
		return fmt.Errorf("DATABASE_URL is not set")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	defer cancel()

	conn, err := pgx.Connect(ctx, url)
	if err != nil {
		return fmt.Errorf("connect: %w", err)
	}
	defer conn.Close(context.Background())

	// One failing must not stop the other.
	matchErr := suggestBuddies(ctx, conn, day, now)
	cleanErr := cleanUp(ctx, conn, now, apply)
	if matchErr != nil {
		return fmt.Errorf("suggestions: %w", matchErr)
	}
	if cleanErr != nil {
		return fmt.Errorf("cleanup: %w", cleanErr)
	}
	return nil
}
