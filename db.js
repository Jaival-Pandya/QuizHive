/* ================= db.js — storage adapter for QuizHive =================
 *
 * Dual storage backend:
 *  - When process.env.DATABASE_URL is set -> PostgreSQL via pg.Pool
 *    (SSL enabled for Neon) with targeted, atomic SQL operations.
 *  - Otherwise -> db.json atomic file store (zero-config local dev)
 *    exposing the exact same Promise-based API.
 */

'use strict';

const { Pool, Client } = require('pg');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const USE_POSTGRES = !!process.env.DATABASE_URL;
const DB_FILE = process.env.QUIZHIVE_DB_FILE || path.join(__dirname, 'db.json');
const DB_TMP = DB_FILE + '.tmp';

const MAX_ATTACHMENT_BYTES = 2 * 1024 * 1024; // 2 MB per note attachment
const MAX_NOTES_PER_COMMUNITY = 30;
const MAX_ATTACHMENT_TOTAL_BYTES = 20 * 1024 * 1024; // 20 MB total attachments per community
const MAX_MEMBERS = 50;
const DEFAULT_TIMEZONE = 'Asia/Kolkata';

const FALLBACK_TIMEZONES = [
  'Asia/Kolkata',
  'UTC',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Asia/Dubai',
  'Europe/London',
  'Europe/Berlin',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'Australia/Sydney',
];

const SUPPORTED_TIMEZONES = new Set(
  typeof Intl.supportedValuesOf === 'function'
    ? Intl.supportedValuesOf('timeZone')
    : FALLBACK_TIMEZONES
);
SUPPORTED_TIMEZONES.add('UTC');
SUPPORTED_TIMEZONES.add(DEFAULT_TIMEZONE);

function isValidTimezone(tz) {
  if (typeof tz !== 'string' || !tz.trim()) return false;
  return SUPPORTED_TIMEZONES.has(tz.trim());
}

let pool = null;
let fileDb = null; // { communities: {} }
let saveTimer = null;
let pendingFileSave = false;

function buildPoolConfig(connectionString = process.env.DATABASE_URL) {
  const config = {
    connectionString,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 15000,
  };
  const sslDisabled =
    process.env.PG_SSL_DISABLE === 'true' || process.env.PGSSLMODE === 'disable';
  // Neon requires SSL and presents publicly trusted TLS certificates.
  if (!sslDisabled) config.ssl = { rejectUnauthorized: true };
  return config;
}

/* ---------------- file-backend helpers (db.json) ---------------- */

function loadFileDb() {
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.communities) {
      return parsed;
    }
  } catch {
    // No existing db.json -> start fresh.
  }
  return { communities: {} };
}

function normalizeFileCommunity(community) {
  if (!community) return null;
  community.topics = community.topics || [];
  community.votes = community.votes || {};
  community.notes = community.notes || [];
  community.members = community.members || [];
  community.customQuizzes = community.customQuizzes || [];
  community.weeklySnapshots = community.weeklySnapshots || [];
  community.reviews = community.reviews || {};
  community.timezone = isValidTimezone(community.timezone) ? community.timezone : DEFAULT_TIMEZONE;
  community.updatedAt = Number(community.updatedAt || community.created || Date.now());
  for (const [date, previous] of Object.entries(community.votes)) {
    if (previous && previous.perTopic) continue;
    const state = emptyVoteState();
    for (const [topic, memberIds] of Object.entries(previous || {})) {
      if (topic === 'votedBy' || !Array.isArray(memberIds)) continue;
      state.perTopic[topic] = [...memberIds];
      for (const memberId of memberIds) {
        if (!state.votedBy.includes(memberId)) state.votedBy.push(memberId);
      }
    }
    for (const memberId of previous?.votedBy || []) {
      if (!state.votedBy.includes(memberId)) state.votedBy.push(memberId);
    }
    community.votes[date] = state;
  }
  return community;
}

function cloneForRead(community) {
  return {
    code: community.code,
    name: community.name,
    hostId: community.hostId,
    todayTopic: community.todayTopic || null,
    tomorrowTopic: community.tomorrowTopic || null,
    rolloverDate: community.rolloverDate || todayKey(community.timezone || DEFAULT_TIMEZONE),
    timezone: isValidTimezone(community.timezone) ? community.timezone : DEFAULT_TIMEZONE,
    created: Number(community.created),
    updatedAt: Number(community.updatedAt || community.created),
    members: (community.members || []).map((m) => ({
      id: m.id,
      name: m.name,
      role: m.role,
      token: m.token,
      results: { ...(m.results || {}) },
      joinedAt: Number(m.joinedAt || community.created),
    })),
    topics: (community.topics || []).map((t) => ({
      name: t.name,
      date: t.date,
      votes: t.votes,
      createdBy: t.createdBy,
    })),
    votes: Object.fromEntries(
      Object.entries(community.votes || {}).map(([date, state]) => [
        date,
        {
          votedBy: [...(state.votedBy || [])],
          perTopic: Object.fromEntries(
            Object.entries(state.perTopic || {}).map(([topic, ids]) => [topic, [...ids]])
          ),
        },
      ])
    ),
    notes: (community.notes || []).map((n) => ({
      id: String(n.id),
      title: n.title,
      body: n.body || '',
      author: n.author,
      authorId: n.authorId,
      fileName: n.fileName || null,
      fileMime: n.fileMime || null,
      hasFile: !!(n.fileData || n.hasFile),
      ts: Number(n.ts),
    })),
    customQuizzes: (community.customQuizzes || []).map((q) => ({
      topic: q.topic,
      date: q.date,
      questions: q.questions,
      source: q.source,
      createdBy: q.createdBy,
    })),
    weeklySnapshots: (community.weeklySnapshots || []).map((s) => ({
      week: s.week,
      snapshot: s.snapshot,
      createdAt: Number(s.createdAt),
    })),
  };
}

