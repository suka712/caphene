# Nightly

A small Go program that runs once a day, at 23:30 UTC (06:30 in Vietnam).

**Study buddy suggestions.** Picks each active person's 15 suggestions for the next day and saves them in `daily_batches`, where the app already looks for them. People in the same classes rank highest, then the same major, goals, interests and vibes. Every fifth suggestion is random, and nobody is shown to far more people than anyone else. It leaves out people you've matched with or swiped on, and people who passed on you.

If it doesn't run, the app falls back to random suggestions, as before.

**Cleanup.** Counts rows that are no longer needed, and deletes them only with `-delete`:

- suggestions older than 30 days
- study sessions that ended over 90 days ago
- classes with no messages, sessions or other members 60 days after they were created

## Run it

```bash
cd apps/nightly
DATABASE_URL=postgresql://... go run .                     # suggestions, and count old rows
DATABASE_URL=postgresql://... go run . -date 2026-12-31    # for another day
TEST_DATABASE_URL=postgresql://... go test ./...           # needs a server where it may create databases
```

It is safe to run twice: suggestions that already exist are left alone.

## Install it on the server

Not done automatically by CI. The server is ARM (`t4g`), so build for that:

```bash
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -trimpath -ldflags='-s -w' -o caphne-nightly .
```

Copy the program to `/usr/local/bin/caphne-nightly` and both files in `deploy/` to `/etc/systemd/system/`, then:

```bash
sudo systemctl daemon-reload
sudo systemctl start caphne-nightly.service      # try it once
journalctl -u caphne-nightly -n 20
sudo systemctl enable --now caphne-nightly.timer
```

The service reads the database address from Parameter Store with the AWS CLI, so the CLI has to be installed on the server.
