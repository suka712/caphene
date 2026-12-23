<p align="center">
  <img src="apps/client/public/favicon.svg" width="76" alt="Caphene logo" />
</p>

<h1 align="center">Caphene - Study buddy finder</h1>

<p align="center">
  ☕️ <b>We are like Tinder, but for finding study buddies. Come, fill in your profile and we'll connect you with your next best buddies</b>
</p>

<p align="center">
  <a href="https://caphene.space"><b>caphene.space</b></a> — live, with 300+ students across FPT University campuses
</p>

<p align="center">
  <img src="docs/homepage.png" alt="Caphene StudyBuddy — app preview" width="820" />
</p>

---

## Our super Contributors

<a href="https://github.com/suka712/caphne-studybuddy/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=suka712/caphne-studybuddy" alt="Contributors" />
</a>

📧 You could contribute directly (instructions below) or message us about it, we'll respond in like an hour: khiem@sukaseven.com · anh.tranduy1156@gmail.com

---

## Features

Fill in your major, year, goals, and vibe — Caphene matches you with compatible study partners, then lets you chat and meet up.

- **🧐 Smart matching** — paired on major, year, goals, and interests. Not feeling today's matches? Swipe on and reroll.
- **💬 Real-time chat** — Socket.io messaging with browser push notifications, so you never miss a message.
- **🎓 Classes** — create or join a class, chat with the group, plan study sessions, and invite friends with a link.
- **📹 Calls** — voice, video and screen sharing, in a class or one to one.
- **🧭 Discover** — browse a directory of students who've opted their profile public.
- **🙋 Your profile, your control** — create and edit your profile as you evolve, find your study partners.

Sign up with email, Google, or GitHub at **[caphene.space](https://caphene.space)**.

---

## Tech stack

| Layer | Tech |
| --- | --- |
| **Frontend** | Nuxt 4, Vue 3, shadcn-vue, Tailwind CSS |
| **Backend** | Express, Socket.io |
| **Database** | PostgreSQL + Drizzle ORM |
| **Auth** | Email (Resend) + OAuth (Google, GitHub) |
| **Infra** | Terraform on AWS · CI/CD with GitLab CI |
| **Monitoring** | OpenTelemetry, Prometheus, Tempo, Grafana |
| **Tooling** | pnpm workspaces, TypeScript end to end |

---

## Architecture

A pnpm monorepo:

```
apps/
  client/     Nuxt frontend
  server/     Express API + Socket.io gateway
  nightly/    Go job: daily study buddy suggestions and cleanup
packages/     shared types & socket-event contracts
infra/        Terraform for AWS, and the server's setup
ops/          monitoring: metrics, traces, alerts and the dashboard
```

Client is Nuxt 4 with SSR on the landing page.
Server is Express + Socket.io.
Database is PostgreSQL + Drizzle ORM.
Types and contracts are shared in `packages/`.
Infrastructure is codified in `infra/` and applied by hand; the pipelines in `.gitlab-ci.yml` test and deploy the app.
How we watch it is in [`ops/README.md`](ops/README.md).

---

## Local development

**Prerequisites:** Node ≥ 24, pnpm 9, and a PostgreSQL database.

```bash
# 1. Install
pnpm install

# 2. Env — copy the examples, then fill in your values
cp apps/server/.env.example apps/server/.env
cp apps/client/.env.example apps/client/.env

# 3. Database
pnpm --filter=server db:migrate
pnpm --filter=server db:seed      # optional — demo data

# 4. Run client + server together
pnpm dev
```

### Voice and video calls

Calls run on [LiveKit](https://livekit.io) and stay hidden until the server has `LIVEKIT_URL`, `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET`. For local development, start one with Docker and use `ws://localhost:7880`, `devkey` and `secret`:

```bash
docker run --rm -p 7880:7880 -p 7881:7881 livekit/livekit-server --dev --bind 0.0.0.0 --node-ip 127.0.0.1
```

### Tests

Server tests run against real Postgres and Redis. Each file creates and drops its own database; the Redis database you point at is flushed.

```bash
TEST_DATABASE_URL=postgresql://user:pass@localhost:5432/postgres \
TEST_REDIS_URL=redis://localhost:6379/15 \
pnpm -r test
```

Other scripts: `pnpm dev:client`, `pnpm dev:server`, `pnpm lint`, `pnpm check-types`, `pnpm format`.

---

## Contributing

PRs welcome. Fork the repo, branch off with an `f/` prefix (e.g. `f/your-feature`), and open a pull request.

---

## Contact

Questions, ideas, or feature requests: **khiem@sukaseven.com** or **anh.tranduy1156@gmail.com**

---

<p align="center"><sub>MIT License · Made in Ho Chi Minh City ☕️</sub></p>
