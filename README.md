# QuizHive

QuizHive is a zero-build community daily-quiz app powered by Node.js, vanilla HTML/CSS/JS, and optional Neon PostgreSQL storage. Run it offline in a browser with `localStorage`, locally with the atomic `db.json` file store, or on Render Free with Neon PostgreSQL.

## Features

- Invite-code communities with `/?join=CODE` pre-fill, quick copy buttons, and host/member controls.
- Identical daily quizzes (5 questions, 30-second timer, keyboard keys `1`-`4`), graded on the server in online mode.
- Post-quiz answer review screen showing your selection and the correct answer for every question.
- 15 built-in topics (10 core subjects plus 5 syllabus-grounded AI and IoT topics) with `questions.js` as the single source of truth.
- Visual 5-question Custom Quiz Builder in the Host panel with an optional collapsible JSON importer.
- Optional Gemini-powered quiz generation for custom topics (model configurable via `GEMINI_MODEL`).
- Topic recommendations, atomic per-topic voting, and automatic daily topic rollover.
- Weekly leaderboard, streak tracking, and saved weekly report history.
- Community notes with PDF, PNG, JPG, TXT, and MD attachments up to 2 MB (stored in PostgreSQL `BYTEA`, never rewritten on unrelated actions).
- Calm, accessible Light and Dark themes (WCAG 2.2 AA contrast, zero-FOUC theme loader, `prefers-color-scheme` detection, persistent toggle).
- Security headers, `Authorization: Bearer` authentication, lightweight in-memory rate limiting, and in-memory static caching when `NODE_ENV=production`.

## Project Layout

```text
.
├── db.js                  # Dual storage adapter (Neon PostgreSQL atomic SQL + db.json fallback)
├── server.js              # Zero-dependency HTTP server, API routes, rate limiter, static cache
├── questions.js           # Single source of truth for all 15 built-in question banks
├── public/
│   ├── index.html         # Shell with zero-FOUC theme loader
│   ├── styles.css         # Light/dark semantic tokens and flat accessible UI styles
│   ├── app.js             # Vanilla JS client (smart polling, quiz review, quiz builder)
│   └── bank.js            # Generated browser copy of questions.js (npm run sync-bank)
├── docs/
│   └── syllabi/           # Source syllabus Markdown files for the 5 AI/IoT topics
├── render.yaml            # Render Free Blueprint configuration
├── .env.example           # Environment variable template
└── test.js                # Integration test suite
```

## Built-in Topics (15)

Core topics (20 questions each):
`Mathematics`, `Physics`, `Computer Science`, `Biology`, `Chemistry`, `Geography`, `History`, `Economics`, `English Vocabulary`, `Aptitude & Logic`.

Syllabus topics (15 questions each, grounded in `docs/syllabi/`):
`Deep Learning`, `Generative AI`, `AI Governance & Policy`, `Smart Device Integration`, `AI Security & Adversarial ML`.

After editing `questions.js`, regenerate `public/bank.js` with:

```sh
npm run sync-bank
```

## Run Locally

Prerequisites: Node.js 18 or later.

```sh
npm install
npm start
```

Open `http://localhost:3000`. Without `DATABASE_URL`, the server writes to `db.json` atomically (ignored by Git).

To run strictly offline in a browser without the server, open `public/index.html` directly or expand **Connection and offline settings** on the landing page and enable browser-only offline mode.

## Theme / Dark Mode

QuizHive respects your OS `prefers-color-scheme` setting on first visit and avoids flash-of-unstyled-content by applying `data-theme` and `<meta name="theme-color">` in `<head>` before styles load. Use the **Dark** / **Light** toggle in the header to override and persist your preference in `localStorage` (`quizhive_theme`).

## Free Neon + Render Deployment

### 1. Create a Neon database

1. Create a free project at [Neon](https://neon.tech/).
2. Open **Connect** and copy the pooled PostgreSQL connection string (`postgresql://USER:PASSWORD@HOST/DB?sslmode=require`).
3. Keep the connection string private and out of Git.

### 2. Deploy QuizHive Blueprint on Render

1. Push this repository to GitHub.
2. In Render, choose **New -> Blueprint**, connect the repository, and let Render read `render.yaml`.
3. Provide `DATABASE_URL` (your Neon connection string) and optionally `GEMINI_API_KEY`. `NODE_ENV=production` and `GEMINI_MODEL=gemini-2.5-flash` are preconfigured.
4. Deploy. Tables and indexes are created automatically on startup and health is checked at `/api/health`.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `NODE_ENV` | `development` | Set to `production` to cache static files in memory |
| `PORT` | `3000` | HTTP listen port (set automatically by Render) |
| `DATABASE_URL` | unset | PostgreSQL URL (Neon); unset selects `db.json` file storage |
| `GEMINI_API_KEY` | unset | Optional Google Gemini key for generating custom-topic quizzes |
| `GEMINI_MODEL` | `gemini-2.5-flash` | Gemini model name used when `GEMINI_API_KEY` is set |
| `RATE_LIMIT_CREATE` | `15` | Max `/api/create` requests per IP per 60 seconds |
| `RATE_LIMIT_JOIN` | `30` | Max `/api/join` requests per IP per 60 seconds |
| `RATE_LIMIT_GEMINI` | `5` | Max Gemini generation calls per IP per 60 seconds |

Copy `.env.example` to `.env` for local configuration.

## API Overview

Authenticated routes accept `Authorization: Bearer <token>` (preferred), JSON body `token`, or `?token=` query parameter (used for `<a download>` links on note attachments).

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/health` | Database backend and connectivity check |
| `GET` | `/api/topics` | List built-in topic names |
| `POST` | `/api/create`, `/api/join` | Create or join a community (rate limited) |
| `GET` | `/api/communities/{code}/state` | Read state (`?since=<updatedAt>` returns `{ unchanged: true }`) |
| `POST` | `/api/topic`, `/api/topic/lock` | Set today's topic or lock tomorrow's top recommendation |
| `POST` | `/api/recommend`, `/api/vote` | Recommend and vote on tomorrow's topics |
| `GET` | `/api/communities/{code}/quiz` | Fetch today's 5 questions without answer keys |
| `POST` | `/api/score` | Grade answers server-side and return `{ ok, result, review }` |
| `POST` | `/api/custom-quiz` | Save 5 host-authored questions for a custom topic |
| `POST` | `/api/note`, `/api/note/upload`, `/api/note/delete` | Create, upload (<= 2 MB), or delete notes |
| `GET` | `/api/communities/{code}/notes/{noteId}/file` | Download a note attachment |
| `GET` | `/api/communities/{code}/report` | Weekly standings and archived weekly snapshots |
| `POST` | `/api/leave`, `/api/kick`, `/api/transfer-host`, `/api/delete-community` | Member and host management |

All responses include `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and `Referrer-Policy: no-referrer`.

## Tests

```sh
npm test
```

The integration suite runs against an isolated temporary `db.json` database and verifies static asset serving, security headers, `public/bank.js` parity, `GET /api/topics` (including all 5 syllabus topics), `Authorization: Bearer` auth, smart polling (`?since=`), server-side grading with per-question `review` arrays, custom quiz creation and playback, note upload/download/delete permissions, weekly reports, malformed input handling, and `/api/create` rate limiting.
