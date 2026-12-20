'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const USE_PG_TEST = !!process.env.TEST_POSTGRES_URL;
let tempDir = null;
if (USE_PG_TEST) {
  process.env.DATABASE_URL = process.env.TEST_POSTGRES_URL;
  process.env.PGSSLMODE = process.env.PGSSLMODE || 'disable';
} else {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quizhive-test-'));
  process.env.QUIZHIVE_DB_FILE = path.join(tempDir, 'db.json');
  delete process.env.DATABASE_URL;
}

const Store = require('./db');
const BANK = require('./questions');
const { startServer, deterministicQuestions, stripCodeFences } = require('./server');

const SYLLABUS_TOPIC_COUNTS = {
  'Deep Learning': 35,
  'Generative AI': 35,
  'AI Governance & Policy': 30,
  'Smart Device Integration': 32,
  'AI Security & Adversarial ML': 35,
};
const SYLLABUS_TOPICS = Object.keys(SYLLABUS_TOPIC_COUNTS);

async function request(base, route, options = {}) {
  const response = await fetch(base + route, options);
  const contentType = response.headers.get('content-type') || '';
  const body = contentType.includes('application/json')
    ? await response.json()
    : Buffer.from(await response.arrayBuffer());
  return { response, body };
}

function post(body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  return { method: 'POST', headers, body: JSON.stringify(body) };
}

function bearer(token) {
  return { headers: { Authorization: `Bearer ${token}` } };
}