function debouncedFileSave() {
  if (pendingFileSave) return;
  pendingFileSave = true;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    pendingFileSave = false;
    flushFileSave();
  }, 150);
  if (typeof saveTimer.unref === 'function') saveTimer.unref();
}

function flushFileSave() {
  fs.writeFileSync(DB_TMP, JSON.stringify(fileDb));
  fs.renameSync(DB_TMP, DB_FILE);
}

async function flushFileDb() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (pendingFileSave) {
    pendingFileSave = false;
    flushFileSave();
  }
}

/* ---------------- Postgres schema ---------------- */

const CREATE_TABLES = [
  `CREATE TABLE IF NOT EXISTS communities (
    code VARCHAR(20) PRIMARY KEY,
    name TEXT NOT NULL,
    host_id TEXT NOT NULL,
    today_topic TEXT,
    tomorrow_topic TEXT,
    rollover_date TEXT,
    timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL
  )`,
  `ALTER TABLE communities ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata'`,
  `CREATE TABLE IF NOT EXISTS members (
    id TEXT PRIMARY KEY,
    community_code VARCHAR(20) NOT NULL REFERENCES communities(code) ON DELETE CASCADE,
    name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'member',
    token TEXT NOT NULL,
    results JSONB NOT NULL DEFAULT '{}',
    joined_at BIGINT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS results (
    community_code VARCHAR(20) NOT NULL REFERENCES communities(code) ON DELETE CASCADE,
    member_id TEXT NOT NULL,
    date TEXT NOT NULL,
    score INTEGER NOT NULL,
    total INTEGER NOT NULL,
    review JSONB,
    PRIMARY KEY (community_code, member_id, date)
  )`,
  `ALTER TABLE results ADD COLUMN IF NOT EXISTS review JSONB`,
  `CREATE TABLE IF NOT EXISTS topic_recommendations (
    id SERIAL PRIMARY KEY,
    community_code VARCHAR(20) NOT NULL REFERENCES communities(code) ON DELETE CASCADE,
    name TEXT NOT NULL,
    date TEXT NOT NULL,
    votes INTEGER NOT NULL DEFAULT 0,
    created_by TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS topic_votes (
    community_code VARCHAR(20) NOT NULL REFERENCES communities(code) ON DELETE CASCADE,
    date TEXT NOT NULL,
    topic_name TEXT NOT NULL,
    member_id TEXT NOT NULL,
    PRIMARY KEY (community_code, date, topic_name, member_id)
  )`,
  `CREATE TABLE IF NOT EXISTS notes (
    id TEXT PRIMARY KEY,
    community_code VARCHAR(20) NOT NULL REFERENCES communities(code) ON DELETE CASCADE,
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    author TEXT NOT NULL,
    author_id TEXT NOT NULL,
    file_name TEXT,
    file_mime TEXT,
    file_data BYTEA,
    ts BIGINT NOT NULL
  )`,
  `DO $$
  BEGIN
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = current_schema()
        AND table_name = 'notes'
        AND column_name = 'id'
        AND data_type <> 'text'
    ) THEN
      ALTER TABLE notes ALTER COLUMN id TYPE TEXT USING id::text;
    END IF;
  END $$`,
  `CREATE TABLE IF NOT EXISTS custom_quizzes (
    community_code VARCHAR(20) NOT NULL REFERENCES communities(code) ON DELETE CASCADE,
    topic TEXT NOT NULL,
    date TEXT NOT NULL,
    questions JSONB NOT NULL DEFAULT '[]',
    source TEXT NOT NULL DEFAULT 'host',
    created_by TEXT NOT NULL,
    PRIMARY KEY (community_code, topic, date)
  )`,
  `CREATE TABLE IF NOT EXISTS weekly_snapshots (
    community_code VARCHAR(20) NOT NULL REFERENCES communities(code) ON DELETE CASCADE,
    week TEXT NOT NULL,
    snapshot JSONB NOT NULL DEFAULT '{}',
    created_at BIGINT NOT NULL,
    PRIMARY KEY (community_code, week)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_members_community ON members(community_code)`,
  `CREATE INDEX IF NOT EXISTS idx_members_community_token ON members(community_code, token)`,
  `CREATE INDEX IF NOT EXISTS idx_results_community ON results(community_code)`,
  `CREATE INDEX IF NOT EXISTS idx_notes_community ON notes(community_code)`,
  `CREATE INDEX IF NOT EXISTS idx_recommendations_community_date ON topic_recommendations(community_code, date)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_recommendations_unique_name ON topic_recommendations(community_code, date, LOWER(name))`,
  `CREATE INDEX IF NOT EXISTS idx_topic_votes_community_date ON topic_votes(community_code, date)`,
  `CREATE INDEX IF NOT EXISTS idx_custom_quizzes_community_date ON custom_quizzes(community_code, date)`,
];

async function createTables() {
  const directUrl = process.env.DATABASE_URL_UNPOOLED;
  if (directUrl && directUrl !== process.env.DATABASE_URL) {
    const client = new Client(buildPoolConfig(directUrl));
    await client.connect();
    try {
      for (const stmt of CREATE_TABLES) await client.query(stmt);
    } finally {
      await client.end();
    }
    return;
  }
  const client = await pool.connect();
  try {
    for (const stmt of CREATE_TABLES) await client.query(stmt);
  } finally {
    client.release();
  }
}

async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function touchCommunity(client, code, now = Date.now()) {
  await client.query('UPDATE communities SET updated_at = $2 WHERE code = $1', [code, now]);
  return now;
}

