# Nightly

A small Go program that does its work once a day, at 23:30 UTC (06:30 in Vietnam). Either a systemd timer starts it, or it stays running with `-worker` and a [Retsu](https://github.com/suka712/retsu) cluster tells it when.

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

## Run it from Retsu instead

With `-worker` the program registers two schedules, `caphene-suggestions` (23:30 UTC) and `caphene-cleanup` (23:45 UTC), and waits for their jobs. Compared with the timer, a failed run is retried for over two hours, a run missed while the server was down happens when it returns, and both show up in Retsu's dashboard, including as dead jobs if they never succeed.

```bash
RETSU_ADDRS=10.0.0.1:7400,10.0.0.2:7400 RETSU_CA=ca.crt RETSU_TOKEN=... \
DATABASE_URL=postgresql://... go run . -worker
```

On the server, which must be able to reach the cluster:

1. Build and copy the program as above.
2. Put the cluster's `ca.crt` in `/etc/caphne-nightly/`, and the three `RETSU_` settings in `/etc/caphne-nightly/retsu.env` (mode 600), with `RETSU_CA=/etc/caphne-nightly/ca.crt`. The `ubuntu` user must be able to read `ca.crt`.
3. Copy `deploy/caphne-nightly-worker.service` to `/etc/systemd/system/`.
4. Switch over: `sudo systemctl daemon-reload && sudo systemctl enable --now caphne-nightly-worker`, then `sudo systemctl disable --now caphne-nightly.timer`. Overlap does no harm.

If the worker or the cluster is down, the app falls back to random suggestions, as before.
