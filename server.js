'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function loadEnvFile(filePath, protectedKeys) {
  let raw;
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const match = trimmed.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (!match) continue;
    const key = match[1];
    if (protectedKeys.has(key)) continue;
    let value = match[2].trim();
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

if (require.main === module) {
  // Load .env then .env.local without overriding explicit shell/host env vars.
  const initialEnvKeys = new Set(Object.keys(process.env));
  loadEnvFile(path.join(__dirname, '.env'), initialEnvKeys);
  loadEnvFile(path.join(__dirname, '.env.local'), initialEnvKeys);
}

const Store = require('./db');
const BANK = require('./questions');

const PORT = Number(process.env.PORT) || 3000;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const GEMINI_MODEL = (process.env.GEMINI_MODEL || 'gemini-2.5-flash').trim() || 'gemini-2.5-flash';
const BUILT_IN_TOPICS = Object.keys(BANK);
const MAX_JSON_BYTES = 20 * 1024;
const MAX_UPLOAD_BODY_BYTES = 3 * 1024 * 1024;
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME_BY_EXT = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
};

const STATIC_ASSETS = {
  '/': { file: 'index.html', contentType: 'text/html; charset=utf-8', cacheControl: 'no-cache' },
  '/index.html': { file: 'index.html', contentType: 'text/html; charset=utf-8', cacheControl: 'no-cache' },
  '/styles.css': { file: 'styles.css', contentType: 'text/css; charset=utf-8', cacheControl: 'public, max-age=300' },
  '/app.js': { file: 'app.js', contentType: 'application/javascript; charset=utf-8', cacheControl: 'public, max-age=300' },
  '/bank.js': { file: 'bank.js', contentType: 'application/javascript; charset=utf-8', cacheControl: 'public, max-age=300' },
  '/manifest.json': { file: 'manifest.json', contentType: 'application/manifest+json; charset=utf-8', cacheControl: 'no-cache' },
  '/sw.js': { file: 'sw.js', contentType: 'application/javascript; charset=utf-8', cacheControl: 'no-cache' },
  '/icon.svg': { file: 'icon.svg', contentType: 'image/svg+xml', cacheControl: 'public, max-age=86400' },
};

const staticCache = new Map();

function loadStaticAsset(asset) {
  if (IS_PRODUCTION && staticCache.has(asset.file)) {
    return staticCache.get(asset.file);
  }
  const filePath = path.join(PUBLIC_DIR, asset.file);
  if (!fs.existsSync(filePath)) return null;
  const body = fs.readFileSync(filePath);
  const etag = '"' + crypto.createHash('sha1').update(body).digest('hex').slice(0, 16) + '"';
  const entry = { body, etag, contentType: asset.contentType, cacheControl: asset.cacheControl };
  if (IS_PRODUCTION) staticCache.set(asset.file, entry);
  return entry;
}

/* ---------------- rate limiting ---------------- */

const RATE_LIMITS = {
  create: { max: Number(process.env.RATE_LIMIT_CREATE) || 15, windowMs: 60_000 },
  join: { max: Number(process.env.RATE_LIMIT_JOIN) || 30, windowMs: 60_000 },
  gemini: { max: Number(process.env.RATE_LIMIT_GEMINI) || 5, windowMs: 60_000 },
};

function createRateLimiter() {
  const buckets = new Map();
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of buckets) {
      if (entry.resetAt <= now) buckets.delete(key);
    }
  }, 60_000);
  if (typeof cleanupTimer.unref === 'function') cleanupTimer.unref();

  return function check(bucketName, ip) {
    const cfg = RATE_LIMITS[bucketName];
    if (!cfg) return { allowed: true, retryAfter: 0 };
    const now = Date.now();
    const key = `${bucketName}:${ip}`;
    let entry = buckets.get(key);
    if (!entry || entry.resetAt <= now) {
      if (buckets.size > 5000) {
        for (const [k, v] of buckets) {
          if (v.resetAt <= now) buckets.delete(k);
        }
      }
      entry = { count: 0, resetAt: now + cfg.windowMs };
      buckets.set(key, entry);
    }
    if (entry.count >= cfg.max) {
      return { allowed: false, retryAfter: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
    }
    entry.count++;
    return { allowed: true, retryAfter: 0 };
  };
}

function getClientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (forwarded) return String(forwarded).split(',')[0].trim();
  return req.socket?.remoteAddress || 'unknown';
}

/* ---------------- helpers ---------------- */

function httpError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function hash(value) {
  let result = 2166136261;
  for (let i = 0; i < value.length; i++) {
    result ^= value.charCodeAt(i);
    result = Math.imul(result, 16777619);
  }
  return result >>> 0;
}

function rnd(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function deterministicQuestions(bank, code, topic, date = Store.todayKey(), count = 5) {
  if (!Array.isArray(bank) || bank.length < count) {
    throw httpError('No quiz is available for this topic yet. Ask the host to add custom questions.', 404);
  }
  const random = rnd(hash(code + '|' + topic + '|' + date));
  const indexes = [...bank.keys()];
  for (let i = indexes.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [indexes[i], indexes[j]] = [indexes[j], indexes[i]];
  }
  return indexes.slice(0, count).map((index) => ({
    q: bank[index][0],
    opts: bank[index][1],
    ans: bank[index][2],
  }));
}

function extractToken(req, url, body) {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string') {
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (match && match[1].trim()) return match[1].trim();
  }
  if (body && typeof body.token === 'string' && body.token.trim()) return body.token.trim();
  const queryToken = url.searchParams.get('token');
  if (queryToken && queryToken.trim()) return queryToken.trim();
  return '';
}

function requireHost(community, member) {
  if (member.id !== community.hostId) throw httpError('Host only', 403);
}

function requireHostOrAuthor(community, member, authorId) {
  if (member.id !== community.hostId && member.id !== authorId) {
    throw httpError('Only the author or host can delete this note.', 403);
  }
}

function getQuizBank(community, topic, today = Store.todayKey(community.timezone)) {
  if (!topic) return null;
  if (BANK[topic]) return BANK[topic];
  const custom = (community.customQuizzes || []).find(
    (quiz) => quiz.topic.toLowerCase() === topic.toLowerCase() && quiz.date === today
  );
  return custom ? custom.questions.map((question) => [question.q, question.opts, question.ans]) : null;
}

function validateCustomQuestions(questions) {
  if (!Array.isArray(questions) || questions.length !== 5) return false;
  return questions.every((q) => {
    if (!q || typeof q.q !== 'string' || !q.q.trim() || q.q.trim().length > 300) return false;
    if (!Array.isArray(q.opts) || q.opts.length !== 4) return false;
    if (q.opts.some((opt) => typeof opt !== 'string' || !opt.trim() || opt.trim().length > 160)) return false;
    return Number.isInteger(q.ans) && q.ans >= 0 && q.ans <= 3;
  });
}

function normalizeCustomQuestions(questions) {
  return questions.map((q) => ({
    q: q.q.trim().slice(0, 300),
    opts: q.opts.map((opt) => opt.trim().slice(0, 160)),
    ans: q.ans,
  }));
}

