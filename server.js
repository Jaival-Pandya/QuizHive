// QuizHive backend — zero dependencies, Node 18+ only. Free forever: run on your laptop,
// Oracle Cloud Always Free, Render free tier, or any $0 VPS.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const DB_FILE = path.join(__dirname, 'db.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

/* ---------------- storage ---------------- */
let db = { communities: {} };
try { db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); } catch (e) {}
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const tmp = DB_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db));
    fs.renameSync(tmp, DB_FILE);
  }, 150);
}

/* ---------------- helpers (must mirror frontend) ---------------- */
const todayKey = () => new Date().toISOString().slice(0, 10);
function weekKey(d = new Date()) {
  const onejan = new Date(d.getFullYear(), 0, 1);
  return d.getFullYear() + '-W' + Math.ceil((((d - onejan) / 86400000) + onejan.getDay() + 1) / 7);
}
function weeklyScore(m) {
  const wk = weekKey(); let t = 0;
  for (const k in m.results) {
    const d = new Date(k);
    if (weekKey(d) === wk) t += m.results[k].score;
  }
  return t;
}
function hash(s){let h=2166136261;for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619)}return h>>>0}
function rnd(seed){let a=seed>>>0;return function(){a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
const BANK = require('./questions.js');
function getQuestions(topic, communityCode, n = 5) {
  const bank = BANK[topic] || BANK['Mathematics'];
  const r = rnd(hash(communityCode + '|' + topic + '|' + todayKey()));
  const idx = [...bank.keys()];
  for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
  return idx.slice(0, n).map(i => ({ q: bank[i][0], opts: bank[i][1], ans: bank[i][2] }));
}
function newCode() {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let c; do { c = Array.from({ length: 6 }, () => chars[Math.floor(Math.random() * chars.length)]).join(''); } while (db.communities[c]);
  return c;
}
function member(comm, token) {
  const m = comm.members.find(x => x.token === token);
  if (!m) { const e = new Error('Invalid token'); e.status = 401; throw e; }
  return m;
}
function publicComm(comm) {
  return {
    name: comm.name, code: comm.code, todayTopic: comm.todayTopic,
    topics: comm.topics, votes: comm.votes, notes: comm.notes, created: comm.created,
    members: comm.members.map(({ token, ...m }) => ({ ...m })) // never leak tokens
  };
}

/* ---------------- tiny router ---------------- */
const routes = {};
function route(method, pattern, handler) { routes[method + ' ' + pattern] = handler; }

route('POST', '/api/create', (body) => {
  const { name, userName } = body;
  if (!name || !userName) { const e = new Error('name and userName required'); e.status = 400; throw e; }
  const code = newCode();
  const token = crypto.randomBytes(16).toString('hex');
  const id = 'u' + Date.now() + Math.floor(Math.random() * 999);
  const comm = {
    name: String(name).slice(0, 60), code, hostId: id, todayTopic: null,
    topics: [], votes: {}, notes: [], created: Date.now(),
    members: [{ id, name: String(userName).slice(0, 40), role: 'host', results: {}, token }]
  };
  db.communities[code] = comm; save();
  return { code, token, memberId: id, community: publicComm(comm) };
});

route('POST', '/api/join', (body) => {
  const { code, userName } = body;
  const comm = db.communities[String(code || '').toUpperCase()];
  if (!comm) { const e = new Error('Community not found'); e.status = 404; throw e; }
  if (comm.members.length >= 50) { const e = new Error('Community is full (50 max)'); e.status = 403; throw e; }
  const token = crypto.randomBytes(16).toString('hex');
  const id = 'u' + Date.now() + Math.floor(Math.random() * 999);
  comm.members.push({ id, name: String(userName).slice(0, 40), role: 'member', results: {}, token });
  save();
  return { code: comm.code, token, memberId: id, community: publicComm(comm) };
});

route('GET', '/api/communities/{code}/state', (body, q, comm) => {
  member(comm, q.token);
  return { community: publicComm(comm) };
});

route('POST', '/api/topic', (body, q, comm) => {
  const m = member(comm, body.token);
  if (m.id !== comm.hostId) { const e = new Error('Host only'); e.status = 403; throw e; }
  comm.todayTopic = String(body.topic).slice(0, 60); save();
  return { ok: true, community: publicComm(comm) };
});

route('POST', '/api/recommend', (body, q, comm) => {
  const m = member(comm, body.token);
  const vk = todayKey(); const name = String(body.name || '').trim().slice(0, 60);
  if (!name) { const e = new Error('Topic name required'); e.status = 400; throw e; }
  if (comm.topics.some(t => t.date === vk && t.name.toLowerCase() === name.toLowerCase())) {
    const e = new Error('Already recommended today'); e.status = 409; throw e;
  }
  comm.topics.push({ name, date: vk, votes: 1 });
  comm.votes[vk] = comm.votes[vk] || { votedBy: [], perTopic: {} };
  comm.votes[vk].votedBy.push(m.id);
  comm.votes[vk].perTopic[name] = [m.id];
  save();
  return { ok: true, community: publicComm(comm) };
});

route('POST', '/api/vote', (body, q, comm) => {
  const m = member(comm, body.token);
  const vk = todayKey(); const name = String(body.topic || '').trim();
  const t = comm.topics.find(x => x.date === vk && x.name === name);
  if (!t) { const e = new Error('Topic not found'); e.status = 404; throw e; }
  comm.votes[vk] = comm.votes[vk] || { votedBy: [], perTopic: {} };
  const cast = comm.votes[vk].perTopic[name] || (comm.votes[vk].perTopic[name] = []);
  if (cast.includes(m.id)) { const e = new Error('Already voted for this'); e.status = 409; throw e; }
  if (!comm.votes[vk].votedBy.includes(m.id)) comm.votes[vk].votedBy.push(m.id);
  cast.push(m.id); t.votes++;
  save();
  return { ok: true, community: publicComm(comm) };
});

route('GET', '/api/communities/{code}/quiz', (body, q, comm) => {
  const m = member(comm, q.token);
  if (!comm.todayTopic) { const e = new Error('No topic set'); e.status = 400; throw e; }
  if (m.results[todayKey()]) { const e = new Error('Already played today'); e.status = 409; throw e; }
  return { topic: comm.todayTopic, questions: getQuestions(comm.todayTopic, comm.code) };
});

route('POST', '/api/score', (body, q, comm) => {
  const m = member(comm, body.token);
  const score = Math.max(0, Math.min(9999, Number(body.score) || 0));
  const total = Math.max(1, Number(body.total) || 1);
  const existing = m.results[todayKey()];
  if (existing && existing.score >= score) return { ok: true, kept: existing }; // anti double-submit, keep best
  m.results[todayKey()] = { score, total };
  save();
  return { ok: true };
});

route('POST', '/api/note', (body, q, comm) => {
  const m = member(comm, body.token);
  const title = String(body.title || '').trim().slice(0, 100);
  const fileName = body.file ? String(body.file).slice(0, 120) : null;
  if (!title && !fileName) { const e = new Error('Title or file required'); e.status = 400; throw e; }
  comm.notes.push({ title: title || fileName, body: String(body.body || '').slice(0, 2000), author: m.name, file: fileName, ts: Date.now() });
  save();
  return { ok: true, community: publicComm(comm) };
});

route('GET', '/api/communities/{code}/report', (body, q, comm) => {
  member(comm, q.token);
  const board = comm.members.map(m => ({ name: m.name, role: m.role, pts: weeklyScore(m), daysPlayed: Object.keys(m.results).length }))
    .sort((a, b) => b.pts - a.pts);
  return { week: weekKey(), isSaturday: new Date().getDay() === 6, board };
});

route('GET', '/api/health', () => ({ ok: true, communities: Object.keys(db.communities).length }));

/* ---------------- server ---------------- */
const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  const u = new URL(req.url, 'http://x');
  const pathName = u.pathname;

  // static frontend
  if (req.method === 'GET' && (pathName === '/' || pathName.endsWith('.html'))) {
    const f = path.join(PUBLIC_DIR, 'index.html');
    if (fs.existsSync(f)) { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end(fs.readFileSync(f)); }
  }

  let body = {};
  if (req.method === 'POST') {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    if (raw.length > 20000) { res.writeHead(413); return res.end('too large'); }
    try { body = JSON.parse(raw || '{}'); } catch (e) { res.writeHead(400); return res.end('bad json'); }
  }

  // match route, filling {code} segments
  let handler = null, params = null, key = req.method + ' ' + pathName;
  if (routes[key]) { handler = routes[key]; }
  else {
    for (const k in routes) {
      const [m2, p2] = [k.split(' ')[0], k.split(' ')[1]];
      if (m2 !== req.method) continue;
      const mm = p2.match(/\{(\w+)\}/);
      if (mm) {
        const pre = p2.slice(0, mm.index), post = p2.slice(mm.index + mm[0].length);
        if (pathName.startsWith(pre) && pathName.endsWith(post)) {
          params = { [mm[1]]: pathName.slice(pre.length, pathName.length - post.length) };
          handler = routes[k]; key = k; break;
        }
      }
    }
  }
  if (!handler) { res.writeHead(404); return res.end(JSON.stringify({ error: 'not found' })); }

  const q = Object.fromEntries(u.searchParams);
  const code = (params && params.code) || body.code;
  const comm = code ? db.communities[String(code).toUpperCase()] : null;
  if (code && !comm) { res.writeHead(404); return res.end(JSON.stringify({ error: 'Community not found' })); }

  try {
    const result = await handler(body, q, comm);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(result));
  } catch (e) {
    res.writeHead(e.status || 500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: e.message }));
  }
});
server.listen(PORT, () => console.log('QuizHive backend on http://localhost:' + PORT));
