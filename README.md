# QuizHive

[![CI](https://github.com/Jaival-Pandya/QuizHive/actions/workflows/ci.yml/badge.svg)](https://github.com/Jaival-Pandya/QuizHive/actions/workflows/ci.yml)

**Live app:** [https://quizhive.onrender.com](https://quizhive.onrender.com)

QuizHive is a zero-build community daily-quiz PWA powered by Node.js, vanilla HTML/CSS/JS, and Neon PostgreSQL (with zero-config `db.json` fallback and browser-only offline mode).

## Preview

| Light Mode | Dark Mode |
|---|---|
| ![QuizHive Light Mode](docs/screenshots/light.png) | ![QuizHive Dark Mode](docs/screenshots/dark.png) |

## Architecture

```mermaid
flowchart LR
  subgraph Client["Browser PWA (Zero Build)"]
    UI["Light / Dark UI + Practice Mode + Mistake Bank + Demo Mode"]
    SW["Service Worker (sw.js)\nNetwork-first static, network-only /api/*"]
    LS["localStorage / sessionStorage\nTheme, mistakes, offline & demo state"]
  end

  subgraph Server["Node.js HTTP Server (Render Free)"]
    API["REST API + Rate Limiter + Security Headers"]
    Static["Static Cache (public/)\nHTML, CSS, JS, Bank, PWA Manifest"]
    Bank["questions.js\n15 built-in & syllabus topics"]
  end

  subgraph Data["Persistence & Optional AI"]
    DB["Neon PostgreSQL\n(targeted atomic SQL, BYTEA notes)"]
    File["db.json\n(atomic local fallback)"]
    AI["Gemini API\n(optional, GEMINI_MODEL)"]
  end

  UI <--> SW
  UI <--> LS
  SW <--> API
  SW <--> Static
  API --> Bank
  API --> DB
  API -. "no DATABASE_URL" .-> File
  API -. "optional GEMINI_API_KEY" .-> AI
```

## Features

- **Community rooms:** Invite codes, `/?join=CODE` pre-fill, quick copy buttons, host/member roles, and atomic voting.
- **Timezone-aware daily quizzes:** Configurable per-room IANA timezone (default `Asia/Kolkata`) driving daily rollover, ISO-8601 weekly standings, streaks, and Saturday reports.
- **Installable PWA:** Web manifest with `192px` and `512px` PNG icons plus SVG emblem, and service worker (`quizhive-static-v2`) with network-first static caching and network-only `/api/*` requests.
- **Cross-device recovery:** Safe `#restore=<CODE>:<TOKEN>` URL fragment transfer so tokens stay out of server logs and clear immediately on load.
- **15 built-in topics:** 10 core subjects (20 MCQs each) plus 5 expanded unit-tagged B.Sc. AI syllabus banks (167 MCQs total: `Deep Learning` 35, `Generative AI` 35, `AI Governance & Policy` 30, `Smart Device Integration` 32, `AI Security & Adversarial ML` 35) with 1-sentence answer explanations, synced from `questions.js`.
- **Cross-device quiz review & countdown:** Today's graded review (with explanations) is stored server-side and fetched via `GET /api/communities/{code}/review` on new devices, paired with a live midnight countdown in the room timezone.
- **Wall-clock timer & zero-DB polling:** Quiz timers track wall-clock deadlines (`250ms` updates) so backgrounding a tab cannot pause them; background polls run every 15s (pausing when hidden or idle > 5 min) and hit an in-memory LRU room cache on unchanged `?since=` checks.
- **Notes search, preview & token-free downloads:** Live note filtering, inline accessible `<dialog>` previews for images/TXT/MD, authenticated blob downloads (no token in DOM/URLs), and per-room caps (30 notes, 20 MB total attachments).
- **One-tap mobile sharing:** Weekly `1200x630` PNG result cards use `navigator.share` on supported mobile browsers with clean download fallback.
- **Unscored Practice Mode & Mistake Bank:** Grouped topic dropdowns (`B.Sc. AI Syllabus` first, then `General Subjects`) with unit-wise filtering (`All units` or any curriculum unit) plus one-click standalone access right from the landing page or via direct link [`/?practice=syllabus`](https://quizhive.onrender.com/?practice=syllabus) (or `/?practice=Deep%20Learning`). Drill any topic or unit with instant feedback, explanations, and keyboard keys `1`-`4`. Missed questions save locally to `localStorage` (`quizhive_mistakes_v1`) and clear once answered correctly.
- **Notes-to-Quiz drafts:** Hosts can draft a 5-question quiz grounded in any text, `.txt`, or `.md` note (requires `GEMINI_API_KEY`) directly into the visual Custom Quiz Builder.
- **Shareable weekly cards:** Copy a Wordle-style text summary or download a flat `1200x630` PNG result card matching your active Light or Dark theme.
- **One-click Interactive Demo Mode:** Explore a pre-populated study group (`BSc AI Sem VI Study Group`) strictly inside `sessionStorage` without touching real sessions.
- **Accessible Light & Dark Mode:** Flat semantic CSS tokens verified for WCAG 2.2 AA contrast, zero-FOUC `<head>` loader, `prefers-color-scheme` detection, `150ms ease` transitions, and `prefers-reduced-motion` support.
- **Production hardening:** `Authorization: Bearer` auth, timing-safe token checks, security headers, in-memory rate limiting, `BYTEA` note isolation, strict TLS for Neon, and GitHub Actions CI.

## Project Layout

```text
.
├── .github/workflows/ci.yml   # Node 20 CI workflow (npm ci, build, test)
├── db.js                      # Dual storage adapter (Neon PostgreSQL atomic SQL + db.json)
├── server.js                  # Zero-dependency HTTP server, API routes, PWA & static serving
├── questions.js               # Single source of truth for all 15 built-in question banks
├── neon.ts                    # Neon CLI branch policy config
├── public/
│   ├── index.html             # Shell with zero-FOUC theme loader & PWA links
│   ├── styles.css             # Light/dark semantic tokens and flat accessible styles
│   ├── app.js                 # Vanilla JS client (PWA, recovery, practice, demo, canvas cards)
│   ├── bank.js                # Generated browser copy of questions.js (npm run sync-bank)
│   ├── manifest.json          # PWA web app manifest
│   ├── sw.js                  # Network-first static service worker (never caches /api/*)
│   └── icon.svg               # Flat geometric QuizHive icon
├── docs/
│   ├── syllabi/               # Source syllabus Markdown files for the 5 AI/IoT topics
│   └── screenshots/           # Light & Dark mode previews
├── render.yaml                # Render Free Blueprint configuration
├── .env.example               # Environment variable template
└── test.js                    # Integration test suite
```

## Run Locally

Prerequisites: Node.js 18 or later.

```sh
npm install
npm start
```

Open `http://localhost:3000`. Without `DATABASE_URL`, the server writes to `db.json` atomically. After editing `questions.js`, run `npm run sync-bank` to regenerate `public/bank.js`.

For browser-only offline mode, open `public/index.html` directly or expand **Connection and offline settings** on the landing page.

## Free-Tier Keep-Alive (`/api/ping`)

Use `GET /api/ping` for external uptime monitors during study hours:

- `GET /api/ping` returns HTTP `200` with `{ "ok": true, "ts": <epoch_ms> }` and **never queries PostgreSQL**, keeping Render Free warm without consuming Neon compute hours.
- `GET /api/health` queries PostgreSQL and serves as Render's real health check.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `NODE_ENV` | `development` | Set to `production` to cache static files in memory |
| `PORT` | `3000` | HTTP listen port (set automatically by Render) |
| `DATABASE_URL` | unset | Pooled PostgreSQL URL (Neon); unset selects `db.json` |
| `DATABASE_URL_UNPOOLED` | unset | Optional direct Neon URL used for startup DDL |
| `ALLOWED_ORIGIN` | `*` | Optional CORS origin restriction (e.g. `https://quizhive.onrender.com`) |
| `GEMINI_API_KEY` | unset | Optional Google Gemini key for custom/note quiz drafts |
| `GEMINI_MODEL` | `gemini-2.5-flash` | Gemini model name used when `GEMINI_API_KEY` is set |
| `RATE_LIMIT_CREATE` | `15` | Max `/api/create` requests per IP per 60 seconds |
| `RATE_LIMIT_JOIN` | `30` | Max `/api/join` requests per IP per 60 seconds |
| `RATE_LIMIT_UPLOAD` | `10` | Max `/api/note/upload` requests per IP per 60 seconds |
| `RATE_LIMIT_GEMINI` | `5` | Max Gemini generation calls per IP per 60 seconds |

New rooms default to timezone `Asia/Kolkata`. Hosts can switch the room to any valid IANA timezone in **Host panel -> Room timezone**.

## API Overview

Authenticated routes accept `Authorization: Bearer <token>` (preferred), JSON body `token`, or `?token=` query parameter (for `<a download>` links).

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/ping` | DB-free keep-alive ping (`{ ok: true, ts }`) |
| `GET` | `/api/health` | Database backend connectivity check |
| `GET` | `/api/topics` | List built-in topic names |
| `POST` | `/api/create`, `/api/join` | Create or join a community (rate limited) |
| `GET` | `/api/communities/{code}/state` | Read state (`?since=` delta check + `memberId`) |
| `POST` | `/api/timezone` | Host-only IANA timezone update |
| `POST` | `/api/topic`, `/api/topic/lock` | Set today's topic or lock tomorrow's pick |
| `POST` | `/api/recommend`, `/api/vote` | Recommend and vote on tomorrow's topics |
| `GET` | `/api/communities/{code}/quiz` | Fetch today's 5 questions without answer keys |
| `GET` | `/api/communities/{code}/review` | Fetch today's persisted quiz result and review (cross-device) |
| `POST` | `/api/score` | Grade answers server-side and return `{ ok, result, review }` |
| `POST` | `/api/custom-quiz` | Save 5 host-authored questions for a custom topic |
| `POST` | `/api/note`, `/api/note/upload`, `/api/note/delete` | Create, upload (<= 2 MB), or delete notes |
| `POST` | `/api/note/generate-quiz` | Host-only AI quiz draft from a text/TXT/MD note |
| `GET` | `/api/communities/{code}/notes/{noteId}/file` | Download a note attachment |
| `GET` | `/api/communities/{code}/report` | Weekly standings (ISO-8601 week) and snapshots |
| `POST` | `/api/leave`, `/api/kick`, `/api/transfer-host`, `/api/delete-community` | Member and host management |

## Deployment (Neon + Render Free)

1. Provision a free PostgreSQL database at [Neon](https://neon.tech/) and copy the pooled connection string.
2. In Render, choose **New -> Blueprint**, connect `Jaival-Pandya/QuizHive` (reads `render.yaml`), and set `DATABASE_URL` (plus optional `GEMINI_API_KEY`).
3. Apply the Blueprint. Schema tables, indexes, and the `timezone` column initialize automatically on startup.

## Tests & CI

```sh
npm run build
npm test
```

GitHub Actions (`.github/workflows/ci.yml`) runs two jobs on every push and pull request targeting `main`: `test` (file-store `db.json` backend) and `postgres-test` (real PostgreSQL 16 service container via `TEST_POSTGRES_URL`).
