# QuizHive

**Community-first daily quiz & study arena — deterministic daily questions, speed-bonus scoring, topic voting, and weekly leaderboards** *(lightweight zero-dependency prototype — runs offline in `localStorage` or online via a Node.js 18+ HTTP server)*.

[![Zero Dependencies](https://img.shields.io/badge/Zero_Dependencies-Node_18+_Built--in_HTTP-3FB950?style=flat-square)](#architecture--project-structure)
[![Dual Mode](https://img.shields.io/badge/Dual_Mode-Offline_%2B_Online_API-4A9EFF?style=flat-square)](#interactive-features-what-you-can-try-in-60-seconds)
[![Frontend](https://img.shields.io/badge/Frontend-Vanilla_JS_%2B_Glassmorphism_CSS-F0F0EC?style=flat-square)](#architecture--project-structure)
[![Question Bank](https://img.shields.io/badge/Question_Bank-10_Subjects_%C2%B7_200_Questions-B8A9E8?style=flat-square)](#question-bank-coverage)

---

## Problem & Real-World Value

Studying alone gets stale quickly, yet spinning up a shared daily quiz group with friends usually means forcing everyone through heavy OAuth signups, bloated SaaS platforms, or paid database deployments just to run five questions a day.

**QuizHive** turns daily peer-learning into a zero-setup community loop. A host creates a room with a 6-character invite code, sets the daily topic (or lets friends vote on recommendations), and every member receives the exact same seeded 5-question quiz with speed-bonus scoring, shared study notes, and Saturday weekly leaderboard reports—all with zero npm dependencies.

---

## Interactive Features (What You Can Try in 60 Seconds)

- **Dual-Mode Communities (Offline or Online):** Create a community as **Host** or join via a 6-character code (`ABCDEFGHJKMNPQRSTUVWXYZ23456789`). Leave the server URL empty for instant browser `localStorage` play, or point to `server.js` for multi-device play with `3s` background sync.
- **Deterministic Daily Quizzes:** Once the host sets today's topic, every member plays the exact same `5` questions for that date—no bias and no question leakage—with a `30s` per-question timer and one attempt per day.
- **Speed-Bonus Scoring & Streaks:** Earn `10` base points per correct answer plus `+1` point per remaining second (`10–40 pts` per question, `200 pts` max daily score) while tracking your consecutive-day play streak.
- **Topic Recommendations & Voting:** Any member can suggest tomorrow's topic and vote on active suggestions with live percentage bars; the host can lock the winning topic (`Lock top topic for tomorrow`) or pick directly from the **Host panel**.
- **Weekly Leaderboard & Saturday Report:** View live `YYYY-W#` rankings, a 7-day (`Mon–Sun`) personal score strip, and a highlighted **Saturday weekly report** banner every Saturday.
- **Community Study Notes:** Post revision notes (`title`, up to `2,000`-character body, and optional attachment filename tag) directly to the shared community feed.

---

## How It Works

### Deterministic Question Seeding (`FNV-1a` + `Mulberry32`)
Both the browser client ([index.html](index.html)) and backend ([server.js](server.js)) mirror the exact same deterministic question pipeline so every member in a community gets identical questions without storing per-user question sets:

```text
seedString = communityCode + "|" + todayTopic + "|" + YYYY-MM-DD
seed       = fnv1a_32(seedString)          // offset 2166136261, prime 16777619
prng       = mulberry32(seed)
questions  = fisherYatesShuffle(BANK[topic], prng).slice(0, 5)
```

### Gameplay & Room Rules

| Parameter | Value | Behavior |
|---|---:|---|
| Questions per daily quiz | `5` | Deterministic per `(code, topic, date)` |
| Per-question countdown | `30s` | Auto-submits timeout (`-1`) at `0s` |
| Correct answer score | `10 + secs_left` | `10` min to `40` max points per question (`200` max/day) |
| Attempts per day | `1` | Anti-double-submit guard keeps best score on backend |
| Max members per room | `50` | Enforced in `POST /api/join` (online mode) |
| Online sync interval | `3000 ms` | Polls `/api/communities/{code}/state` outside active quiz |

### Question Bank Coverage

`questions.js` (and the offline mirror in `index.html`) ships with **10 subjects × 20 questions each (`200` total)**:

| Subject | Count | Sample Topics Covered |
|---|---:|---|
| `Mathematics` | `20` | Algebra, derivatives, trigonometry, combinatorics, geometry |
| `Physics` | `20` | Mechanics, SI units, electricity, optics, gravity |
| `Computer Science` | `20` | Binary, Big-O, networking ports, OS, data structures, Git |
| `Biology` | `20` | Cell organelles, DNA, human anatomy, photosynthesis |
| `Chemistry` | `20` | Periodic table, pH, molar mass, bonding, isotopes |
| `Geography` | `20` | Continents, capitals, rivers, oceans, deserts |
| `History` | `20` | World wars, independence movements, empires, inventions |
| `Economics` | `20` | GDP, inflation, monetary/fiscal policy, market structures |
| `English Vocabulary` | `20` | Synonyms, antonyms, word meanings, grammar |
| `Aptitude & Logic` | `20` | Number/letter series, syllogisms, coding-decoding, puzzles |

---

## Backend API & Persistence (`server.js`)

When connected to `server.js`, all community state is persisted to `db.json` using debounced (`150 ms`) atomic writes (`db.json.tmp` → `db.json`). Each member receives a `16`-byte random hex token (`crypto.randomBytes(16)`), and `publicComm()` strips tokens before returning community payloads. POST payloads are capped at `20 KB`.

### Endpoints

| Method & Path | Auth | Description |
|---|---|---|
| `POST /api/create` | Public | Create community, generate 6-char code & host token |
| `POST /api/join` | Public | Join existing community (up to `50` members) |
| `GET /api/communities/{code}/state` | Member token | Fetch sanitized community state (excludes member tokens) |
| `POST /api/topic` | Host token | Set `todayTopic` (host-only `403` guard) |
| `POST /api/recommend` | Member token | Recommend a topic for today's vote (`409` on duplicate) |
| `POST /api/vote` | Member token | Cast one vote per topic per day |
| `GET /api/communities/{code}/quiz` | Member token | Fetch today's seeded `5`-question quiz (`409` if already played) |
| `POST /api/score` | Member token | Submit daily score (clamped `0–9999`, keeps highest) |
| `POST /api/note` | Member token | Append a study note (`title` ≤ `100`, `body` ≤ `2000` chars) |
| `GET /api/communities/{code}/report` | Member token | Return sorted `YYYY-W#` weekly leaderboard & `isSaturday` flag |
| `GET /api/health` | Public | Health check returning active community count |

---

## Architecture & Project Structure

- **Tech Stack:** Zero external dependencies — vanilla HTML/CSS/JS frontend (pastel glassmorphism UI) + Node.js 18+ built-in `http`, `fs`, `path`, and `crypto` backend.

```text
QuizHive/
├── index.html      # Single-file SPA (pastel glassmorphism UI, offline localStorage engine, online sync)
├── questions.js    # CommonJS question bank (10 subjects × 20 MCQs = 200 questions)
├── server.js       # Zero-dependency Node 18+ HTTP API server + debounced atomic db.json store
└── db.json         # Created automatically at runtime when server.js persists communities
```

---

## Quick Start (Local Development)

### Option 1: Offline / Browser-Only Mode (No Server Required)
1. Clone the repository and open `index.html` directly in your browser.
2. Leave the **Backend server** input blank to create or join communities locally via `localStorage` (same-browser testing).

### Option 2: Online Multiplayer Mode (Node.js 18+)

```bash
git clone https://github.com/Jaival-Pandya/QuizHive.git
cd QuizHive
node server.js
```

Then open `index.html` in your browser (or serve it statically—note that `server.js` serves `public/index.html` at `/` if you copy or symlink `index.html` into a `public/` folder) and enter `http://localhost:3000` in the **Backend server** field on the landing screen.

---

## Limitations & Roadmap

### Honest Scope Note
**QuizHive** is intentionally built as a lightweight, zero-dependency prototype rather than a production SaaS backend:
- **File-Backed Store:** `server.js` stores all state in a single `db.json` file in memory and flushes via `fs.renameSync`—suited for small study groups on a single Node process, not multi-instance clustering.
- **Static Question Bank:** Questions currently come from the local `200`-question bank (`questions.js` / inline `BANK`) rather than live LLM API generation.
- **Attachment Metadata Only:** Uploading a file in **Notes** records the filename badge (`file: fileName`) without transferring binary file blobs to `server.js`.

### Phased Roadmap

| Phase | Focus | Planned Additions |
|---|---|---|
| **Phase 1** | AI Question Generation | Optional LLM provider adapter in `server.js` with daily community caching |
| **Phase 2** | Static Hosting & Storage | Serve root `index.html` directly from `/` and add SQLite / Postgres storage adapter |
| **Phase 3** | Real-Time Sync & Notes | WebSocket/SSE live score updates + multipart file upload for study notes |
| **Phase 4** | Custom Decks & Analytics | Host-uploaded JSON/CSV question decks and per-subject accuracy breakdowns |