/* ---------------- shared helpers ---------------- */

const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function newCode(existing = () => false) {
  let c;
  do {
    c = Array.from({ length: 6 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
  } while (existing(c));
  return c;
}

function newId() {
  return 'u' + Date.now() + crypto.randomInt(1000, 9999);
}

function newToken() {
  return crypto.randomBytes(16).toString('hex');
}

function todayKey(timeZone = DEFAULT_TIMEZONE, dateInput = new Date()) {
  const tz = isValidTimezone(timeZone) ? timeZone : DEFAULT_TIMEZONE;
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = parts.find((p) => p.type === 'year').value;
  const month = parts.find((p) => p.type === 'month').value;
  const day = parts.find((p) => p.type === 'day').value;
  return `${year}-${month}-${day}`;
}

function shiftDateKey(dateStr, deltaDays) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const shifted = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}-${String(shifted.getUTCDate()).padStart(2, '0')}`;
}

function weekKey(dateInput = new Date(), timeZone = DEFAULT_TIMEZONE) {
  const tz = isValidTimezone(timeZone) ? timeZone : DEFAULT_TIMEZONE;
  const key = typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateInput)
    ? dateInput
    : todayKey(tz, dateInput);
  const [y, m, d] = key.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const wk = Math.ceil((((date.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(wk).padStart(2, '0')}`;
}

function isSaturday(timeZone = DEFAULT_TIMEZONE, dateInput = new Date()) {
  const tz = isValidTimezone(timeZone) ? timeZone : DEFAULT_TIMEZONE;
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  return new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short' }).format(date) === 'Sat';
}

function emptyVoteState() {
  return { votedBy: [], perTopic: {} };
}

function ensureVoteState(votes, date) {
  if (!votes[date]) votes[date] = emptyVoteState();
  return votes[date];
}

function clampSecs(secsLeft) {
  const s = Number(secsLeft);
  if (!Number.isFinite(s)) return 0;
  return Math.max(0, Math.min(30, Math.floor(s)));
}

function addMemberResult(community, memberId, date, score, total) {
  const m = community.members.find((x) => x.id === memberId);
  if (!m) return false;
  m.results = m.results || {};
  const existing = m.results[date];
  if (existing && existing.score >= score) return false;
  m.results[date] = { score, total };
  return true;
}

function weeklyScore(member, timeZone = DEFAULT_TIMEZONE) {
  const wk = weekKey(new Date(), timeZone);
  let t = 0;
  for (const [k, result] of Object.entries(member.results || {})) {
    if (weekKey(k, timeZone) === wk) t += result.score || 0;
  }
  return t;
}

function publicMembers(community) {
  return (community.members || []).map(({ token, ...m }) => m);
}

function publicCommunity(community) {
  return {
    code: community.code,
    name: community.name,
    hostId: community.hostId,
    todayTopic: community.todayTopic || null,
    tomorrowTopic: community.tomorrowTopic || null,
    timezone: isValidTimezone(community.timezone) ? community.timezone : DEFAULT_TIMEZONE,
    topics: community.topics || [],
    votes: community.votes || {},
    notes: (community.notes || []).map((n) => ({
      id: String(n.id),
      title: n.title,
      body: n.body || '',
      author: n.author,
      authorId: n.authorId,
      fileName: n.fileName || null,
      fileMime: n.fileMime || null,
      hasFile: !!(n.hasFile || n.fileData),
      ts: Number(n.ts),
    })),
    members: publicMembers(community),
    customTopics: [...new Set((community.customQuizzes || []).map((q) => q.topic))],
    created: Number(community.created),
    updatedAt: Number(community.updatedAt),
  };
}

function removeMemberVotesFromState(community, memberId) {
  for (const [date, state] of Object.entries(community.votes || {})) {
    state.votedBy = (state.votedBy || []).filter((id) => id !== memberId);
    for (const [topicName, ids] of Object.entries(state.perTopic || {})) {
      const before = ids.length;
      const remaining = ids.filter((id) => id !== memberId);
      state.perTopic[topicName] = remaining;
      if (remaining.length < before) {
        const rec = (community.topics || []).find((t) => t.date === date && t.name === topicName);
        if (rec) rec.votes = Math.max(0, rec.votes - (before - remaining.length));
      }
    }
  }
}

/* ---------------- lifecycle ---------------- */

async function init() {
  if (USE_POSTGRES) {
    pool = new Pool(buildPoolConfig());
    pool.on('error', (error) => {
      console.error('[db] Unexpected idle PostgreSQL client error:', error.message);
    });
    await createTables();
  } else {
    fileDb = loadFileDb();
  }
}

async function close() {
  if (USE_POSTGRES && pool) {
    await pool.end();
    pool = null;
  } else if (!USE_POSTGRES) {
    await flushFileDb();
  }
}

/* ---------------- reads ---------------- */