async function main() {
  const server = await startServer(0, '127.0.0.1');
  const base = `http://127.0.0.1:${server.address().port}`;
  const createdRooms = [];

  try {
    // 1. Static asset serving, PWA PNG icons, security headers & strict CSP
    for (const [assetPath, typeRegex] of [
      ['/', /text\/html/],
      ['/styles.css', /text\/css/],
      ['/app.js', /application\/javascript/],
      ['/bank.js', /application\/javascript/],
      ['/manifest.json', /application\/manifest\+json/],
      ['/sw.js', /application\/javascript/],
      ['/icon.svg', /image\/svg\+xml/],
      ['/icon-192.png', /image\/png/],
      ['/icon-512.png', /image\/png/],
      ['/og-image.png', /image\/png/],
    ]) {
      const asset = await request(base, assetPath);
      assert.equal(asset.response.status, 200, `${assetPath} should return 200`);
      assert.match(asset.response.headers.get('content-type'), typeRegex);
      assert.equal(asset.response.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(asset.response.headers.get('x-frame-options'), 'DENY');
      assert.equal(asset.response.headers.get('referrer-policy'), 'no-referrer');
      assert.ok(asset.response.headers.get('etag'));
    }

    const ogRes = await request(base, '/og-image.png');
    assert.equal(ogRes.response.status, 200);
    assert.match(ogRes.response.headers.get('content-type'), /image\/png/);
    assert.ok(ogRes.body.length > 0 && ogRes.body.length < 300 * 1024, 'og-image.png must be non-empty and < 300 KB');

    const htmlRes = await request(base, '/');
    const htmlStr = htmlRes.body.toString('utf8');
    assert.ok(htmlStr.includes('property="og:title"'), 'missing og:title');
    assert.ok(htmlStr.includes('property="og:description"'), 'missing og:description');
    assert.match(htmlStr, /property="og:image"\s+content="https:\/\/[^"]+\/og-image\.png"/, 'og:image must be an absolute https:// URL');
    assert.ok(htmlStr.includes('name="twitter:card"'), 'missing twitter:card');
    const csp = htmlRes.response.headers.get('content-security-policy') || '';
    const inlineMatch = htmlStr.match(/<script>([\s\S]*?)<\/script>/i);
    assert.ok(inlineMatch, 'expected inline zero-FOUC script in index.html');
    const expectedHash = crypto.createHash('sha256').update(inlineMatch[1]).digest('base64');
    assert.ok(csp.includes(`'sha256-${expectedHash}'`), 'CSP must include exact SHA-256 hash of inline script');
    assert.ok(csp.includes("default-src 'self'"));
    assert.ok(csp.includes("frame-ancestors 'none'"));

    // DB-free keep-alive ping
    const ping = await request(base, '/api/ping');
    assert.equal(ping.response.status, 200);
    assert.equal(ping.body.ok, true);
    assert.ok(Number.isFinite(ping.body.ts));

    // ETag 304 support
    const cssFirst = await request(base, '/styles.css');
    const css304 = await request(base, '/styles.css', {
      headers: { 'If-None-Match': cssFirst.response.headers.get('etag') },
    });
    assert.equal(css304.response.status, 304);

    // 2. Verify public/bank.js stays synced with questions.js and syllabus topics have explanations
    const bankScript = fs.readFileSync(path.join(__dirname, 'public', 'bank.js'), 'utf8');
    const sandbox = { window: {} };
    vm.runInNewContext(bankScript, sandbox);
    assert.deepEqual(JSON.parse(JSON.stringify(sandbox.window.QUIZHIVE_BANK)), BANK);

    // Strip markdown code fences helper check
    assert.equal(stripCodeFences('```json\n[{"q":"a"}]\n```'), '[{"q":"a"}]');
    assert.equal(stripCodeFences('```\n[1,2,3]\n```'), '[1,2,3]');

    // 3. Health & /api/topics including all 5 new syllabus topics
    const health = await request(base, '/api/health');
    assert.equal(health.response.status, 200);
    assert.equal(health.body.ok, true);
    assert.equal(health.body.db, USE_PG_TEST ? 'postgres' : 'file');

    const topicsRes = await request(base, '/api/topics');
    assert.equal(topicsRes.response.status, 200);
    assert.deepEqual(topicsRes.body.topics, Object.keys(BANK));
    assert.equal(topicsRes.body.topics.length, 15);
    for (const topic of SYLLABUS_TOPICS) {
      assert.ok(topicsRes.body.topics.includes(topic), `missing topic ${topic}`);
      assert.equal(BANK[topic].length, SYLLABUS_TOPIC_COUNTS[topic], `${topic} must have ${SYLLABUS_TOPIC_COUNTS[topic]} MCQs`);
      const seenPrompts = new Set();
      for (const [q, opts, ans, explanation, unit] of BANK[topic]) {
        assert.ok(typeof q === 'string' && q.length > 5);
        const normPrompt = q.trim().toLowerCase();
        assert.ok(!seenPrompts.has(normPrompt), `duplicate prompt in ${topic}: ${q}`);
        seenPrompts.add(normPrompt);
        assert.ok(Array.isArray(opts) && opts.length === 4 && opts.every((o) => typeof o === 'string' && o.trim().length > 0));
        assert.ok(Number.isInteger(ans) && ans >= 0 && ans <= 3);
        assert.ok(typeof explanation === 'string' && explanation.trim().length > 15, `missing explanation for ${topic}: ${q}`);
        assert.ok(typeof unit === 'string' && unit.startsWith('Unit '), `missing unit label for ${topic}: ${q}`);
      }
    }

    // 4. Create & join room
    const created = await request(base, '/api/create', post({ name: 'Test room', userName: 'Host' }));
    assert.equal(created.response.status, 201);
    const { code, token: hostToken, memberId: hostId } = created.body;
    createdRooms.push(code);
    assert.equal(created.body.community.members[0].id, hostId);
    assert.equal(created.body.community.members[0].token, undefined);

    const joined = await request(base, '/api/join', post({ code, userName: 'Player' }));
    assert.equal(joined.response.status, 201);
    const { token: playerToken, memberId: playerId } = joined.body;
    const roomUrl = `/api/communities/${code}`;

    // 5. Authorization: Bearer auth, room cache fast-path, and write invalidation
    const noAuth = await request(base, `${roomUrl}/state`);
    assert.equal(noAuth.response.status, 401);
    const badAuth = await request(base, `${roomUrl}/state`, bearer('invalid-token'));
    assert.equal(badAuth.response.status, 401);

    const stateOk = await request(base, `${roomUrl}/state`, bearer(hostToken));
    assert.equal(stateOk.response.status, 200);
    assert.equal(stateOk.body.unchanged, false);
    assert.equal(stateOk.body.memberId, hostId);
    assert.equal(stateOk.body.community.code, code);
    assert.equal(stateOk.body.community.timezone, 'Asia/Kolkata');

    // Poll with current updatedAt -> unchanged: true (served from in-memory roomCache)
    const cachedPoll = await request(
      base,
      `${roomUrl}/state?since=${encodeURIComponent(stateOk.body.updatedAt)}`,
      bearer(hostToken)
    );
    assert.equal(cachedPoll.response.status, 200);
    assert.equal(cachedPoll.body.unchanged, true);
    assert.equal(cachedPoll.body.memberId, hostId);
    assert.equal(cachedPoll.body.community, undefined);

    // Timezone update validation + cache invalidation check
    const badTz = await request(base, '/api/timezone', post({ code, timezone: 'Mars/Olympus' }, hostToken));
    assert.equal(badTz.response.status, 400);
    const nonHostTz = await request(base, '/api/timezone', post({ code, timezone: 'UTC' }, playerToken));
    assert.equal(nonHostTz.response.status, 403);
    const okTz = await request(base, '/api/timezone', post({ code, timezone: 'UTC' }, hostToken));
    assert.equal(okTz.response.status, 200);
    assert.equal(okTz.body.timezone, 'UTC');

    // Stale ?since= after mutation must NOT return unchanged: true
    const invalidatedPoll = await request(
      base,
      `${roomUrl}/state?since=${encodeURIComponent(stateOk.body.updatedAt)}`,
      bearer(hostToken)
    );
    assert.equal(invalidatedPoll.response.status, 200);
    assert.equal(invalidatedPoll.body.unchanged, false);
    assert.equal(invalidatedPoll.body.community.timezone, 'UTC');

    // Restore Asia/Kolkata default
    await request(base, '/api/timezone', post({ code, timezone: 'Asia/Kolkata' }, hostToken));

    // 6. Set a new syllabus topic & verify recommend/vote flow
    let response = await request(base, '/api/topic', post({ code, topic: 'Deep Learning' }, hostToken));
    assert.equal(response.response.status, 200);
    assert.equal(response.body.community.todayTopic, 'Deep Learning');

    response = await request(base, '/api/recommend', post({ code, name: 'Generative AI' }, playerToken));
    assert.equal(response.response.status, 200);
    assert.deepEqual(response.body.community.votes[Store.todayKey('Asia/Kolkata')].perTopic['Generative AI'], [playerId]);

    response = await request(base, '/api/vote', post({ code, topic: 'Generative AI' }, hostToken));
    assert.equal(response.response.status, 200);
    response = await request(base, '/api/vote', post({ code, topic: 'Generative AI' }, hostToken));
    assert.equal(response.response.status, 409);

    // 7. Play syllabus topic via /quiz, verify no ans/explanation leak, verify review explanations + persistence
    const quiz = await request(base, `${roomUrl}/quiz`, bearer(hostToken));
    assert.equal(quiz.response.status, 200);
    assert.equal(quiz.body.topic, 'Deep Learning');
    assert.equal(quiz.body.questions.length, 5);
    assert.ok(quiz.body.questions.every((question) => !Object.hasOwn(question, 'ans') && !Object.hasOwn(question, 'explanation')));

    const expectedQuestions = deterministicQuestions(BANK['Deep Learning'], code, 'Deep Learning', Store.todayKey('Asia/Kolkata'));
    const answers = expectedQuestions.map((question, idx) => ({
      index: idx === 0 ? (question.ans + 1) % 4 : question.ans,
      secsLeft: 100, // clamped to 30
    }));
    const graded = await request(base, '/api/score', post({ code, answers, score: 999999, total: 1 }, hostToken));
    assert.equal(graded.response.status, 200);
    assert.deepEqual(graded.body.result, { score: 160, total: 200, correct: 4 });
    assert.equal(graded.body.review.length, 5);
    assert.equal(graded.body.review[0].isCorrect, false);
    assert.ok(graded.body.review.every((item) => typeof item.explanation === 'string' && item.explanation.length > 15));

    // Cross-device persisted review endpoint
    const persistedReview = await request(base, `${roomUrl}/review`, bearer(hostToken));
    assert.equal(persistedReview.response.status, 200);
    assert.equal(persistedReview.body.topic, 'Deep Learning');
    assert.deepEqual(persistedReview.body.result, { score: 160, total: 200, correct: 4 });
    assert.equal(persistedReview.body.review.length, 5);
    assert.equal(persistedReview.body.review[0].explanation, graded.body.review[0].explanation);

    // Player has not submitted yet -> 404
    const noReviewYet = await request(base, `${roomUrl}/review`, bearer(playerToken));
    assert.equal(noReviewYet.response.status, 404);

    const doubleSubmit = await request(base, '/api/score', post({ code, answers }, hostToken));
    assert.equal(doubleSubmit.response.status, 409);

    // 8. Custom quiz validation, cross-date host fallback, and playback
    const customQuestions = Array.from({ length: 5 }, (_, i) => ({
      q: `Custom Q${i + 1}?`,
      opts: ['A', 'B', 'C', 'D'],
      ans: i % 4,
    }));
    const builtInRejected = await request(
      base,
      '/api/custom-quiz',
      post({ code, topic: 'deep learning', questions: customQuestions }, hostToken)
    );
    assert.equal(builtInRejected.response.status, 400);

    const invalidCustom = await request(
      base,
      '/api/custom-quiz',
      post({ code, topic: 'Custom Topic', questions: customQuestions.slice(0, 3) }, hostToken)
    );
    assert.equal(invalidCustom.response.status, 400);

    const nonHostCustom = await request(
      base,
      '/api/custom-quiz',
      post({ code, topic: 'Custom Topic', questions: customQuestions }, playerToken)
    );
    assert.equal(nonHostCustom.response.status, 403);

    // Seed a host custom quiz dated yesterday to test midnight rollover fallback
    await Store.upsertCustomQuiz(code, {
      topic: 'Rust Basics',
      date: '2020-01-01',
      questions: customQuestions,
      source: 'host',
      createdBy: hostId,
    });
    const setCustomTopic = await request(base, '/api/topic', post({ code, topic: 'Rust Basics' }, hostToken));
    assert.equal(setCustomTopic.response.status, 200);

    const customQuiz = await request(base, `${roomUrl}/quiz`, bearer(playerToken));
    assert.equal(customQuiz.response.status, 200);
    assert.equal(customQuiz.body.topic, 'Rust Basics');
    assert.equal(customQuiz.body.questions.length, 5);
    assert.ok(customQuiz.body.questions.every((q) => !Object.hasOwn(q, 'ans')));

    // 9. Note upload, download (?token= and Bearer), generate-quiz auth/503, delete perms
    const attachment = Buffer.from('QuizHive attachment content').toString('base64');
    const uploaded = await request(
      base,
      '/api/note/upload',
      post({ code, title: 'Study notes', body: 'Unit 1 summary', fileName: 'notes.txt', data: attachment }, playerToken)
    );
    assert.equal(uploaded.response.status, 201);
    const note = uploaded.body.community.notes.find((item) => item.id === uploaded.body.noteId);
    assert.equal(note.hasFile, true);

    const fileByQuery = await request(base, `${roomUrl}/notes/${uploaded.body.noteId}/file?token=${playerToken}`);
    assert.equal(fileByQuery.response.status, 200);
    assert.equal(fileByQuery.response.headers.get('content-type'), 'text/plain');
    assert.equal(fileByQuery.body.toString(), 'QuizHive attachment content');

    const fileByBearer = await request(base, `${roomUrl}/notes/${uploaded.body.noteId}/file`, bearer(hostToken));
    assert.equal(fileByBearer.response.status, 200);
    assert.equal(fileByBearer.body.toString(), 'QuizHive attachment content');

    // Notes-to-Quiz generator auth & missing GEMINI_API_KEY handling
    const prevGeminiKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const nonHostGen = await request(
        base,
        '/api/note/generate-quiz',
        post({ code, noteId: uploaded.body.noteId }, playerToken)
      );
      assert.equal(nonHostGen.response.status, 403);

      const missingKeyGen = await request(
        base,
        '/api/note/generate-quiz',
        post({ code, noteId: uploaded.body.noteId }, hostToken)
      );
      assert.equal(missingKeyGen.response.status, 503);
      assert.match(missingKeyGen.body.error, /GEMINI_API_KEY/i);
    } finally {
      if (prevGeminiKey !== undefined) process.env.GEMINI_API_KEY = prevGeminiKey;
    }

    // Third member cannot delete Player's note
    const third = await request(base, '/api/join', post({ code, userName: 'Guest' }));
    assert.equal(third.response.status, 201);
    const forbiddenDelete = await request(
      base,
      '/api/note/delete',
      post({ code, noteId: uploaded.body.noteId }, third.body.token)
    );
    assert.equal(forbiddenDelete.response.status, 403);

    const deleted = await request(
      base,
      '/api/note/delete',
      post({ code, noteId: uploaded.body.noteId }, hostToken)
    );
    assert.equal(deleted.response.status, 200);
    assert.equal(deleted.body.community.notes.length, 0);

    const missingFile = await request(base, `${roomUrl}/notes/${uploaded.body.noteId}/file`, bearer(hostToken));
    assert.equal(missingFile.response.status, 404);

    // 10. Per-community 30-note limit returns 413
    for (let i = 0; i < Store.MAX_NOTES_PER_COMMUNITY; i++) {
      const nRes = await request(base, '/api/note', post({ code, title: `Cap Note ${i}` }, hostToken));
      assert.equal(nRes.response.status, 201);
    }
    const overNoteCap = await request(base, '/api/note', post({ code, title: 'Overflow Note' }, hostToken));
    assert.equal(overNoteCap.response.status, 413);

    // Case-insensitive built-in topic lookup: lowercase 'deep learning' still resolves to Deep Learning bank
    const lowerSet = await request(base, '/api/topic', post({ code, topic: 'deep learning' }, hostToken));
    assert.equal(lowerSet.response.status, 200);
    const lowerQuiz = await request(base, `${roomUrl}/quiz`, bearer(third.body.token));
    assert.equal(lowerQuiz.response.status, 200);
    assert.equal(lowerQuiz.body.topic, 'Deep Learning');
    assert.equal(lowerQuiz.body.questions.length, 5);
    assert.ok(lowerQuiz.body.questions.every((q) => !Object.hasOwn(q, 'ans') && !Object.hasOwn(q, 'explanation')));
    const lowerExpected = deterministicQuestions(BANK['Deep Learning'], code, 'deep learning', Store.todayKey('Asia/Kolkata'));
    const lowerGraded = await request(
      base,
      '/api/score',
      post({ code, answers: lowerExpected.map((q) => ({ index: q.ans, secsLeft: 30 })) }, third.body.token)
    );
    assert.equal(lowerGraded.response.status, 200);
    assert.deepEqual(lowerGraded.body.result, { score: 200, total: 200, correct: 5 });
    assert.ok(lowerGraded.body.review.every((r) => typeof r.explanation === 'string' && r.explanation.length > 15));

    // 11. Report & leave
    const report = await request(base, `${roomUrl}/report`, bearer(hostToken));
    assert.equal(report.response.status, 200);
    assert.equal(report.body.board[0].name, 'Guest');
    assert.equal(report.body.board[0].pts, 200);

    const left = await request(base, '/api/leave', post({ code }, playerToken));
    assert.equal(left.response.status, 200);
    const afterLeave = await request(base, `${roomUrl}/state`, bearer(hostToken));
    assert.equal(afterLeave.body.community.members.length, 2);

    // 12. Malformed input & URL handling
    const badJson = await fetch(`${base}/api/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{not-json',
    });
    assert.equal(badJson.status, 400);

    const badArray = await request(base, '/api/create', post(['bad']));
    assert.equal(badArray.response.status, 400);

    const badEncoding = await request(base, '/api/communities/%E0%A4%A/state');
    assert.equal(badEncoding.response.status, 400);

    const missingCodeRoute = await request(base, '/api/communities');
    assert.equal(missingCodeRoute.response.status, 404);

    // 13. Upload rate limiting (default 10/min; 1 upload already done above)
    let upload429 = false;
    for (let i = 0; i < 12; i++) {
      const up = await request(
        base,
        '/api/note/upload',
        post({ code, title: `RL Upload ${i}`, fileName: 'u.txt', data: attachment }, hostToken)
      );
      if (up.response.status === 429) {
        upload429 = true;
        break;
      }
    }
    assert.equal(upload429, true, 'expected /api/note/upload to rate limit with HTTP 429');

    // 14. Create rate limiting (default 15/min; 1 room already created above)
    let create429 = false;
    let retryAfter = null;
    for (let i = 0; i < 16; i++) {
      const rlRes = await request(base, '/api/create', post({ name: `RL ${i}`, userName: 'Tester' }));
      if (rlRes.response.status === 201) createdRooms.push(rlRes.body.code);
      if (rlRes.response.status === 429) {
        create429 = true;
        retryAfter = rlRes.response.headers.get('retry-after');
        break;
      }
    }
    assert.equal(create429, true, 'expected /api/create to rate limit with HTTP 429');
    assert.ok(Number(retryAfter) >= 1, 'expected Retry-After header on 429');

    console.log(`QuizHive integration tests passed (14 suites, backend: ${USE_PG_TEST ? 'postgres' : 'file'})`);
  } finally {
    if (USE_PG_TEST) {
      for (const roomCode of createdRooms) {
        await Store.deleteCommunity(roomCode).catch(() => {});
      }
    }
    await new Promise((resolve) => server.close(resolve));
    await Store.close();
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
