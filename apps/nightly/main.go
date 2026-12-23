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
	worker := flag.Bool("worker", false, "stay running and take jobs from a Retsu cluster, which decides when they run")
	flag.Parse()

	if *worker {
		if *date != "" {
			log.Fatal("-date does not go with -worker")
		}
		if err := work(*apply); err != nil {
			log.Fatalf("worker failed: %v", err)
		}
		return
	}
	if err := run(*date, *apply); err != nil {
		log.Fatalf("nightly failed: %v", err)
	}
}

func run(date string, apply bool) error {
	now := time.Now().UTC()

	day := comingDay(now)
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

	return withDB(context.Background(), url, func(ctx context.Context, conn *pgx.Conn) error {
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
	})
}

// comingDay is the day to prepare for. The app decides what "today" is by UTC
// date, so running shortly before midnight UTC prepares the day about to start.
func comingDay(now time.Time) time.Time { return now.Add(time.Hour).Truncate(24 * time.Hour) }