async function generateGeminiQuiz(promptText) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent?key=${encodeURIComponent(process.env.GEMINI_API_KEY)}`;
  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({
        contents: [
          {
            parts: [{ text: promptText }],
          },
        ],
        generationConfig: { responseMimeType: 'application/json' },
      }),
    });
  } catch {
    throw httpError('Question generation is temporarily unavailable; the host can add questions manually.', 503);
  }
  if (!response.ok) {
    throw httpError('Question generation is temporarily unavailable; the host can add questions manually.', 503);
  }
  const payload = await response.json();
  let questions;
  try {
    questions = JSON.parse(payload.candidates?.[0]?.content?.parts?.[0]?.text);
  } catch {
    throw httpError('Question generator returned an invalid quiz.', 503);
  }
  if (!validateCustomQuestions(questions)) {
    throw httpError('Question generator returned an invalid quiz.', 503);
  }
  return normalizeCustomQuestions(questions);
}

async function generateGeminiQuizForTopic(topic) {
  return generateGeminiQuiz(
    `Create exactly 5 clear multiple-choice quiz questions about ${topic}. Return only a JSON array of objects with keys q (string), opts (array of four distinct strings), and ans (zero-based integer index 0 to 3).`
  );
}

async function generateGeminiQuizFromNote(noteTitle, noteText) {
  return generateGeminiQuiz(
    `Create exactly 5 clear multiple-choice quiz questions grounded strictly in the following study note. Do not invent facts outside the note. Return only a JSON array of objects with keys q (string), opts (array of four distinct strings), and ans (zero-based integer index 0 to 3).\n\nNote title: ${noteTitle}\n\nNote content:\n${noteText}`
  );
}

function scoreAnswers(questions, answers) {
  if (!Array.isArray(answers) || answers.length !== questions.length) {
    throw httpError('Submit one answer for every question.', 400);
  }
  let score = 0;
  let correct = 0;
  const review = [];
  for (let index = 0; index < questions.length; index++) {
    const answer = answers[index];
    const userIndex = answer && answer.index !== '' && answer.index !== null && answer.index !== undefined
      ? Number(answer.index)
      : NaN;
    if (!Number.isInteger(userIndex) || userIndex < -1 || userIndex > 3) {
      throw httpError('Invalid answer sequence.', 400);
    }
    const correctIndex = questions[index].ans;
    const isCorrect = userIndex === correctIndex;
    if (isCorrect) {
      score += 10 + Store.clampSecs(answer.secsLeft);
      correct++;
    }
    review.push({
      q: questions[index].q,
      opts: questions[index].opts,
      userIndex,
      correctIndex,
      isCorrect,
    });
  }
  return { score, total: questions.length * 40, correct, review };
}

function safeFileName(name) {
  return path.basename(String(name || 'attachment')).replace(/[\r\n"\\]/g, '_').slice(0, 120) || 'attachment';
}

function weeklyBoard(community, week, timeZone = community.timezone || Store.DEFAULT_TIMEZONE) {
  const today = Store.todayKey(timeZone);
  return community.members
    .map((member) => {
      const results = Object.entries(member.results || {}).filter(
        ([date]) => Store.weekKey(date, timeZone) === week
      );
      const played = new Set(Object.keys(member.results || {}));
      let streak = 0;
      let cursor = played.has(today) ? today : Store.shiftDateKey(today, -1);
      while (played.has(cursor)) {
        streak++;
        cursor = Store.shiftDateKey(cursor, -1);
      }
      return {
        id: member.id,
        name: member.name,
        role: member.role,
        pts: results.reduce((sum, [, result]) => sum + (result.score || 0), 0),
        daysPlayed: results.length,
        streak,
      };
    })
    .sort((a, b) => b.pts - a.pts || a.name.localeCompare(b.name));
}

async function readJson(req, limit) {
  const chunks = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > limit) throw httpError('Request body too large', 413);
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw httpError('JSON body must be an object', 400);
    }
    return parsed;
  } catch (error) {
    if (error.status) throw error;
    throw httpError('Invalid JSON body', 400);
  }
}

function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
}

function sendJson(res, status, value, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(JSON.stringify(value));
}

function applyRateLimit(checkLimit, bucket, req, res) {
  const result = checkLimit(bucket, getClientIp(req));
  if (!result.allowed) {
    sendJson(
      res,
      429,
      { error: 'Too many requests. Please wait a moment and try again.' },
      { 'Retry-After': String(result.retryAfter) }
    );
    return false;
  }
  return true;
}

/* ---------------- HTTP server ---------------- */

function createServer() {
  const checkLimit = createRateLimiter();

  return http.createServer(async (req, res) => {
    setSecurityHeaders(res);
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,HEAD,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      return res.end();
    }

    let url;
    try {
      url = new URL(req.url || '/', 'http://localhost');
    } catch {
      return sendJson(res, 400, { error: 'Malformed URL' });
    }

    if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname === '/favicon.ico') {
      res.writeHead(204);
      return res.end();
    }

    // Serve allowlisted static files from public/
    if ((req.method === 'GET' || req.method === 'HEAD') && Object.hasOwn(STATIC_ASSETS, url.pathname)) {
      const asset = loadStaticAsset(STATIC_ASSETS[url.pathname]);
      if (!asset) return sendJson(res, 404, { error: 'Asset not found' });
      const headers = {
        'Content-Type': asset.contentType,
        'Cache-Control': asset.cacheControl,
        ETag: asset.etag,
      };
      if (req.headers['if-none-match'] === asset.etag) {
        res.writeHead(304, headers);
        return res.end();
      }
      res.writeHead(200, { ...headers, 'Content-Length': asset.body.length });
      return res.end(req.method === 'HEAD' ? undefined : asset.body);
    }

    let body = {};
    if (req.method === 'POST') {
      try {
        body = await readJson(req, url.pathname === '/api/note/upload' ? MAX_UPLOAD_BODY_BYTES : MAX_JSON_BYTES);
      } catch (error) {
        return sendJson(res, error.status || 400, { error: error.message });
      }
    }

    let pathParts;
    try {
      pathParts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    } catch {
      return sendJson(res, 400, { error: 'Malformed URL encoding' });
    }

    try {
      // Public endpoints
      if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname === '/api/ping') {
        if (req.method === 'HEAD') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          return res.end();
        }
        return sendJson(res, 200, { ok: true, ts: Date.now() });
      }

      if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname === '/api/health') {
        const health = await Store.health();
        if (req.method === 'HEAD') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          return res.end();
        }
        return sendJson(res, 200, health);
      }

      if (req.method === 'GET' && url.pathname === '/api/topics') {
        return sendJson(res, 200, { topics: BUILT_IN_TOPICS });
      }

      if (req.method === 'POST' && url.pathname === '/api/create') {
        if (!applyRateLimit(checkLimit, 'create', req, res)) return;
        const name = String(body.name || '').trim().slice(0, 60);
        const userName = String(body.userName || '').trim().slice(0, 40);
        if (!name || !userName) throw httpError('name and userName required', 400);

        const token = Store.newToken();
        const id = Store.newId();
        const now = Date.now();
        const timezone = body.timezone && Store.isValidTimezone(String(body.timezone).trim())
          ? String(body.timezone).trim()
          : Store.DEFAULT_TIMEZONE;
        let community = null;
        for (let attempt = 0; attempt < 8; attempt++) {
          const roomCode = Store.newCode();
          const candidate = {
            code: roomCode,
            name,
            hostId: id,
            todayTopic: null,
            tomorrowTopic: null,
            rolloverDate: Store.todayKey(timezone),
            timezone,
            topics: [],
            votes: {},
            notes: [],
            customQuizzes: [],
            weeklySnapshots: [],
            created: now,
            updatedAt: now,
            members: [{ id, name: userName, role: 'host', results: {}, token, joinedAt: now }],
          };
          if (await Store.createCommunity(candidate)) {
            community = candidate;
            break;
          }
        }
        if (!community) throw httpError('Could not allocate a unique room code. Please retry.', 503);
        return sendJson(res, 201, {
          code: community.code,
          token,
          memberId: id,
          community: Store.publicCommunity(community),
        });
      }

      if (req.method === 'POST' && url.pathname === '/api/join') {
        if (!applyRateLimit(checkLimit, 'join', req, res)) return;
        const joinCode = String(body.code || '').trim().toUpperCase();
        const userName = String(body.userName || '').trim().slice(0, 40);
        if (!joinCode || !userName) throw httpError('code and userName required', 400);
        const token = Store.newToken();
        const id = Store.newId();
        const joined = await Store.addMember(joinCode, {
          id,
          name: userName,
          role: 'member',
          results: {},
          token,
          joinedAt: Date.now(),
        });
        if (!joined.ok) {
          if (joined.reason === 'not_found') throw httpError('Community not found', 404);
          if (joined.reason === 'full') throw httpError('Community is full (50 max)', 403);
          throw httpError('Unable to join community', 400);
        }
        const community = await Store.getCommunity(joinCode);
        return sendJson(res, 201, {
          code: community.code,
          token,
          memberId: id,
          community: Store.publicCommunity(community),
        });
      }

      // Authenticated community routes
      const code = pathParts[0] === 'api' && pathParts[1] === 'communities'
        ? (pathParts[2] || '').toUpperCase()
        : String(body.code || '').trim().toUpperCase();
      if (!code || !/^[A-Z0-9]{4,20}$/.test(code)) throw httpError('Route not found', 404);

      const meta = await Store.getCommunityMeta(code);
      if (!meta) throw httpError('Community not found', 404);

      const token = extractToken(req, url, body);
      const member = await Store.getMemberByToken(code, token);
      if (!member) throw httpError('Invalid token', 401);

      const tz = meta.timezone || Store.DEFAULT_TIMEZONE;
      const today = Store.todayKey(tz);
      let rolled = false;
      if (meta.rolloverDate !== today) {
        rolled = await Store.rolloverCommunity(code, today);
      }

      // Lightweight change-detection state endpoint
      if (req.method === 'GET' && pathParts[0] === 'api' && pathParts[1] === 'communities' && pathParts[3] === 'state') {
        const currentMeta = rolled ? await Store.getCommunityMeta(code) : meta;
        const sinceParam = url.searchParams.get('since');
        if (sinceParam !== null && !rolled && sinceParam === String(currentMeta.updatedAt)) {
          return sendJson(res, 200, { unchanged: true, updatedAt: currentMeta.updatedAt, memberId: member.id });
        }
        const community = await Store.getCommunity(code);
        return sendJson(res, 200, {
          unchanged: false,
          updatedAt: community.updatedAt,
          memberId: member.id,
          community: Store.publicCommunity(community),
        });
      }

      if (req.method === 'GET' && pathParts[0] === 'api' && pathParts[1] === 'communities' && pathParts[3] === 'notes' && pathParts[5] === 'file') {
        const file = await Store.getNoteFile(code, pathParts[4]);
        if (!file) throw httpError('Attachment not found', 404);
        res.writeHead(200, {
          'Content-Type': file.fileMime || 'application/octet-stream',
          'Content-Length': file.data.length,
          'Content-Disposition': `attachment; filename="${safeFileName(file.fileName)}"`,
          'Cache-Control': 'private, no-store',
        });
        return res.end(file.data);
      }

      const community = await Store.getCommunity(code);
      if (!community) throw httpError('Community not found', 404);

      if (req.method === 'POST' && url.pathname === '/api/timezone') {
        requireHost(community, member);
        const nextTz = String(body.timezone || '').trim();
        if (!Store.isValidTimezone(nextTz)) {
          throw httpError('Choose a valid IANA timezone (for example Asia/Kolkata or UTC).', 400);
        }
        await Store.updateCommunityMeta(code, { timezone: nextTz });
        const nextToday = Store.todayKey(nextTz);
        if (community.rolloverDate !== nextToday) {
          await Store.rolloverCommunity(code, nextToday);
        }
        const updated = await Store.getCommunity(code);
        return sendJson(res, 200, { ok: true, timezone: nextTz, community: Store.publicCommunity(updated) });
      }

      if (req.method === 'POST' && url.pathname === '/api/topic') {
        requireHost(community, member);
        const topic = String(body.topic || '').trim().slice(0, 60);
        if (!topic) throw httpError('Topic required', 400);
        await Store.updateCommunityMeta(code, body.tomorrow ? { tomorrowTopic: topic } : { todayTopic: topic });
        const updated = await Store.getCommunity(code);
        return sendJson(res, 200, { ok: true, community: Store.publicCommunity(updated) });
      }

      if (req.method === 'POST' && url.pathname === '/api/topic/lock') {
        requireHost(community, member);
        const recs = (community.topics || []).filter((topic) => topic.date === today);
        if (!recs.length) throw httpError('No recommendations to lock', 400);
        const top = recs.reduce((best, topic) => (topic.votes > best.votes ? topic : best));
        await Store.updateCommunityMeta(code, { tomorrowTopic: top.name });
        const updated = await Store.getCommunity(code);
        return sendJson(res, 200, { ok: true, tomorrowTopic: top.name, community: Store.publicCommunity(updated) });
      }

      if (req.method === 'POST' && url.pathname === '/api/recommend') {
        const name = String(body.name || '').trim().slice(0, 60);
        if (!name) throw httpError('Topic name required', 400);
        const result = await Store.addRecommendation(code, member.id, name, today);
        if (!result.ok) {
          if (result.reason === 'duplicate') throw httpError('Already recommended today', 409);
          throw httpError('Unable to add recommendation', 400);
        }
        const updated = await Store.getCommunity(code);
        return sendJson(res, 200, { ok: true, community: Store.publicCommunity(updated) });
      }

      if (req.method === 'POST' && url.pathname === '/api/vote') {
        const name = String(body.topic || '').trim();
        if (!name) throw httpError('Topic required', 400);
        const result = await Store.castVote(code, member.id, name, today);
        if (!result.ok) {
          if (result.reason === 'topic_not_found') throw httpError('Topic not found', 404);
          if (result.reason === 'duplicate') throw httpError('Already voted for this', 409);
          throw httpError('Unable to record vote', 400);
        }
        const updated = await Store.getCommunity(code);
        return sendJson(res, 200, { ok: true, community: Store.publicCommunity(updated) });
      }

      if (req.method === 'GET' && pathParts[0] === 'api' && pathParts[1] === 'communities' && pathParts[3] === 'quiz') {
        if (!community.todayTopic) throw httpError('No topic set', 400);
        if (member.results[today]) throw httpError('Already played today', 409);
        let bank = getQuizBank(community, community.todayTopic, today);
        if (!bank && process.env.GEMINI_API_KEY) {
          if (!applyRateLimit(checkLimit, 'gemini', req, res)) return;
          const generated = await generateGeminiQuizForTopic(community.todayTopic);
          await Store.upsertCustomQuiz(code, {
            topic: community.todayTopic,
            date: today,
            questions: generated,
            source: 'gemini',
            createdBy: 'ai',
          });
          bank = generated.map((q) => [q.q, q.opts, q.ans]);
        }
        const questions = deterministicQuestions(bank, community.code, community.todayTopic, today);
        return sendJson(res, 200, {
          topic: community.todayTopic,
          questions: questions.map(({ ans, ...question }) => question),
        });
      }

      if (req.method === 'POST' && url.pathname === '/api/score') {
        if (!community.todayTopic) throw httpError('No topic set', 400);
        if (member.results[today]) throw httpError('Already played today', 409);
        const questions = deterministicQuestions(
          getQuizBank(community, community.todayTopic, today),
          community.code,
          community.todayTopic,
          today
        );
        const { review, ...result } = scoreAnswers(questions, body.answers);
        const inserted = await Store.upsertScore(code, member.id, today, result.score, result.total, {
          onlyIfAbsent: true,
        });
        if (!inserted) throw httpError('Already played today', 409);
        return sendJson(res, 200, { ok: true, result, review });
      }

      if (req.method === 'POST' && url.pathname === '/api/note/upload') {
        if (!body.fileName) throw httpError('fileName required', 400);
        const fileName = safeFileName(body.fileName);
        const fileMime = MIME_BY_EXT[path.extname(fileName).toLowerCase()];
        if (!fileMime) throw httpError('Allowed files: PDF, PNG, JPG, TXT, MD', 400);
        const data = String(body.data || '').replace(/^data:[^,]*;base64,/, '');
        if (!/^[A-Za-z0-9+/]*={0,2}$/.test(data)) throw httpError('Invalid base64 attachment', 400);
        const bytes = Buffer.from(data, 'base64');
        if (!bytes.length || bytes.length > Store.MAX_ATTACHMENT_BYTES) {
          throw httpError('Attachment must be no larger than 2 MB', 400);
        }
        const note = {
          id: `${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
          title: String(body.title || '').trim().slice(0, 100) || fileName,
          body: String(body.body || '').slice(0, 2000),
          author: member.name,
          authorId: member.id,
          fileName,
          fileMime,
          fileData: bytes.toString('base64'),
          ts: Date.now(),
        };
        await Store.addNote(code, note);
        const updated = await Store.getCommunity(code);
        return sendJson(res, 201, { ok: true, community: Store.publicCommunity(updated), noteId: note.id });
      }

      if (req.method === 'POST' && url.pathname === '/api/note') {
        const title = String(body.title || '').trim().slice(0, 100);
        const fileName = body.file ? safeFileName(body.file) : null;
        if (!title && !fileName) throw httpError('Title or file required', 400);
        const note = {
          id: `${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
          title: title || fileName,
          body: String(body.body || '').slice(0, 2000),
          author: member.name,
          authorId: member.id,
          fileName,
          fileMime: null,
          fileData: null,
          ts: Date.now(),
        };
        await Store.addNote(code, note);
        const updated = await Store.getCommunity(code);
        return sendJson(res, 201, { ok: true, community: Store.publicCommunity(updated), noteId: note.id });
      }

      if (req.method === 'POST' && url.pathname === '/api/note/generate-quiz') {
        requireHost(community, member);
        const noteId = String(body.noteId || '');
        const note = (community.notes || []).find((item) => item.id === noteId);
        if (!note) throw httpError('Note not found', 404);
        let sourceText = `${note.title || ''}\n\n${note.body || ''}`.trim();
        if (note.hasFile && note.fileName) {
          const ext = path.extname(note.fileName).toLowerCase();
          if (ext === '.txt' || ext === '.md') {
            const file = await Store.getNoteFile(code, note.id);
            if (file && file.data) {
              sourceText = `${sourceText}\n\n${file.data.toString('utf8')}`.trim();
            }
          }
        }
        sourceText = sourceText.slice(0, 12000);
        if (!sourceText) throw httpError('This note has no text content to generate a quiz from.', 400);
        if (!process.env.GEMINI_API_KEY) {
          throw httpError('GEMINI_API_KEY is not configured. Add it in your environment settings or enter questions manually.', 503);
        }
        if (!applyRateLimit(checkLimit, 'gemini', req, res)) return;
        const questions = await generateGeminiQuizFromNote(note.title, sourceText);
        return sendJson(res, 200, {
          ok: true,
          topic: String(note.title || 'Study Note Quiz').trim().slice(0, 60),
          questions,
        });
      }

      if (req.method === 'POST' && url.pathname === '/api/note/delete') {
        const noteId = String(body.noteId || '');
        const note = (community.notes || []).find((item) => item.id === noteId);
        if (!note) throw httpError('Note not found', 404);
        requireHostOrAuthor(community, member, note.authorId);
        await Store.deleteNote(code, note.id);
        const updated = await Store.getCommunity(code);
        return sendJson(res, 200, { ok: true, community: Store.publicCommunity(updated) });
      }

      if (req.method === 'GET' && pathParts[0] === 'api' && pathParts[1] === 'communities' && pathParts[3] === 'report') {
        const currentWeek = Store.weekKey(new Date(), tz);
        const weekParam = url.searchParams.get('week');
        const week = weekParam && /^\d{4}-W\d{1,2}$/.test(weekParam) ? weekParam : currentWeek;
        const board = weeklyBoard(community, week, tz);
        const existingWeeks = new Set((community.weeklySnapshots || []).map((item) => item.week));
        const completedWeeks = new Set(
          community.members.flatMap((item) =>
            Object.keys(item.results || {})
              .map((date) => Store.weekKey(date, tz))
              .filter((itemWeek) => itemWeek !== currentWeek)
          )
        );
        for (const completedWeek of completedWeeks) {
          if (!existingWeeks.has(completedWeek)) {
            await Store.upsertWeeklySnapshot(code, completedWeek, { board: weeklyBoard(community, completedWeek, tz) }, Date.now());
            existingWeeks.add(completedWeek);
          }
        }
        if (week !== currentWeek && !existingWeeks.has(week)) {
          await Store.upsertWeeklySnapshot(code, week, { board }, Date.now());
          existingWeeks.add(week);
        }
        const refreshed = existingWeeks.size !== (community.weeklySnapshots || []).length
          ? await Store.getCommunity(code)
          : community;
        const history = (refreshed.weeklySnapshots || [])
          .filter((item) => item.week !== week)
          .sort((a, b) => b.week.localeCompare(a.week));
        return sendJson(res, 200, { week, isSaturday: Store.isSaturday(tz), board, history });
      }

      if (req.method === 'POST' && url.pathname === '/api/leave') {
        if (member.id === community.hostId) {
          throw httpError('Transfer host first, or delete the community.', 403);
        }
        await Store.removeMember(code, member.id);
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'POST' && url.pathname === '/api/kick') {
        requireHost(community, member);
        const targetId = String(body.memberId || '');
        const target = community.members.find((item) => item.id === targetId);
        if (!target || target.id === community.hostId) throw httpError('Member not found', 404);
        await Store.removeMember(code, target.id);
        const updated = await Store.getCommunity(code);
        return sendJson(res, 200, { ok: true, community: Store.publicCommunity(updated) });
      }

      if (req.method === 'POST' && url.pathname === '/api/transfer-host') {
        requireHost(community, member);
        const targetId = String(body.memberId || '');
        if (!targetId || targetId === member.id) throw httpError('Choose another member to transfer host.', 400);
        const transferred = await Store.transferHost(code, member.id, targetId);
        if (!transferred.ok) throw httpError('Member not found', 404);
        const updated = await Store.getCommunity(code);
        return sendJson(res, 200, { ok: true, community: Store.publicCommunity(updated) });
      }

      if (req.method === 'POST' && url.pathname === '/api/delete-community') {
        requireHost(community, member);
        await Store.deleteCommunity(code);
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'POST' && url.pathname === '/api/custom-quiz') {
        requireHost(community, member);
        const topic = String(body.topic || '').trim().slice(0, 60);
        if (!topic || BUILT_IN_TOPICS.some((t) => t.toLowerCase() === topic.toLowerCase())) {
          throw httpError('Choose a custom topic name.', 400);
        }
        if (!validateCustomQuestions(body.questions)) {
          throw httpError('Add exactly five questions with four options and a correct answer each.', 400);
        }
        await Store.upsertCustomQuiz(code, {
          topic,
          date: today,
          questions: normalizeCustomQuestions(body.questions),
          source: 'host',
          createdBy: member.id,
        });
        const updated = await Store.getCommunity(code);
        return sendJson(res, 200, { ok: true, community: Store.publicCommunity(updated) });
      }

      return sendJson(res, 404, { error: 'Route not found' });
    } catch (error) {
      return sendJson(res, error.status || 500, { error: error.message || 'Internal server error' });
    }
  });
}

async function startServer(port = PORT, host = '0.0.0.0') {
  await Store.init();
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  return server;
}

async function shutdown(server, signal) {
  if (server?.listening) await new Promise((resolve) => server.close(resolve));
  await Store.close();
  if (signal) process.exit(0);
}

if (require.main === module) {
  startServer()
    .then((server) => {
      console.log(`QuizHive backend listening on http://0.0.0.0:${server.address().port} (storage: ${Store.isPostgres() ? 'postgres' : 'file'})`);
      for (const signal of ['SIGINT', 'SIGTERM']) {
        process.once(signal, () =>
          shutdown(server, signal).catch((error) => {
            console.error(error);
            process.exit(1);
          })
        );
      }
    })
    .catch((error) => {
      console.error('QuizHive startup failed:', error);
      process.exit(1);
    });
}

module.exports = { createServer, startServer, shutdown, deterministicQuestions, scoreAnswers };