async function getCommunityMeta(code) {
  if (!USE_POSTGRES) {
    const community = normalizeFileCommunity(fileDb.communities[code]);
    if (!community) return null;
    return {
      code: community.code,
      name: community.name,
      hostId: community.hostId,
      todayTopic: community.todayTopic || null,
      tomorrowTopic: community.tomorrowTopic || null,
      rolloverDate: community.rolloverDate || todayKey(community.timezone),
      timezone: isValidTimezone(community.timezone) ? community.timezone : DEFAULT_TIMEZONE,
      created: Number(community.created),
      updatedAt: Number(community.updatedAt),
    };
  }
  const { rows } = await pool.query(
    'SELECT code, name, host_id, today_topic, tomorrow_topic, rollover_date, timezone, created_at, updated_at FROM communities WHERE code = $1',
    [code]
  );
  if (!rows.length) return null;
  const row = rows[0];
  return {
    code: row.code,
    name: row.name,
    hostId: row.host_id,
    todayTopic: row.today_topic,
    tomorrowTopic: row.tomorrow_topic,
    rolloverDate: row.rollover_date,
    timezone: isValidTimezone(row.timezone) ? row.timezone : DEFAULT_TIMEZONE,
    created: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

async function getMemberByToken(code, token) {
  if (!token) return null;
  if (!USE_POSTGRES) {
    const community = normalizeFileCommunity(fileDb.communities[code]);
    if (!community) return null;
    const member = community.members.find((m) => tokensEqual(m.token, token));
    if (!member) return null;
    return {
      id: member.id,
      name: member.name,
      role: member.role,
      token: member.token,
      results: { ...(member.results || {}) },
      joinedAt: Number(member.joinedAt || community.created),
    };
  }
  const { rows } = await pool.query(
    'SELECT id, name, role, token, results, joined_at FROM members WHERE community_code = $1 AND token = $2',
    [code, token]
  );
  if (!rows.length) return null;
  const m = rows[0];
  return {
    id: m.id,
    name: m.name,
    role: m.role,
    token: m.token,
    results: m.results || {},
    joinedAt: Number(m.joined_at),
  };
}

function tokensEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

async function getCommunity(code) {
  if (!USE_POSTGRES) {
    const community = normalizeFileCommunity(fileDb.communities[code]);
    return community ? cloneForRead(community) : null;
  }
  const { rows: communityRows } = await pool.query('SELECT * FROM communities WHERE code = $1', [code]);
  if (!communityRows.length) return null;
  const row = communityRows[0];
  const community = {
    code: row.code,
    name: row.name,
    hostId: row.host_id,
    todayTopic: row.today_topic,
    tomorrowTopic: row.tomorrow_topic,
    rolloverDate: row.rollover_date,
    timezone: isValidTimezone(row.timezone) ? row.timezone : DEFAULT_TIMEZONE,
    created: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    topics: [],
    votes: {},
    notes: [],
    members: [],
    customQuizzes: [],
    weeklySnapshots: [],
  };
  // Never fetch notes.file_data (BYTEA) during regular community reads.
  const [members, results, recommendations, topicVotes, notes, quizzes, snapshots] = await Promise.all([
    pool.query('SELECT id, name, role, token, results, joined_at FROM members WHERE community_code = $1 ORDER BY joined_at', [code]),
    pool.query('SELECT member_id, date, score, total FROM results WHERE community_code = $1', [code]),
    pool.query('SELECT name, date, votes, created_by FROM topic_recommendations WHERE community_code = $1 ORDER BY id', [code]),
    pool.query('SELECT date, topic_name, member_id FROM topic_votes WHERE community_code = $1', [code]),
    pool.query(
      'SELECT id, title, body, author, author_id, file_name, file_mime, (file_data IS NOT NULL) AS has_file, ts FROM notes WHERE community_code = $1 ORDER BY ts, id',
      [code]
    ),
    pool.query('SELECT topic, date, questions, source, created_by FROM custom_quizzes WHERE community_code = $1', [code]),
    pool.query('SELECT week, snapshot, created_at FROM weekly_snapshots WHERE community_code = $1', [code]),
  ]);

  const memberMap = new Map();
  community.members = members.rows.map((m) => {
    const obj = {
      id: m.id,
      name: m.name,
      role: m.role,
      token: m.token,
      results: m.results || {},
      joinedAt: Number(m.joined_at),
    };
    memberMap.set(obj.id, obj);
    return obj;
  });
  for (const result of results.rows) {
    const m = memberMap.get(result.member_id);
    if (m) {
      m.results = m.results || {};
      m.results[result.date] = { score: result.score, total: result.total };
    }
  }
  community.topics = recommendations.rows.map((t) => ({
    name: t.name,
    date: t.date,
    votes: Number(t.votes),
    createdBy: t.created_by,
  }));
  for (const vote of topicVotes.rows) {
    const state = ensureVoteState(community.votes, vote.date);
    state.perTopic[vote.topic_name] = state.perTopic[vote.topic_name] || [];
    state.perTopic[vote.topic_name].push(vote.member_id);
    if (!state.votedBy.includes(vote.member_id)) state.votedBy.push(vote.member_id);
  }
  community.notes = notes.rows.map((n) => ({
    id: String(n.id),
    title: n.title,
    body: n.body || '',
    author: n.author,
    authorId: n.author_id,
    fileName: n.file_name,
    fileMime: n.file_mime,
    hasFile: !!n.has_file,
    ts: Number(n.ts),
  }));
  community.customQuizzes = quizzes.rows.map((q) => ({
    topic: q.topic,
    date: q.date,
    questions: q.questions,
    source: q.source,
    createdBy: q.created_by,
  }));
  community.weeklySnapshots = snapshots.rows.map((s) => ({
    week: s.week,
    snapshot: s.snapshot,
    createdAt: Number(s.created_at),
  }));
  return community;
}

async function getNoteFile(code, noteId) {
  if (!USE_POSTGRES) {
    const community = normalizeFileCommunity(fileDb.communities[code]);
    if (!community) return null;
    const note = community.notes.find((n) => String(n.id) === String(noteId));
    if (!note || !note.fileData) return null;
    return {
      fileName: note.fileName || 'attachment',
      fileMime: note.fileMime || 'application/octet-stream',
      data: Buffer.from(note.fileData, 'base64'),
    };
  }
  const { rows } = await pool.query(
    'SELECT file_name, file_mime, file_data FROM notes WHERE community_code = $1 AND id = $2',
    [code, String(noteId)]
  );
  if (!rows.length || !rows[0].file_data) return null;
  return {
    fileName: rows[0].file_name || 'attachment',
    fileMime: rows[0].file_mime || 'application/octet-stream',
    data: Buffer.from(rows[0].file_data),
  };
}

/* ---------------- targeted atomic mutations ---------------- */

async function createCommunity(community) {
  const now = community.created || Date.now();
  community.created = now;
  community.updatedAt = community.updatedAt || now;
  if (!USE_POSTGRES) {
    if (fileDb.communities[community.code]) return false;
    fileDb.communities[community.code] = community;
    debouncedFileSave();
    return true;
  }
  const tz = isValidTimezone(community.timezone) ? community.timezone : DEFAULT_TIMEZONE;
  community.timezone = tz;
  return withTransaction(async (client) => {
    const inserted = await client.query(
      `INSERT INTO communities(code, name, host_id, today_topic, tomorrow_topic, rollover_date, timezone, created_at, updated_at)
       VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT(code) DO NOTHING`,
      [
        community.code,
        community.name,
        community.hostId,
        community.todayTopic || null,
        community.tomorrowTopic || null,
        community.rolloverDate || todayKey(tz),
        tz,
        now,
        community.updatedAt,
      ]
    );
    if (inserted.rowCount === 0) return false;
    for (const m of community.members || []) {
      await client.query(
        'INSERT INTO members(id, community_code, name, role, token, results, joined_at) VALUES($1, $2, $3, $4, $5, $6, $7)',
        [m.id, community.code, m.name, m.role, m.token, JSON.stringify(m.results || {}), m.joinedAt || now]
      );
    }
    return true;
  });
}

async function deleteCommunity(code) {
  if (!USE_POSTGRES) {
    delete fileDb.communities[code];
    debouncedFileSave();
    return;
  }
  await pool.query('DELETE FROM communities WHERE code = $1', [code]);
}

async function updateCommunityMeta(code, fields) {
  const now = Date.now();
  if (!USE_POSTGRES) {
    const community = normalizeFileCommunity(fileDb.communities[code]);
    if (!community) return false;
    if (Object.hasOwn(fields, 'name')) community.name = fields.name;
    if (Object.hasOwn(fields, 'hostId')) community.hostId = fields.hostId;
    if (Object.hasOwn(fields, 'todayTopic')) community.todayTopic = fields.todayTopic;
    if (Object.hasOwn(fields, 'tomorrowTopic')) community.tomorrowTopic = fields.tomorrowTopic;
    if (Object.hasOwn(fields, 'rolloverDate')) community.rolloverDate = fields.rolloverDate;
    if (Object.hasOwn(fields, 'timezone')) community.timezone = fields.timezone;
    community.updatedAt = now;
    debouncedFileSave();
    return true;
  }
  const sets = [];
  const params = [code];
  const mapping = {
    name: 'name',
    hostId: 'host_id',
    todayTopic: 'today_topic',
    tomorrowTopic: 'tomorrow_topic',
    rolloverDate: 'rollover_date',
    timezone: 'timezone',
  };
  for (const [key, column] of Object.entries(mapping)) {
    if (Object.hasOwn(fields, key)) {
      params.push(fields[key]);
      sets.push(`${column} = $${params.length}`);
    }
  }
  params.push(now);
  sets.push(`updated_at = $${params.length}`);
  const result = await pool.query(
    `UPDATE communities SET ${sets.join(', ')} WHERE code = $1`,
    params
  );
  return result.rowCount > 0;
}

async function rolloverCommunity(code, today = todayKey()) {
  const now = Date.now();
  if (!USE_POSTGRES) {
    const community = normalizeFileCommunity(fileDb.communities[code]);
    if (!community || community.rolloverDate === today) return false;
    community.todayTopic = community.tomorrowTopic || community.todayTopic || null;
    community.tomorrowTopic = null;
    community.rolloverDate = today;
    community.topics = (community.topics || []).filter((topic) => topic.date >= today);
    community.votes = Object.fromEntries(
      Object.entries(community.votes || {}).filter(([date]) => date >= today)
    );
    community.updatedAt = now;
    debouncedFileSave();
    return true;
  }
  return withTransaction(async (client) => {
    const updated = await client.query(
      `UPDATE communities
       SET today_topic = COALESCE(tomorrow_topic, today_topic),
           tomorrow_topic = NULL,
           rollover_date = $2,
           updated_at = $3
       WHERE code = $1 AND rollover_date IS DISTINCT FROM $2`,
      [code, today, now]
    );
    if (updated.rowCount === 0) return false;
    await client.query('DELETE FROM topic_recommendations WHERE community_code = $1 AND date < $2', [code, today]);
    await client.query('DELETE FROM topic_votes WHERE community_code = $1 AND date < $2', [code, today]);
    return true;
  });
}

async function addMember(code, member, maxMembers = MAX_MEMBERS) {
  const now = member.joinedAt || Date.now();
  if (!USE_POSTGRES) {
    const community = normalizeFileCommunity(fileDb.communities[code]);
    if (!community) return { ok: false, reason: 'not_found' };
    if (community.members.length >= maxMembers) return { ok: false, reason: 'full' };
    community.members.push({
      id: member.id,
      name: member.name,
      role: member.role || 'member',
      token: member.token,
      results: { ...(member.results || {}) },
      joinedAt: now,
    });
    community.updatedAt = Date.now();
    debouncedFileSave();
    return { ok: true };
  }
  return withTransaction(async (client) => {
    const lock = await client.query('SELECT code FROM communities WHERE code = $1 FOR UPDATE', [code]);
    if (!lock.rowCount) return { ok: false, reason: 'not_found' };
    const { rows } = await client.query('SELECT COUNT(*)::int AS count FROM members WHERE community_code = $1', [code]);
    if (rows[0].count >= maxMembers) return { ok: false, reason: 'full' };
    await client.query(
      'INSERT INTO members(id, community_code, name, role, token, results, joined_at) VALUES($1, $2, $3, $4, $5, $6, $7)',
      [member.id, code, member.name, member.role || 'member', member.token, JSON.stringify(member.results || {}), now]
    );
    await touchCommunity(client, code);
    return { ok: true };
  });
}

async function removeMember(code, memberId) {
  if (!USE_POSTGRES) {
    const community = normalizeFileCommunity(fileDb.communities[code]);
    if (!community) return false;
    const before = community.members.length;
    community.members = community.members.filter((m) => m.id !== memberId);
    if (community.members.length === before) return false;
    removeMemberVotesFromState(community, memberId);
    community.updatedAt = Date.now();
    debouncedFileSave();
    return true;
  }
  return withTransaction(async (client) => {
    const deleted = await client.query(
      'DELETE FROM members WHERE community_code = $1 AND id = $2 RETURNING id',
      [code, memberId]
    );
    if (!deleted.rowCount) return false;
    await client.query('DELETE FROM results WHERE community_code = $1 AND member_id = $2', [code, memberId]);
    const removedVotes = await client.query(
      'DELETE FROM topic_votes WHERE community_code = $1 AND member_id = $2 RETURNING date, topic_name',
      [code, memberId]
    );
    for (const vote of removedVotes.rows) {
      await client.query(
        'UPDATE topic_recommendations SET votes = GREATEST(0, votes - 1) WHERE community_code = $1 AND date = $2 AND name = $3',
        [code, vote.date, vote.topic_name]
      );
    }
    await touchCommunity(client, code);
    return true;
  });
}

async function transferHost(code, fromMemberId, toMemberId) {
  if (!USE_POSTGRES) {
    const community = normalizeFileCommunity(fileDb.communities[code]);
    if (!community) return { ok: false, reason: 'not_found' };
    const from = community.members.find((m) => m.id === fromMemberId);
    const to = community.members.find((m) => m.id === toMemberId);
    if (!from || !to) return { ok: false, reason: 'member_not_found' };
    from.role = 'member';
    to.role = 'host';
    community.hostId = to.id;
    community.updatedAt = Date.now();
    debouncedFileSave();
    return { ok: true };
  }
  return withTransaction(async (client) => {
    const { rows } = await client.query(
      'SELECT id FROM members WHERE community_code = $1 AND id = ANY($2::text[])',
      [code, [fromMemberId, toMemberId]]
    );
    const found = new Set(rows.map((r) => r.id));
    if (!found.has(fromMemberId) || !found.has(toMemberId)) {
      return { ok: false, reason: 'member_not_found' };
    }
    await client.query("UPDATE members SET role = 'member' WHERE community_code = $1 AND id = $2", [code, fromMemberId]);
    await client.query("UPDATE members SET role = 'host' WHERE community_code = $1 AND id = $2", [code, toMemberId]);
    await client.query('UPDATE communities SET host_id = $2, updated_at = $3 WHERE code = $1', [code, toMemberId, Date.now()]);
    return { ok: true };
  });
}

async function upsertScore(code, memberId, date, score, total, opts = {}) {
  const onlyIfAbsent = !!opts.onlyIfAbsent;
  const reviewData = opts.reviewData || null;
  if (!USE_POSTGRES) {
    const community = normalizeFileCommunity(fileDb.communities[code]);
    if (!community) return false;
    const member = community.members.find((m) => m.id === memberId);
    if (!member) return false;
    member.results = member.results || {};
    const existing = member.results[date];
    if (onlyIfAbsent && existing) return false;
    if (!onlyIfAbsent && existing && existing.score >= score) return false;
    member.results[date] = { score, total };
    if (reviewData) {
      community.reviews = community.reviews || {};
      community.reviews[`${memberId}|${date}`] = {
        date,
        score,
        total,
        topic: reviewData.topic || null,
        correct: Number(reviewData.correct || 0),
        review: reviewData.review || [],
      };
    }
    community.updatedAt = Date.now();
    debouncedFileSave();
    return true;
  }
  return withTransaction(async (client) => {
    const query = onlyIfAbsent
      ? `INSERT INTO results(community_code, member_id, date, score, total, review)
         VALUES($1, $2, $3, $4, $5, $6)
         ON CONFLICT(community_code, member_id, date) DO NOTHING`
      : `INSERT INTO results(community_code, member_id, date, score, total, review)
         VALUES($1, $2, $3, $4, $5, $6)
         ON CONFLICT(community_code, member_id, date) DO UPDATE
           SET score = EXCLUDED.score, total = EXCLUDED.total, review = EXCLUDED.review
           WHERE EXCLUDED.score > results.score`;
    const saved = await client.query(query, [
      code,
      memberId,
      date,
      score,
      total,
      reviewData ? JSON.stringify(reviewData) : null,
    ]);
    if (!saved.rowCount) return false;
    await client.query(
      `UPDATE members
       SET results = jsonb_set(COALESCE(results, '{}'::jsonb), ARRAY[$3::text], jsonb_build_object('score', $4::int, 'total', $5::int), true)
       WHERE community_code = $1 AND id = $2`,
      [code, memberId, date, score, total]
    );
    await touchCommunity(client, code);
    return true;
  });
}

async function getMemberReview(code, memberId, date) {
  if (!USE_POSTGRES) {
    const community = normalizeFileCommunity(fileDb.communities[code]);
    if (!community) return null;
    const saved = community.reviews && community.reviews[`${memberId}|${date}`];
    if (saved) {
      return {
        date: saved.date,
        topic: saved.topic || null,
        result: { score: saved.score, total: saved.total, correct: saved.correct },
        review: saved.review || [],
      };
    }
    const member = community.members.find((m) => m.id === memberId);
    const res = member && member.results && member.results[date];
    if (!res) return null;
    return {
      date,
      topic: community.todayTopic || null,
      result: { score: res.score, total: res.total, correct: res.correct ?? null },
      review: [],
    };
  }
  const { rows } = await pool.query(
    'SELECT date, score, total, review FROM results WHERE community_code = $1 AND member_id = $2 AND date = $3',
    [code, memberId, date]
  );
  if (!rows.length) return null;
  const row = rows[0];
  const rj = row.review && typeof row.review === 'object' ? row.review : null;
  return {
    date: row.date,
    topic: rj ? rj.topic || null : null,
    result: {
      score: Number(row.score),
      total: Number(row.total),
      correct: rj && Number.isInteger(rj.correct) ? rj.correct : null,
    },
    review: rj && Array.isArray(rj.review) ? rj.review : [],
  };
}

async function addRecommendation(code, memberId, name, date = todayKey()) {
  if (!USE_POSTGRES) {
    const community = normalizeFileCommunity(fileDb.communities[code]);
    if (!community) return { ok: false, reason: 'not_found' };
    if (community.topics.some((t) => t.date === date && t.name.toLowerCase() === name.toLowerCase())) {
      return { ok: false, reason: 'duplicate' };
    }
    community.topics.push({ name, date, votes: 1, createdBy: memberId });
    const state = ensureVoteState(community.votes, date);
    if (!state.votedBy.includes(memberId)) state.votedBy.push(memberId);
    state.perTopic[name] = [memberId];
    community.updatedAt = Date.now();
    debouncedFileSave();
    return { ok: true };
  }
  return withTransaction(async (client) => {
    const inserted = await client.query(
      `INSERT INTO topic_recommendations(community_code, name, date, votes, created_by)
       VALUES($1, $2, $3, 1, $4)
       ON CONFLICT DO NOTHING
       RETURNING id`,
      [code, name, date, memberId]
    );
    if (!inserted.rowCount) return { ok: false, reason: 'duplicate' };
    await client.query(
      'INSERT INTO topic_votes(community_code, date, topic_name, member_id) VALUES($1, $2, $3, $4) ON CONFLICT DO NOTHING',
      [code, date, name, memberId]
    );
    await touchCommunity(client, code);
    return { ok: true };
  });
}

async function castVote(code, memberId, topicName, date = todayKey()) {
  if (!USE_POSTGRES) {
    const community = normalizeFileCommunity(fileDb.communities[code]);
    if (!community) return { ok: false, reason: 'not_found' };
    const topic = community.topics.find((t) => t.date === date && t.name === topicName);
    if (!topic) return { ok: false, reason: 'topic_not_found' };
    const state = ensureVoteState(community.votes, date);
    state.perTopic[topicName] = state.perTopic[topicName] || [];
    if (state.perTopic[topicName].includes(memberId)) return { ok: false, reason: 'duplicate' };
    state.perTopic[topicName].push(memberId);
    if (!state.votedBy.includes(memberId)) state.votedBy.push(memberId);
    topic.votes++;
    community.updatedAt = Date.now();
    debouncedFileSave();
    return { ok: true };
  }
  return withTransaction(async (client) => {
    const { rowCount: exists } = await client.query(
      'SELECT 1 FROM topic_recommendations WHERE community_code = $1 AND date = $2 AND name = $3',
      [code, date, topicName]
    );
    if (!exists) return { ok: false, reason: 'topic_not_found' };
    const inserted = await client.query(
      'INSERT INTO topic_votes(community_code, date, topic_name, member_id) VALUES($1, $2, $3, $4) ON CONFLICT DO NOTHING',
      [code, date, topicName, memberId]
    );
    if (!inserted.rowCount) return { ok: false, reason: 'duplicate' };
    await client.query(
      'UPDATE topic_recommendations SET votes = votes + 1 WHERE community_code = $1 AND date = $2 AND name = $3',
      [code, date, topicName]
    );
    await touchCommunity(client, code);
    return { ok: true };
  });
}

async function addNote(code, note) {
  const fileBuffer = note.fileData
    ? (Buffer.isBuffer(note.fileData) ? note.fileData : Buffer.from(note.fileData, 'base64'))
    : null;
  const incomingBytes = fileBuffer ? fileBuffer.length : 0;
  const noteRecord = {
    id: String(note.id),
    title: note.title,
    body: note.body || '',
    author: note.author,
    authorId: note.authorId,
    fileName: note.fileName || null,
    fileMime: note.fileMime || null,
    fileData: fileBuffer ? fileBuffer.toString('base64') : null,
    ts: Number(note.ts || Date.now()),
  };
  if (!USE_POSTGRES) {
    const community = normalizeFileCommunity(fileDb.communities[code]);
    if (!community) return { ok: false, reason: 'not_found' };
    if (community.notes.length >= MAX_NOTES_PER_COMMUNITY) {
      return { ok: false, reason: 'note_limit' };
    }
    const usedBytes = community.notes.reduce((sum, item) => {
      if (!item.fileData) return sum;
      return sum + Buffer.byteLength(item.fileData, 'base64');
    }, 0);
    if (usedBytes + incomingBytes > MAX_ATTACHMENT_TOTAL_BYTES) {
      return { ok: false, reason: 'storage_limit' };
    }
    community.notes.push(noteRecord);
    community.updatedAt = Date.now();
    debouncedFileSave();
    return { ok: true };
  }
  return withTransaction(async (client) => {
    const lock = await client.query('SELECT code FROM communities WHERE code = $1 FOR UPDATE', [code]);
    if (!lock.rowCount) return { ok: false, reason: 'not_found' };
    const { rows } = await client.query(
      'SELECT COUNT(*)::int AS count, COALESCE(SUM(OCTET_LENGTH(file_data)), 0)::bigint AS bytes FROM notes WHERE community_code = $1',
      [code]
    );
    if (rows[0].count >= MAX_NOTES_PER_COMMUNITY) {
      return { ok: false, reason: 'note_limit' };
    }
    if (Number(rows[0].bytes) + incomingBytes > MAX_ATTACHMENT_TOTAL_BYTES) {
      return { ok: false, reason: 'storage_limit' };
    }
    await client.query(
      `INSERT INTO notes(id, community_code, title, body, author, author_id, file_name, file_mime, file_data, ts)
       VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        noteRecord.id,
        code,
        noteRecord.title,
        noteRecord.body,
        noteRecord.author,
        noteRecord.authorId,
        noteRecord.fileName,
        noteRecord.fileMime,
        fileBuffer,
        noteRecord.ts,
      ]
    );
    await touchCommunity(client, code);
    return { ok: true };
  });
}

async function deleteNote(code, noteId) {
  if (!USE_POSTGRES) {
    const community = normalizeFileCommunity(fileDb.communities[code]);
    if (!community) return false;
    const before = community.notes.length;
    community.notes = community.notes.filter((n) => String(n.id) !== String(noteId));
    if (community.notes.length === before) return false;
    community.updatedAt = Date.now();
    debouncedFileSave();
    return true;
  }
  return withTransaction(async (client) => {
    const deleted = await client.query(
      'DELETE FROM notes WHERE community_code = $1 AND id = $2',
      [code, String(noteId)]
    );
    if (!deleted.rowCount) return false;
    await touchCommunity(client, code);
    return true;
  });
}

async function upsertCustomQuiz(code, quiz) {
  const date = quiz.date || todayKey();
  if (!USE_POSTGRES) {
    const community = normalizeFileCommunity(fileDb.communities[code]);
    if (!community) return false;
    community.customQuizzes = (community.customQuizzes || []).filter(
      (item) => !(item.topic.toLowerCase() === quiz.topic.toLowerCase() && item.date === date)
    );
    community.customQuizzes.push({
      topic: quiz.topic,
      date,
      questions: quiz.questions,
      source: quiz.source || 'host',
      createdBy: quiz.createdBy,
    });
    community.updatedAt = Date.now();
    debouncedFileSave();
    return true;
  }
  return withTransaction(async (client) => {
    await client.query(
      'DELETE FROM custom_quizzes WHERE community_code = $1 AND date = $2 AND LOWER(topic) = LOWER($3)',
      [code, date, quiz.topic]
    );
    await client.query(
      `INSERT INTO custom_quizzes(community_code, topic, date, questions, source, created_by)
       VALUES($1, $2, $3, $4, $5, $6)
       ON CONFLICT(community_code, topic, date) DO UPDATE
         SET questions = EXCLUDED.questions, source = EXCLUDED.source, created_by = EXCLUDED.created_by`,
      [code, quiz.topic, date, JSON.stringify(quiz.questions), quiz.source || 'host', quiz.createdBy]
    );
    await touchCommunity(client, code);
    return true;
  });
}

async function upsertWeeklySnapshot(code, week, snapshot, createdAt = Date.now()) {
  if (!USE_POSTGRES) {
    const community = normalizeFileCommunity(fileDb.communities[code]);
    if (!community) return false;
    const idx = community.weeklySnapshots.findIndex((s) => s.week === week);
    if (idx >= 0) community.weeklySnapshots[idx] = { week, snapshot, createdAt };
    else community.weeklySnapshots.push({ week, snapshot, createdAt });
    community.updatedAt = Date.now();
    debouncedFileSave();
    return true;
  }
  return withTransaction(async (client) => {
    await client.query(
      `INSERT INTO weekly_snapshots(community_code, week, snapshot, created_at)
       VALUES($1, $2, $3, $4)
       ON CONFLICT(community_code, week) DO UPDATE
         SET snapshot = EXCLUDED.snapshot, created_at = EXCLUDED.created_at`,
      [code, week, JSON.stringify(snapshot), createdAt]
    );
    await touchCommunity(client, code);
    return true;
  });
}

async function health() {
  if (USE_POSTGRES) {
    await pool.query('SELECT 1');
    const { rows } = await pool.query('SELECT COUNT(*)::int AS count FROM communities');
    return { ok: true, db: 'postgres', communities: rows[0].count };
  }
  return { ok: true, db: 'file', communities: Object.keys(fileDb.communities).length };
}

function isPostgres() {
  return USE_POSTGRES;
}

module.exports = {
  init,
  close,
  getCommunity,
  getCommunityMeta,
  getMemberByToken,
  getNoteFile,
  getMemberReview,
  createCommunity,
  deleteCommunity,
  updateCommunityMeta,
  rolloverCommunity,
  addMember,
  removeMember,
  transferHost,
  upsertScore,
  addRecommendation,
  castVote,
  addNote,
  deleteNote,
  upsertCustomQuiz,
  upsertWeeklySnapshot,
  health,
  isPostgres,
  MAX_ATTACHMENT_BYTES,
  MAX_NOTES_PER_COMMUNITY,
  MAX_ATTACHMENT_TOTAL_BYTES,
  MAX_MEMBERS,
  DEFAULT_TIMEZONE,
  isValidTimezone,
  todayKey,
  shiftDateKey,
  weekKey,
  isSaturday,
  newCode,
  newId,
  newToken,
  clampSecs,
  emptyVoteState,
  publicCommunity,
  addMemberResult,
  weeklyScore,
};
