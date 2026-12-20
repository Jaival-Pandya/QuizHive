/* QuizHive frontend application (zero-build vanilla JS) */
'use strict';

const LS = 'quizhive_v1';
const THEME_KEY = 'quizhive_theme';
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const OPTION_LETTERS = ['A', 'B', 'C', 'D'];
const ALLOWED_EXTS = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.txt', '.md']);
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
const TITLES = {
  home: 'Home',
  quiz: 'Daily quiz',
  votes: 'Topic voting',
  board: 'Leaderboard',
  notes: 'Notes',
  admin: 'Host panel',
};

const BANK = window.QUIZHIVE_BANK || {};
let builtInTopics = Object.keys(BANK);
let S = loadState();
let view = 'home';
let QZ = null;
let customDraft = createEmptyDraft();
let builderError = '';
let builderDirty = false;
let pollInFlight = false;

const sameOriginUrl = location.protocol === 'http:' || location.protocol === 'https:'
  ? location.origin
  : '';

/* ================= THEME ================= */

function getSystemTheme() {
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}

function currentTheme() {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

function applyTheme(theme, persist = false) {
  const normalized = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = normalized;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', normalized === 'dark' ? '#0f1218' : '#f6f7f9');
  if (persist) {
    try { localStorage.setItem(THEME_KEY, normalized); } catch {}
  }
  syncThemeButton();
}

function syncThemeButton() {
  const btn = document.getElementById('theme-toggle');
  const icon = document.getElementById('theme-icon');
  const label = document.getElementById('theme-label');
  if (!btn || !icon || !label) return;
  const isDark = currentTheme() === 'dark';
  btn.setAttribute('aria-pressed', String(isDark));
  btn.setAttribute('aria-label', isDark ? 'Switch to light theme' : 'Switch to dark theme');
  label.textContent = isDark ? 'Light' : 'Dark';
  icon.innerHTML = isDark
    ? '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32l1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>'
    : '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
}

function initTheme() {
  syncThemeButton();
  const btn = document.getElementById('theme-toggle');
  if (btn) {
    btn.addEventListener('click', () => {
      applyTheme(currentTheme() === 'dark' ? 'light' : 'dark', true);
    });
  }
  if (window.matchMedia) {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event) => {
      let saved = null;
      try { saved = localStorage.getItem(THEME_KEY); } catch {}
      if (saved !== 'light' && saved !== 'dark') {
        applyTheme(event.matches ? 'dark' : 'light', false);
      }
    };
    if (mq.addEventListener) mq.addEventListener('change', onChange);
  }
}

/* ================= STORAGE & UTILITIES ================= */

function loadState() {
  try {
    return JSON.parse(localStorage.getItem(LS)) || null;
  } catch {
    return null;
  }
}

function saveState() {
  try {
    localStorage.setItem(LS, JSON.stringify(S));
  } catch {}
}

function toast(message, duration = 2600) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(el._timer);
  el._timer = setTimeout(() => el.classList.remove('show'), duration);
}

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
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

function hash(value) {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

function weekKey(d = new Date()) {
  const utc = d instanceof Date ? d : new Date(d);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const dayNum = (Date.UTC(utc.getUTCFullYear(), utc.getUTCMonth(), utc.getUTCDate()) - yearStart.getTime()) / 86400000;
  const wk = Math.ceil((dayNum + yearStart.getUTCDay() + 1) / 7);
  return `${utc.getUTCFullYear()}-W${String(wk).padStart(2, '0')}`;
}

function weekDates() {
  const out = [];
  const d = new Date();
  const day = d.getUTCDay();
  const mon = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - (day === 0 ? 6 : day - 1)));
  for (let i = 0; i < 7; i++) {
    const x = new Date(mon);
    x.setUTCDate(mon.getUTCDate() + i);
    out.push(x.toISOString().slice(0, 10));
  }
  return out;
}

function isSaturday() {
  return new Date().getUTCDay() === 6;
}

function seedStr() {
  return `${S.community.code}|${S.community.todayTopic}|${todayKey()}`;
}

function getQuestions(topic, n = 5) {
  const custom = (S.community.customQuizzes || []).find(
    (q) => q.topic.toLowerCase() === topic.toLowerCase() && q.date === todayKey()
  );
  const bank = BANK[topic] || (custom && custom.questions.map((q) => [q.q, q.opts, q.ans]));
  if (!bank || bank.length < n) {
    throw new Error('No questions are available for this topic yet. Ask the host to add custom questions.');
  }
  const r = rnd(hash(seedStr()));
  const idx = [...bank.keys()];
  for (let i = idx.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  return idx.slice(0, n).map((i) => ({ q: bank[i][0], opts: bank[i][1], ans: bank[i][2] }));
}

function members() {
  return S.community.members || [];
}

function me() {
  return members().find((m) => m.id === S.userId) || null;
}

function isHost() {
  const user = me();
  return !!(user && user.role === 'host');
}

function todayResult() {
  const user = me();
  return user && user.results ? user.results[todayKey()] || null : null;
}

function weeklyScore(member) {
  const wk = weekKey();
  let total = 0;
  for (const [date, res] of Object.entries(member.results || {})) {
    if (weekKey(new Date(date)) === wk) total += res.score || 0;
  }
  return total;
}

function calcStreak(user) {
  if (!user || !user.results) return 0;
  let streak = 0;
  const cursor = new Date();
  if (!user.results[cursor.toISOString().slice(0, 10)]) {
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  while (user.results[cursor.toISOString().slice(0, 10)]) {
    streak++;
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return streak;
}

function rollOfflineTopic() {
  if (!S || !S.community || S.serverUrl) return;
  const c = S.community;
  const today = todayKey();
  if (c.rolloverDate && c.rolloverDate !== today) {
    c.todayTopic = c.tomorrowTopic || c.todayTopic || null;
    c.tomorrowTopic = null;
    c.rolloverDate = today;
    c.topics = (c.topics || []).filter((t) => t.date >= today);
    c.votes = Object.fromEntries(Object.entries(c.votes || {}).filter(([d]) => d >= today));
    c.updatedAt = Date.now();
    saveState();
  }
}

function inviteUrl(code) {
  if (sameOriginUrl) return `${sameOriginUrl}/?join=${encodeURIComponent(code)}`;
  return `${location.href.split('?')[0]}?join=${encodeURIComponent(code)}`;
}

async function copyText(text, label) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    toast(`${label} copied`);
  } catch {
    toast(`Could not copy ${label.toLowerCase()}. Copy manually: ${text}`);
  }
}

function createEmptyDraft() {
  return {
    topic: '',
    questions: Array.from({ length: 5 }, () => ({ q: '', opts: ['', '', '', ''], ans: 0 })),
  };
}

function avatarClass(index) {
  return `av-${index % 4}`;
}

/* ================= NETWORK HELPERS ================= */

function authHeaders(extra = {}) {
  const headers = { ...extra };
  if (S && S.token) headers.Authorization = `Bearer ${S.token}`;
  return headers;
}

async function fetchWithWake(url, options = {}) {
  let lastError;
  let woke = false;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const response = await fetch(url, options);
      if (response.ok || response.status < 500 || attempt === 4) {
        if (woke && response.ok) toast('Server is ready', 1800);
        return response;
      }
      lastError = new Error(`Server is starting (HTTP ${response.status})`);
    } catch (error) {
      lastError = error;
    }
    woke = true;
    toast('Waking up server. Retrying automatically...', 70000);
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
  throw lastError || new Error('Server could not be reached');
}

async function apiGet(path) {
  const response = await fetchWithWake(S.serverUrl + path, {
    headers: authHeaders(),
  });
  const data = await response.json();
  if (response.status === 401) {
    handleSessionExpired();
    throw new Error(data.error || 'Session expired');
  }
  if (!response.ok) throw new Error(data.error || 'Server error');
  return data;
}

async function apiPost(path, body = {}) {
  const response = await fetchWithWake(S.serverUrl + path, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ code: S.community.code, ...body }),
  });
  const data = await response.json();
  if (response.status === 401) {
    handleSessionExpired();
    throw new Error(data.error || 'Session expired');
  }
  if (!response.ok) throw new Error(data.error || 'Server error');
  return data;
}

function handleSessionExpired() {
  if (!S) return;
  localStorage.removeItem(LS);
  S = null;
  QZ = null;
  view = 'home';
  render();
  toast('Your session ended. Rejoin the community to continue.');
}

async function syncTopicsFromServer(baseUrl = (S && S.serverUrl) || sameOriginUrl) {
  if (!baseUrl) return;
  try {
    const response = await fetch(`${baseUrl}/api/topics`);
    if (!response.ok) return;
    const data = await response.json();
    if (Array.isArray(data.topics) && data.topics.length) {
      builtInTopics = data.topics;
    }
  } catch {}
}

async function pullState(options = {}) {
  if (!S || !S.serverUrl || !S.community) return false;
  const since = options.force ? '' : `?since=${encodeURIComponent(S.community.updatedAt || 0)}`;
  const data = await apiGet(`/api/communities/${encodeURIComponent(S.community.code)}/state${since}`);
  if (data.unchanged) return false;
  const changed = !S.community || S.community.updatedAt !== data.community.updatedAt;
  S.community = data.community;
  saveState();
  return changed;
}

async function loadReport() {
  if (!S || !S.serverUrl) return;
  try {
    const data = await apiGet(`/api/communities/${encodeURIComponent(S.community.code)}/report`);
    S.report = data;
    saveState();
    if (view === 'board') render();
  } catch (error) {
    toast(error.message);
  }
}

/* ================= ROUTER ================= */

function nav(target) {
  if (QZ && view === 'quiz' && target !== 'quiz') {
    clearInterval(QZ.timer);
    QZ.timer = null;
  }
  view = target;
  render();
  if (target === 'board' && S && S.serverUrl) loadReport();
}

function render(preserveScroll = false) {
  const prevScroll = preserveScroll ? window.scrollY : null;
  rollOfflineTopic();
  const main = document.getElementById('main');
  const sub = document.getElementById('brand-sub');
  if (!main) return;

  if (!S || !S.community) {
    if (sub) sub.textContent = 'Shared daily quizzes for study groups';
    renderLanding(main);
    return;
  }

  if (sub) sub.textContent = `${S.community.name} (${S.community.code})`;

  const tabs = ['home', 'quiz', 'votes', 'board', 'notes'];
  if (isHost()) tabs.push('admin');
  if (view === 'admin' && !isHost()) view = 'home';

  main.innerHTML = `
    <nav class="primary-nav" aria-label="Primary">
      ${tabs.map((tab) => `
        <button
          type="button"
          class="nav-btn ${view === tab ? 'active' : ''}"
          data-nav="${tab}"
          ${view === tab ? 'aria-current="page"' : ''}
        >${TITLES[tab]}</button>
      `).join('')}
    </nav>
    <div id="page"></div>
  `;

  main.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => nav(btn.dataset.nav));
  });

  const page = document.getElementById('page');
  const renderers = {
    home: renderHome,
    quiz: renderQuiz,
    votes: renderVotes,
    board: renderBoard,
    notes: renderNotes,
    admin: renderAdmin,
  };
  (renderers[view] || renderHome)(page);

  if (prevScroll !== null) {
    window.scrollTo({ top: prevScroll, behavior: 'instant' in window ? 'instant' : 'auto' });
  }
}

/* ================= LANDING ================= */

function getInviteCodeFromUrl() {
  try {
    const raw = new URLSearchParams(location.search).get('join') || '';
    const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    return cleaned;
  } catch {
    return '';
  }
}

function renderLanding(main) {
  const inviteCode = getInviteCodeFromUrl();
  main.innerHTML = `
    <section class="hero">
      <h1>Learn together with daily quizzes.</h1>
      <p>Create a study room, play the same five questions every day, share notes, and track weekly progress.</p>
      ${inviteCode ? `<div class="hero-note">Invite code <span class="mono">${esc(inviteCode)}</span> is ready below. Enter your name to join.</div>` : ''}
    </section>

    <details class="card landing-advanced">
      <summary>Connection and offline settings</summary>
      <label for="srvurl">Backend server URL</label>
      <input id="srvurl" type="text" value="${esc(sameOriginUrl)}" placeholder="Leave blank for browser-only offline mode">
      <label class="checkbox-label">
        <input id="offlineMode" type="checkbox">
        <span>Use browser-only offline mode (stored in this browser)</span>
      </label>
    </details>

    <div class="grid-2 landing-grid">
      <section class="card" aria-labelledby="create-heading">
        <h2 id="create-heading">Create a community</h2>
        <p class="muted">Start a room and become its host.</p>
        <form id="create-form">
          <label for="cname">Community name</label>
          <input id="cname" type="text" maxlength="60" placeholder="e.g. Physics Warriors" required>
          <label for="cuser">Your name</label>
          <input id="cuser" type="text" maxlength="40" placeholder="Your display name" required>
          <button type="submit" class="btn btn-primary full mt">Create community</button>
        </form>
      </section>

      <section class="card" aria-labelledby="join-heading">
        <h2 id="join-heading">Join a community</h2>
        <p class="muted">Enter the 6-character code shared by your host.</p>
        <form id="join-form">
          <label for="jcode">Community code</label>
          <input id="jcode" type="text" class="code-input" maxlength="6" value="${esc(inviteCode)}" placeholder="e.g. K7Q2XM" required>
          <label for="juser">Your name</label>
          <input id="juser" type="text" maxlength="40" placeholder="Your display name" required>
          <button type="submit" class="btn btn-primary full mt">Join community</button>
        </form>
      </section>
    </div>
  `;

  document.getElementById('create-form').addEventListener('submit', (event) => {
    event.preventDefault();
    createCommunity();
  });
  document.getElementById('join-form').addEventListener('submit', (event) => {
    event.preventDefault();
    joinCommunity();
  });

  if (inviteCode) {
    const nameInput = document.getElementById('juser');
    if (nameInput) nameInput.focus();
  }
}

function selectedServerUrl() {
  if (document.getElementById('offlineMode')?.checked) return '';
  const input = document.getElementById('srvurl');
  return ((input ? input.value : '') || sameOriginUrl).trim().replace(/\/$/, '');
}

async function createCommunity() {
  const name = document.getElementById('cname').value.trim();
  const userName = document.getElementById('cuser').value.trim();
  if (!name || !userName) return toast('Fill in both fields');

  const url = selectedServerUrl();
  if (url) {
    try {
      const response = await fetchWithWake(`${url}/api/create`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, userName }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Server error');
      S = { userId: data.memberId, token: data.token, serverUrl: url, community: data.community };
      saveState();
      await syncTopicsFromServer(url);
      view = 'home';
      render();
      toast(`Community created. Code: ${data.code}`);
    } catch (error) {
      toast(error.message);
    }
    return;
  }

  const code = Array.from({ length: 6 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
  const uid = 'u' + Date.now();
  const now = Date.now();
  S = {
    userId: uid,
    community: {
      name,
      code,
      hostId: uid,
      members: [{ id: uid, name: userName, role: 'host', results: {}, joinedAt: now }],
      todayTopic: null,
      tomorrowTopic: null,
      rolloverDate: todayKey(),
      topics: [],
      votes: {},
      notes: [],
      customQuizzes: [],
      weeklySnapshots: [],
      created: now,
      updatedAt: now,
    },
  };
  saveState();
  persistOfflineRegistry();
  view = 'home';
  render();
  toast(`Offline community created. Code: ${code}`);
}

async function joinCommunity() {
  const code = document.getElementById('jcode').value.trim().toUpperCase();
  const userName = document.getElementById('juser').value.trim();
  if (!code || !userName) return toast('Fill in both fields');

  const url = selectedServerUrl();
  if (url) {
    try {
      const response = await fetchWithWake(`${url}/api/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, userName }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Server error');
      S = { userId: data.memberId, token: data.token, serverUrl: url, community: data.community };
      saveState();
      if (location.search) history.replaceState(null, '', location.pathname);
      await syncTopicsFromServer(url);
      view = 'home';
      render();
      toast(`Welcome to ${data.community.name}`);
    } catch (error) {
      toast(error.message);
    }
    return;
  }

  const all = JSON.parse(localStorage.getItem(`${LS}_net`) || '{}');
  const comm = all[code];
  if (!comm) return toast('Code not found. In offline mode, join from the same browser.');
  const uid = 'u' + Date.now();
  comm.members.push({ id: uid, name: userName, role: 'member', results: {}, joinedAt: Date.now() });
  comm.updatedAt = Date.now();
  all[code] = comm;
  localStorage.setItem(`${LS}_net`, JSON.stringify(all));
  S = { userId: uid, community: comm };
  saveState();
  view = 'home';
  render();
  toast(`Welcome to ${comm.name}`);
}

function persistOfflineRegistry() {
  if (!S || !S.community || S.serverUrl) return;
  try {
    const all = JSON.parse(localStorage.getItem(`${LS}_net`) || '{}');
    all[S.community.code] = S.community;
    localStorage.setItem(`${LS}_net`, JSON.stringify(all));
  } catch {}
}

/* ================= HOME ================= */

function renderHome(page) {
  const c = S.community;
  const user = me();
  const result = todayResult();
  const doneCount = members().filter((m) => m.results && m.results[todayKey()]).length;
  const streak = calcStreak(user);

  page.innerHTML = `
    <section class="card mb">
      <div class="row-between">
        <div>
          <h2>${esc(c.name)}</h2>
          <p class="muted small-text">${S.serverUrl ? 'Online room' : 'Browser-only offline room'} · ${members().length} ${members().length === 1 ? 'member' : 'members'}</p>
          <div class="room-code-bar">
            <span class="code-badge" aria-label="Room code ${esc(c.code)}">${esc(c.code)}</span>
            <button type="button" class="btn btn-quiet btn-small" id="copy-code-btn">Copy code</button>
            <button type="button" class="btn btn-quiet btn-small" id="copy-link-btn">Copy invite link</button>
          </div>
        </div>
        <button type="button" class="btn btn-small" id="leave-btn">Leave</button>
      </div>
    </section>

    <div class="grid-2">
      <section class="card">
        <h2>Today's topic</h2>
        ${c.todayTopic ? `
          <p class="topic-title">${esc(c.todayTopic)}</p>
          ${c.tomorrowTopic ? `<p class="muted mt-sm">Tomorrow: <strong>${esc(c.tomorrowTopic)}</strong></p>` : ''}
          <p class="muted mt-sm">${doneCount}/${members().length} played today</p>
          ${result
            ? `<div class="row mt">
                 <span class="pill pill-ok">Score ${result.score}/${result.total}</span>
                 <span class="pill">Streak: ${streak} ${streak === 1 ? 'day' : 'days'}</span>
               </div>
               <button type="button" class="btn btn-small mt" id="view-review-btn">View quiz review</button>`
            : `<button type="button" class="btn btn-primary mt" id="play-quiz-btn">Play daily quiz</button>`}
        ` : `
          <p class="muted">No topic is set yet. ${isHost() ? 'Choose one in the host panel or let members vote.' : 'Ask your host to set a topic or suggest one in voting.'}</p>
          <button type="button" class="btn btn-primary mt" id="pick-topic-btn">${isHost() ? 'Open host panel' : 'Recommend a topic'}</button>
        `}
      </section>

      <section class="card">
        <h2>Your week</h2>
        <p class="stat-value">${weeklyScore(user)} <span class="muted" style="font-size:15px;font-weight:500">pts</span></p>
        <p class="muted mt-sm">Current streak: ${streak} ${streak === 1 ? 'day' : 'days'}</p>
        <p class="muted mt-sm">Weekly standings wrap up every Saturday.</p>
        <button type="button" class="btn btn-small mt" id="open-board-btn">${isSaturday() ? 'View Saturday report' : 'Open leaderboard'}</button>
      </section>
    </div>

    <section class="card mt">
      <h2>How QuizHive works</h2>
      <ol class="steps-list">
        <li>The host picks today's topic, or locks the top recommendation for tomorrow.</li>
        <li>Everyone answers the same five questions with a 30-second timer per question.</li>
        <li>Speed bonuses add up on the weekly leaderboard, with past weekly snapshots saved.</li>
        <li>Share study notes and attachments so the whole group improves together.</li>
      </ol>
    </section>
  `;

  document.getElementById('copy-code-btn').addEventListener('click', () => copyText(c.code, 'Code'));
  document.getElementById('copy-link-btn').addEventListener('click', () => copyText(inviteUrl(c.code), 'Invite link'));
  document.getElementById('leave-btn').addEventListener('click', leaveCommunity);
  document.getElementById('open-board-btn').addEventListener('click', () => nav('board'));

  const playBtn = document.getElementById('play-quiz-btn');
  if (playBtn) playBtn.addEventListener('click', () => nav('quiz'));
  const reviewBtn = document.getElementById('view-review-btn');
  if (reviewBtn) reviewBtn.addEventListener('click', () => nav('quiz'));
  const pickBtn = document.getElementById('pick-topic-btn');
  if (pickBtn) pickBtn.addEventListener('click', () => nav(isHost() ? 'admin' : 'votes'));
}

/* ================= QUIZ & REVIEW ================= */

function renderQuiz(page) {
  const c = S.community;
  if (!c.todayTopic) {
    page.innerHTML = `
      <section class="card center">
        <h2>No topic set for today</h2>
        <p class="muted mt-sm">${isHost() ? 'Pick a topic in the host panel to open today\'s quiz.' : 'Wait for your host to set today\'s topic.'}</p>
        <button type="button" class="btn btn-primary mt" id="quiz-empty-btn">${isHost() ? 'Open host panel' : 'Go to voting'}</button>
      </section>
    `;
    document.getElementById('quiz-empty-btn').addEventListener('click', () => nav(isHost() ? 'admin' : 'votes'));
    return;
  }

  const existing = todayResult();
  if (existing && !QZ) {
    const savedReview = S.lastReview && S.lastReview.date === todayKey() && S.lastReview.code === c.code
      ? S.lastReview
      : null;
    if (savedReview) {
      renderResultWithReview(page, savedReview);
      return;
    }
    page.innerHTML = `
      <section class="card center">
        <h2>Already played today</h2>
        <p class="stat-value mt-sm">${existing.score}/${existing.total}</p>
        <p class="muted mt-sm">New questions unlock tomorrow and are identical for every member.</p>
        <button type="button" class="btn btn-primary mt" id="already-board-btn">See leaderboard</button>
      </section>
    `;
    document.getElementById('already-board-btn').addEventListener('click', () => nav('board'));
    return;
  }

  if (!QZ) {
    QZ = { qs: [], i: 0, score: 0, secs: 30, results: [], answers: [], review: [], locked: false, loading: !!S.serverUrl, timer: null };
    if (S.serverUrl) {
      loadOnlineQuiz();
    } else {
      try {
        QZ.qs = getQuestions(c.todayTopic);
      } catch (error) {
        page.innerHTML = `
          <section class="card center">
            <h2>Quiz unavailable</h2>
            <p class="muted mt-sm">${esc(error.message)}</p>
          </section>
        `;
        QZ = null;
        return;
      }
    }
  }

  if (QZ.loading) {
    page.innerHTML = '<section class="card center"><h2>Loading today\'s quiz...</h2><p class="muted mt-sm">Preparing five shared questions.</p></section>';
    return;
  }

  drawQuizQuestion(page);
}

async function loadOnlineQuiz() {
  try {
    const data = await apiGet(`/api/communities/${encodeURIComponent(S.community.code)}/quiz`);
    if (!QZ) return;
    QZ.qs = data.questions;
    QZ.topic = data.topic;
    QZ.loading = false;
    if (view === 'quiz') drawQuizQuestion(document.getElementById('page'));
  } catch (error) {
    QZ = null;
    toast(error.message);
    if (view === 'quiz') render();
  }
}

function drawQuizQuestion(page) {
  if (!page || !QZ) return;
  const q = QZ.qs[QZ.i];
  QZ.locked = false;

  page.innerHTML = `
    <section class="card">
      <div class="row-between">
        <span class="pill pill-accent">${esc(S.community.todayTopic)}</span>
        <div class="row" style="gap:8px">
          <span class="pill tabular" id="q-timer">${QZ.secs}s</span>
          <span class="pill tabular">Q ${QZ.i + 1}/${QZ.qs.length}${S.serverUrl ? '' : ` · ${QZ.score} pts`}</span>
        </div>
      </div>
      <div class="timerbar" role="progressbar" aria-label="Time remaining" aria-valuemin="0" aria-valuemax="30" aria-valuenow="${QZ.secs}">
        <div id="tb" style="width:${(QZ.secs / 30) * 100}%"></div>
      </div>
      <h2 class="quiz-question">${esc(q.q)}</h2>
      <div id="opts">
        ${q.opts.map((opt, idx) => `
          <button type="button" class="opt" data-opt="${idx}">
            <span class="opt-key" aria-hidden="true">${idx + 1}</span>
            <span>${esc(opt)}</span>
          </button>
        `).join('')}
      </div>
      <p class="quiz-hint">Tip: press keys 1 to 4 on your keyboard to pick an answer.</p>
    </section>
  `;

  page.querySelectorAll('[data-opt]').forEach((btn) => {
    btn.addEventListener('click', () => submitAnswer(Number(btn.dataset.opt)));
  });

  clearInterval(QZ.timer);
  QZ.timer = setInterval(() => {
    if (!QZ) return;
    QZ.secs--;
    const tb = document.getElementById('tb');
    const timerLabel = document.getElementById('q-timer');
    const barWrap = tb ? tb.parentElement : null;
    if (!tb) {
      clearInterval(QZ.timer);
      return;
    }
    const pct = Math.max(0, (QZ.secs / 30) * 100);
    tb.style.width = `${pct}%`;
    tb.classList.toggle('urgent', QZ.secs <= 7);
    if (barWrap) barWrap.setAttribute('aria-valuenow', String(Math.max(0, QZ.secs)));
    if (timerLabel) timerLabel.textContent = `${Math.max(0, QZ.secs)}s`;
    if (QZ.secs <= 0) {
      clearInterval(QZ.timer);
      submitAnswer(-1);
    }
  }, 1000);
}

function submitAnswer(chosenIndex) {
  if (!QZ || QZ.locked) return;
  QZ.locked = true;
  clearInterval(QZ.timer);

  const q = QZ.qs[QZ.i];
  const online = !!S.serverUrl;
  const secsLeft = Math.max(0, QZ.secs);

  if (online) {
    QZ.answers.push({ index: chosenIndex, secsLeft });
  } else {
    const isCorrect = chosenIndex === q.ans;
    if (isCorrect) QZ.score += 10 + secsLeft;
    QZ.results.push(isCorrect);
    QZ.review.push({
      q: q.q,
      opts: q.opts,
      userIndex: chosenIndex,
      correctIndex: q.ans,
      isCorrect,
    });
  }

  document.querySelectorAll('#opts .opt').forEach((btn, idx) => {
    btn.disabled = true;
    if (!online && idx === q.ans) btn.classList.add('correct');
    else if (!online && idx === chosenIndex) btn.classList.add('wrong');
    else if (online && idx === chosenIndex) btn.classList.add('selected');
  });

  setTimeout(async () => {
    if (!QZ) return;
    QZ.i++;
    if (QZ.i >= QZ.qs.length) {
      const finished = QZ;
      QZ = null;
      let summary;
      if (online) {
        try {
          const data = await apiPost('/api/score', { answers: finished.answers });
          me().results[todayKey()] = data.result;
          summary = {
            date: todayKey(),
            code: S.community.code,
            topic: finished.topic || S.community.todayTopic,
            score: data.result.score,
            total: data.result.total,
            correct: data.result.correct,
            review: data.review || [],
          };
          S.lastReview = summary;
          saveState();
          await pullState({ force: true });
        } catch (error) {
          toast(error.message);
          render();
          return;
        }
      } else {
        const result = { score: finished.score, total: finished.qs.length * 40, correct: finished.results.filter(Boolean).length };
        me().results[todayKey()] = result;
        summary = {
          date: todayKey(),
          code: S.community.code,
          topic: S.community.todayTopic,
          score: result.score,
          total: result.total,
          correct: result.correct,
          review: finished.review,
        };
        S.lastReview = summary;
        S.community.updatedAt = Date.now();
        saveState();
        persistOfflineRegistry();
      }
      if (view === 'quiz') {
        renderResultWithReview(document.getElementById('page'), summary);
      }
    } else {
      QZ.secs = 30;
      if (view === 'quiz') drawQuizQuestion(document.getElementById('page'));
    }
  }, 650);
}

function renderResultWithReview(page, summary) {
  if (!page) return;
  const review = Array.isArray(summary.review) ? summary.review : [];
  page.innerHTML = `
    <section class="card center mb">
      <span class="pill pill-accent">${esc(summary.topic || S.community.todayTopic)}</span>
      <h2 class="mt-sm" style="font-size:22px">Quiz complete</h2>
      <p class="stat-value mt-sm" style="font-size:40px">${summary.score}<span class="muted" style="font-size:16px;font-weight:500"> / ${summary.total} pts</span></p>
      <p class="muted mt-sm">${summary.correct}/${review.length || 5} correct (speed bonus included)</p>
      <div class="row mt" style="justify-content:center">
        <button type="button" class="btn btn-primary" id="result-board-btn">View leaderboard</button>
        <button type="button" class="btn" id="result-notes-btn">Share notes</button>
      </div>
    </section>

    ${review.length ? `
      <section class="stack" aria-label="Answer review">
        <h2 style="margin-bottom:0">Answer review</h2>
        <div class="review-list">
          ${review.map((item, idx) => {
            const timedOut = item.userIndex === -1;
            const statusPill = item.isCorrect
              ? '<span class="pill pill-ok">Correct</span>'
              : timedOut
                ? '<span class="pill pill-warn">Timed out</span>'
                : '<span class="pill pill-bad">Incorrect</span>';
            return `
              <article class="review-item ${item.isCorrect ? 'is-correct' : 'is-wrong'}">
                <div class="row-between">
                  <span class="mono small-text muted">Question ${idx + 1}</span>
                  ${statusPill}
                </div>
                <p style="font-weight:600;margin-top:8px">${esc(item.q)}</p>
                <ul class="review-opts">
                  ${item.opts.map((opt, optIdx) => {
                    const isCorrectOpt = optIdx === item.correctIndex;
                    const isUserOpt = optIdx === item.userIndex;
                    const cls = isCorrectOpt ? 'opt-is-correct' : (isUserOpt ? 'opt-is-wrong' : '');
                    const tags = [];
                    if (isCorrectOpt) tags.push('Correct answer');
                    if (isUserOpt) tags.push('Your answer');
                    return `
                      <li class="review-opt ${cls}">
                        <span><strong>${OPTION_LETTERS[optIdx]}.</strong> ${esc(opt)}</span>
                        ${tags.length ? `<span class="review-tag">${tags.join(' · ')}</span>` : ''}
                      </li>
                    `;
                  }).join('')}
                </ul>
              </article>
            `;
          }).join('')}
        </div>
      </section>
    ` : ''}
  `;

  document.getElementById('result-board-btn').addEventListener('click', () => nav('board'));
  document.getElementById('result-notes-btn').addEventListener('click', () => nav('notes'));
}

/* ================= VOTES ================= */

function renderVotes(page) {
  const c = S.community;
  const vk = todayKey();
  const recs = (c.topics || []).filter((t) => t.date === vk);
  const totalVotes = recs.reduce((acc, t) => acc + t.votes, 0);

  page.innerHTML = `
    <section class="card mb">
      <h2>Recommend tomorrow's topic</h2>
      <p class="muted">Suggest a subject and vote on ideas. The host locks the final pick for tomorrow.</p>
      <form class="row mt" id="recommend-form">
        <input id="newtopic" type="text" maxlength="60" placeholder="Suggest a topic (e.g. Deep Learning)" style="flex:1;min-width:200px">
        <button type="submit" class="btn btn-primary">Recommend</button>
      </form>
    </section>

    <section class="card">
      <h2>Today's recommendations</h2>
      ${recs.length === 0
        ? '<p class="muted">No recommendations yet. Be the first to suggest one.</p>'
        : recs.map((t, i) => {
            const pct = totalVotes ? (t.votes / totalVotes) * 100 : 0;
            const voted = !!(
              c.votes[vk] &&
              c.votes[vk].perTopic &&
              c.votes[vk].perTopic[t.name] &&
              c.votes[vk].perTopic[t.name].includes(S.userId)
            );
            return `
              <div class="vote-item">
                <span class="vote-name">${esc(t.name)}</span>
                <div class="vote-bar" role="progressbar" aria-label="${esc(t.name)} votes" aria-valuemin="0" aria-valuemax="${Math.max(1, totalVotes)}" aria-valuenow="${t.votes}">
                  <div style="width:${pct}%"></div>
                </div>
                <span class="vote-count">${t.votes}</span>
                <button type="button" class="btn btn-small ${voted ? 'btn-quiet' : 'btn-primary'}" data-vote="${i}" ${voted ? 'disabled' : ''}>${voted ? 'Voted' : 'Vote'}</button>
              </div>
            `;
          }).join('')}
      ${isHost() && recs.length
        ? '<button type="button" class="btn btn-primary mt" id="lock-topic-btn">Lock top topic for tomorrow</button>'
        : (!isHost() ? '<p class="muted small-text mt">Only the host can lock tomorrow\'s topic.</p>' : '')}
    </section>
  `;

  document.getElementById('recommend-form').addEventListener('submit', (event) => {
    event.preventDefault();
    recommendTopic();
  });
  page.querySelectorAll('[data-vote]').forEach((btn) => {
    btn.addEventListener('click', () => voteTopic(Number(btn.dataset.vote)));
  });
  const lockBtn = document.getElementById('lock-topic-btn');
  if (lockBtn) lockBtn.addEventListener('click', lockTopTopic);
}

async function recommendTopic() {
  const input = document.getElementById('newtopic');
  const name = input.value.trim();
  if (!name) return toast('Enter a topic name first');

  if (S.serverUrl) {
    try {
      const data = await apiPost('/api/recommend', { name });
      S.community = data.community;
      saveState();
      render();
      toast('Recommendation added');
    } catch (error) {
      toast(error.message);
    }
    return;
  }

  const vk = todayKey();
  if (S.community.topics.some((t) => t.date === vk && t.name.toLowerCase() === name.toLowerCase())) {
    return toast('Already recommended today');
  }
  S.community.topics.push({ name, date: vk, votes: 1, createdBy: S.userId });
  S.community.votes[vk] = S.community.votes[vk] || { votedBy: [], perTopic: {} };
  if (!S.community.votes[vk].votedBy.includes(S.userId)) S.community.votes[vk].votedBy.push(S.userId);
  S.community.votes[vk].perTopic[name] = [S.userId];
  S.community.updatedAt = Date.now();
  saveState();
  persistOfflineRegistry();
  render();
  toast('Recommendation added');
}

async function voteTopic(index) {
  const vk = todayKey();
  const recs = (S.community.topics || []).filter((t) => t.date === vk);
  const target = recs[index];
  if (!target) return;

  if (S.serverUrl) {
    try {
      const data = await apiPost('/api/vote', { topic: target.name });
      S.community = data.community;
      saveState();
      render();
    } catch (error) {
      toast(error.message);
    }
    return;
  }

  const c = S.community;
  c.votes[vk] = c.votes[vk] || { votedBy: [], perTopic: {} };
  c.votes[vk].perTopic = c.votes[vk].perTopic || {};
  const list = c.votes[vk].perTopic[target.name] || (c.votes[vk].perTopic[target.name] = []);
  if (list.includes(S.userId)) return toast('You already voted for this');
  list.push(S.userId);
  if (!c.votes[vk].votedBy.includes(S.userId)) c.votes[vk].votedBy.push(S.userId);
  target.votes++;
  c.updatedAt = Date.now();
  saveState();
  persistOfflineRegistry();
  render();
}

async function lockTopTopic() {
  if (S.serverUrl) {
    try {
      const data = await apiPost('/api/topic/lock', {});
      S.community = data.community;
      saveState();
      nav('home');
      toast(`"${data.tomorrowTopic}" locked for tomorrow`);
    } catch (error) {
      toast(error.message);
    }
    return;
  }

  const vk = todayKey();
  const recs = (S.community.topics || []).filter((t) => t.date === vk);
  if (!recs.length) return;
  const top = recs.reduce((best, t) => (t.votes > best.votes ? t : best));
  S.community.tomorrowTopic = top.name;
  S.community.updatedAt = Date.now();
  saveState();
  persistOfflineRegistry();
  nav('home');
  toast(`"${top.name}" locked for tomorrow`);
}

/* ================= LEADERBOARD ================= */

function renderBoard(page) {
  const board = members()
    .map((m) => ({ m, pts: weeklyScore(m) }))
    .sort((a, b) => b.pts - a.pts || a.m.name.localeCompare(b.m.name));
  const user = me();

  page.innerHTML = `
    ${isSaturday() ? `
      <section class="card report-banner mb">
        <h2>Saturday weekly report</h2>
        <p class="muted">Final standings for ${esc(weekKey())} are ready below.</p>
      </section>
    ` : ''}

    <section class="card">
      <h2>Weekly leaderboard (${esc(weekKey())})</h2>
      ${board.map((row, idx) => `
        <div class="lb-row ${row.m.id === S.userId ? 'me' : ''}">
          <span class="rank">${idx + 1}</span>
          <span class="avatar ${avatarClass(idx)}" aria-hidden="true">${esc(row.m.name[0].toUpperCase())}</span>
          <span class="member-meta">
            <span>${esc(row.m.name)}</span>
            ${row.m.role === 'host' ? '<span class="pill pill-warn">Host</span>' : ''}
            ${row.m.id === S.userId ? '<span class="pill pill-accent">You</span>' : ''}
          </span>
          <span class="pts">${row.pts} pts</span>
        </div>
      `).join('')}
    </section>

    <section class="card mt">
      <h2>Your week at a glance</h2>
      <div class="week-grid mt-sm">
        ${weekDates().map((date) => {
          const r = user && user.results ? user.results[date] : null;
          const dt = new Date(date + 'T00:00:00Z');
          const dayName = dt.toLocaleDateString(undefined, { weekday: 'short', timeZone: 'UTC' });
          return `
            <div class="day-cell ${r ? 'played' : ''}">
              <div class="day-label">${esc(dayName)}</div>
              <div class="day-score">${r ? r.score : '-'}</div>
            </div>
          `;
        }).join('')}
      </div>
    </section>

    ${S.serverUrl && S.report && Array.isArray(S.report.history) && S.report.history.length ? `
      <section class="card mt">
        <h2>Past weekly winners</h2>
        ${S.report.history.map((item) => `
          <div class="lb-row">
            <span class="mono small-text muted">${esc(item.week)}</span>
            <strong>${esc(item.snapshot.board[0]?.name || 'No winner')}</strong>
            <span class="pts">${item.snapshot.board[0]?.pts || 0} pts</span>
          </div>
        `).join('')}
      </section>
    ` : ''}
  `;
}

/* ================= NOTES ================= */

function renderNotes(page) {
  const notes = [...(S.community.notes || [])].reverse();

  page.innerHTML = `
    <section class="card mb">
      <h2>Share notes</h2>
      <p class="muted">Upload study notes or reference files (PDF, PNG, JPG, TXT, MD up to 2 MB).</p>
      <form id="note-form">
        <label for="ntitle">Title</label>
        <input id="ntitle" type="text" maxlength="100" placeholder="e.g. Transformer attention cheatsheet">
        <label for="nbody">Note content</label>
        <textarea id="nbody" rows="3" maxlength="2000" placeholder="Key points, formulas, summaries..."></textarea>
        <label for="nfile">Attachment (optional)</label>
        <div class="row" style="align-items:center">
          <input type="file" id="nfile" accept=".pdf,.png,.jpg,.jpeg,.txt,.md,application/pdf,image/png,image/jpeg,text/plain,text/markdown" style="flex:1;min-width:200px">
          <button type="submit" class="btn btn-primary">Upload note</button>
        </div>
      </form>
    </section>

    <section class="card">
      <h2>Community notes (${notes.length})</h2>
      ${notes.length === 0
        ? '<p class="muted">No notes shared yet.</p>'
        : notes.map((n) => {
            const name = n.fileName || n.file || '';
            const downloadHref = S.serverUrl && n.id && n.hasFile
              ? `${S.serverUrl}/api/communities/${encodeURIComponent(S.community.code)}/notes/${encodeURIComponent(n.id)}/file?token=${encodeURIComponent(S.token)}`
              : '';
            const canDelete = n.authorId === S.userId || isHost();
            return `
              <article class="note">
                <div class="row-between">
                  <span class="note-title">${esc(n.title)}</span>
                  <span class="muted small-text">${esc(n.author)} · ${new Date(n.ts).toLocaleDateString()}</span>
                </div>
                <p class="note-body">${esc(n.body) || '(attachment only)'}</p>
                ${(name || canDelete) ? `
                  <div class="note-actions">
                    ${downloadHref
                      ? `<a class="file-link" href="${esc(downloadHref)}" download="${esc(name)}">Download ${esc(name)}</a>`
                      : (name ? `<span class="pill">${esc(name)}</span>` : '')}
                    ${canDelete ? `<button type="button" class="btn btn-danger btn-small" data-del-note="${esc(n.id)}">Delete</button>` : ''}
                  </div>
                ` : ''}
              </article>
            `;
          }).join('')}
    </section>
  `;

  document.getElementById('note-form').addEventListener('submit', (event) => {
    event.preventDefault();
    addNote();
  });
  page.querySelectorAll('[data-del-note]').forEach((btn) => {
    btn.addEventListener('click', () => deleteNote(btn.dataset.delNote));
  });
}

async function addNote() {
  const title = document.getElementById('ntitle').value.trim();
  const body = document.getElementById('nbody').value.trim();
  const file = document.getElementById('nfile').files[0];
  if (!title && !file) return toast('Add a title or choose a file');

  if (file) {
    const ext = file.name.includes('.') ? '.' + file.name.split('.').pop().toLowerCase() : '';
    if (!ALLOWED_EXTS.has(ext)) return toast('Allowed files: PDF, PNG, JPG, TXT, MD');
    if (file.size > MAX_UPLOAD_BYTES) return toast('Attachment must be no larger than 2 MB');
  }

  if (S.serverUrl) {
    try {
      let data;
      if (file) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        let binary = '';
        for (let i = 0; i < bytes.length; i += 0x8000) {
          binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        }
        data = await apiPost('/api/note/upload', { title, body, fileName: file.name, data: btoa(binary) });
      } else {
        data = await apiPost('/api/note', { title, body });
      }
      S.community = data.community;
      saveState();
      render();
      toast('Note shared with the community');
    } catch (error) {
      toast(error.message);
    }
    return;
  }

  S.community.notes.push({
    id: String(Date.now()),
    title: title || file.name,
    body,
    author: me().name,
    authorId: S.userId,
    fileName: file ? file.name : null,
    hasFile: false,
    ts: Date.now(),
  });
  S.community.updatedAt = Date.now();
  saveState();
  persistOfflineRegistry();
  render();
  toast('Note shared locally');
}

async function deleteNote(noteId) {
  if (!confirm('Delete this note?')) return;
  if (S.serverUrl) {
    try {
      const data = await apiPost('/api/note/delete', { noteId });
      S.community = data.community;
      saveState();
      render();
      toast('Note deleted');
    } catch (error) {
      toast(error.message);
    }
    return;
  }
  S.community.notes = S.community.notes.filter((n) => String(n.id) !== String(noteId));
  S.community.updatedAt = Date.now();
  saveState();
  persistOfflineRegistry();
  render();
  toast('Note deleted');
}

/* ================= HOST ADMIN & VISUAL QUIZ BUILDER ================= */

function renderAdmin(page) {
  if (!isHost()) return nav('home');
  const allTopics = [...new Set([
    ...builtInTopics,
    ...(S.community.customTopics || []),
    ...(S.community.customQuizzes || []).map((q) => q.topic),
  ])];

  page.innerHTML = `
    <section class="card mb">
      <h2>Today's topic</h2>
      <p class="muted">Select a built-in syllabus topic or a custom quiz topic you created.</p>
      <label for="topicSel">Active topic</label>
      <select id="topicSel">
        ${allTopics.map((t) => {
          const isBuiltIn = builtInTopics.includes(t);
          return `<option value="${esc(t)}" ${S.community.todayTopic === t ? 'selected' : ''}>${esc(t)} (${isBuiltIn ? 'built-in' : 'custom'})</option>`;
        }).join('')}
      </select>
      <button type="button" class="btn btn-primary mt" id="set-topic-btn">Set as today's topic</button>
    </section>

    <section class="card mb">
      <div class="row-between">
        <div>
          <h2>Custom quiz builder</h2>
          <p class="muted">Create a 5-question quiz for any topic outside the built-in banks.</p>
        </div>
        <button type="button" class="btn btn-small" id="clear-builder-btn">Clear form</button>
      </div>

      <form id="custom-quiz-form">
        <label for="customTopic">Topic name</label>
        <input id="customTopic" type="text" maxlength="60" value="${esc(customDraft.topic)}" placeholder="e.g. Organic Chemistry">

        ${customDraft.questions.map((item, qIdx) => `
          <fieldset class="cq-fieldset">
            <legend>Question ${qIdx + 1}</legend>
            <label for="cq-q-${qIdx}" style="margin-top:4px">Prompt</label>
            <input id="cq-q-${qIdx}" type="text" maxlength="300" data-cq-q="${qIdx}" value="${esc(item.q)}" placeholder="Enter question ${qIdx + 1}">
            <div class="cq-opts-grid">
              ${item.opts.map((opt, optIdx) => `
                <div class="cq-opt-row">
                  <input
                    type="radio"
                    name="cq-ans-${qIdx}"
                    value="${optIdx}"
                    data-cq-ans="${qIdx}"
                    aria-label="Mark option ${OPTION_LETTERS[optIdx]} correct for question ${qIdx + 1}"
                    ${item.ans === optIdx ? 'checked' : ''}
                  >
                  <input
                    type="text"
                    maxlength="160"
                    data-cq-opt="${qIdx}:${optIdx}"
                    value="${esc(opt)}"
                    placeholder="Option ${OPTION_LETTERS[optIdx]}"
                    aria-label="Question ${qIdx + 1} option ${OPTION_LETTERS[optIdx]}"
                  >
                </div>
              `).join('')}
            </div>
            <p class="muted small-text mt-sm">Select the radio button next to the correct answer.</p>
          </fieldset>
        `).join('')}

        ${builderError ? `<div class="cq-error" role="alert">${esc(builderError)}</div>` : ''}

        <div class="row mt">
          <button type="submit" class="btn btn-primary">Save custom quiz</button>
        </div>
      </form>

      <details class="import-details">
        <summary>Import JSON (optional)</summary>
        <p class="muted small-text mt-sm">Paste a JSON array of 5 objects with keys <code>q</code>, <code>opts</code> (4 strings), and <code>ans</code> (0 to 3).</p>
        <textarea id="importJsonInput" class="mono mt-sm" rows="6" placeholder='[{"q":"Question?","opts":["A","B","C","D"],"ans":0}]'></textarea>
        <button type="button" class="btn btn-small mt-sm" id="load-json-btn">Load JSON into form</button>
      </details>
    </section>

    <section class="card mb">
      <h2>Members (${members().length})</h2>
      ${members().map((m, i) => `
        <div class="lb-row ${m.id === S.userId ? 'me' : ''}">
          <span class="avatar ${avatarClass(i)}" aria-hidden="true">${esc(m.name[0].toUpperCase())}</span>
          <span class="member-meta">
            <span>${esc(m.name)}</span>
            ${m.role === 'host' ? '<span class="pill pill-warn">Host</span>' : ''}
          </span>
          <span class="pts">${weeklyScore(m)} pts</span>
          ${S.serverUrl && m.id !== S.userId ? `
            <button type="button" class="btn btn-small" data-host="${esc(m.id)}">Make host</button>
            <button type="button" class="btn btn-danger btn-small" data-kick="${esc(m.id)}">Kick</button>
          ` : ''}
        </div>
      `).join('')}
    </section>

    ${S.serverUrl ? `
      <section class="card">
        <h2>Danger zone</h2>
        <p class="muted">Deleting the community permanently removes its members, scores, and notes.</p>
        <button type="button" class="btn btn-danger-solid mt" id="delete-community-btn">Delete community</button>
      </section>
    ` : ''}
  `;

  document.getElementById('set-topic-btn').addEventListener('click', setTodayTopic);
  document.getElementById('clear-builder-btn').addEventListener('click', () => {
    customDraft = createEmptyDraft();
    builderError = '';
    builderDirty = false;
    render(true);
  });

  const topicInput = document.getElementById('customTopic');
  topicInput.addEventListener('input', () => {
    customDraft.topic = topicInput.value;
    builderDirty = true;
  });

  page.querySelectorAll('[data-cq-q]').forEach((el) => {
    el.addEventListener('input', () => {
      customDraft.questions[Number(el.dataset.cqQ)].q = el.value;
      builderDirty = true;
    });
  });

  page.querySelectorAll('[data-cq-opt]').forEach((el) => {
    el.addEventListener('input', () => {
      const [qi, oi] = el.dataset.cqOpt.split(':').map(Number);
      customDraft.questions[qi].opts[oi] = el.value;
      builderDirty = true;
    });
  });

  page.querySelectorAll('[data-cq-ans]').forEach((el) => {
    el.addEventListener('change', () => {
      customDraft.questions[Number(el.dataset.cqAns)].ans = Number(el.value);
      builderDirty = true;
    });
  });

  document.getElementById('custom-quiz-form').addEventListener('submit', (event) => {
    event.preventDefault();
    saveCustomQuiz();
  });

  document.getElementById('load-json-btn').addEventListener('click', loadJsonIntoBuilder);

  page.querySelectorAll('[data-kick]').forEach((btn) => {
    btn.addEventListener('click', () => kickMember(btn.dataset.kick));
  });
  page.querySelectorAll('[data-host]').forEach((btn) => {
    btn.addEventListener('click', () => transferHost(btn.dataset.host));
  });
  const delBtn = document.getElementById('delete-community-btn');
  if (delBtn) delBtn.addEventListener('click', deleteCommunity);
}

function loadJsonIntoBuilder() {
  const raw = document.getElementById('importJsonInput').value.trim();
  if (!raw) return toast('Paste JSON questions first');
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    builderError = 'Imported text is not valid JSON.';
    render(true);
    return;
  }
  if (!Array.isArray(parsed) || parsed.length !== 5 || parsed.some((q) => (
    !q || typeof q.q !== 'string' || !Array.isArray(q.opts) || q.opts.length !== 4 || !Number.isInteger(q.ans) || q.ans < 0 || q.ans > 3
  ))) {
    builderError = 'JSON must be an array of 5 objects with q, 4 opts strings, and ans (0 to 3).';
    render(true);
    return;
  }
  customDraft.questions = parsed.map((q) => ({
    q: q.q.trim(),
    opts: q.opts.map((o) => String(o).trim()),
    ans: q.ans,
  }));
  builderError = '';
  builderDirty = true;
  render(true);
  toast('Loaded 5 questions into the form');
}

async function setTodayTopic() {
  const topic = document.getElementById('topicSel').value;
  if (!topic) return;

  if (S.serverUrl) {
    try {
      const data = await apiPost('/api/topic', { topic });
      S.community = data.community;
      saveState();
      nav('home');
      toast(`Topic set: ${S.community.todayTopic}`);
    } catch (error) {
      toast(error.message);
    }
    return;
  }

  S.community.todayTopic = topic;
  S.community.topics = [];
  S.community.updatedAt = Date.now();
  saveState();
  persistOfflineRegistry();
  nav('home');
  toast(`Topic set: ${topic}`);
}

async function saveCustomQuiz() {
  const topic = customDraft.topic.trim();
  if (!topic) {
    builderError = 'Enter a custom topic name.';
    render(true);
    return;
  }
  if (builtInTopics.some((t) => t.toLowerCase() === topic.toLowerCase())) {
    builderError = 'That name matches a built-in topic. Choose a different custom name.';
    render(true);
    return;
  }
  const questions = customDraft.questions.map((item) => ({
    q: item.q.trim(),
    opts: item.opts.map((o) => o.trim()),
    ans: Number(item.ans),
  }));
  for (let i = 0; i < questions.length; i++) {
    const q = questions[i];
    if (!q.q || q.opts.some((o) => !o) || !Number.isInteger(q.ans) || q.ans < 0 || q.ans > 3) {
      builderError = `Complete question ${i + 1}: enter a prompt, all four options, and mark one correct answer.`;
      render(true);
      return;
    }
  }

  builderError = '';
  if (!S.serverUrl) {
    S.community.customQuizzes = (S.community.customQuizzes || []).filter(
      (q) => !(q.topic.toLowerCase() === topic.toLowerCase() && q.date === todayKey())
    );
    S.community.customQuizzes.push({ topic, date: todayKey(), questions, source: 'host', createdBy: S.userId });
    S.community.updatedAt = Date.now();
    customDraft = createEmptyDraft();
    builderDirty = false;
    saveState();
    persistOfflineRegistry();
    render(true);
    toast('Custom quiz saved');
    return;
  }

  try {
    const data = await apiPost('/api/custom-quiz', { topic, questions });
    S.community = data.community;
    customDraft = createEmptyDraft();
    builderDirty = false;
    saveState();
    render(true);
    toast('Custom quiz saved');
  } catch (error) {
    builderError = error.message;
    render(true);
    toast(error.message);
  }
}

async function kickMember(memberId) {
  if (!confirm('Remove this member from the community?')) return;
  try {
    const data = await apiPost('/api/kick', { memberId });
    S.community = data.community;
    saveState();
    render(true);
    toast('Member removed');
  } catch (error) {
    toast(error.message);
  }
}

async function transferHost(memberId) {
  if (!confirm('Transfer host controls to this member?')) return;
  try {
    const data = await apiPost('/api/transfer-host', { memberId });
    S.community = data.community;
    saveState();
    view = 'home';
    render();
    toast('Host role transferred');
  } catch (error) {
    toast(error.message);
  }
}

async function deleteCommunity() {
  if (!confirm('Permanently delete this community and all of its notes?')) return;
  try {
    await apiPost('/api/delete-community', {});
    localStorage.removeItem(LS);
    S = null;
    QZ = null;
    view = 'home';
    render();
    toast('Community deleted');
  } catch (error) {
    toast(error.message);
  }
}

async function leaveCommunity() {
  if (S && S.serverUrl) {
    if (isHost()) return toast('Transfer host or delete the community before leaving.');
    try {
      await apiPost('/api/leave', {});
      localStorage.removeItem(LS);
      S = null;
      QZ = null;
      view = 'home';
      render();
      toast('You left the community');
    } catch (error) {
      toast(error.message);
    }
    return;
  }

  if (isHost()) return toast('Host cannot leave in offline mode. Clear browser storage to reset.');
  const all = JSON.parse(localStorage.getItem(`${LS}_net`) || '{}');
  S.community.members = S.community.members.filter((m) => m.id !== S.userId);
  S.community.updatedAt = Date.now();
  all[S.community.code] = S.community;
  localStorage.setItem(`${LS}_net`, JSON.stringify(all));
  localStorage.removeItem(LS);
  S = null;
  QZ = null;
  view = 'home';
  render();
  toast('You left the community');
}

/* ================= KEYBOARD & SMART POLLING ================= */

document.addEventListener('keydown', (event) => {
  if (view !== 'quiz' || !QZ || QZ.loading || QZ.locked) return;
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const tag = event.target && event.target.tagName;
  if (tag && /^(INPUT|TEXTAREA|SELECT)$/.test(tag)) return;
  if (event.key >= '1' && event.key <= '4') {
    event.preventDefault();
    submitAnswer(Number(event.key) - 1);
  }
});

setInterval(async () => {
  if (document.hidden || !S || !S.community) return;
  if (!S.serverUrl) {
    persistOfflineRegistry();
    return;
  }
  if (pollInFlight || view === 'quiz') return;
  pollInFlight = true;
  try {
    const changed = await pullState();
    if (!changed) return;
    const active = document.activeElement;
    const isTyping = active && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName);
    if (isTyping || (view === 'admin' && builderDirty)) return;
    if (['home', 'votes', 'board', 'notes', 'admin'].includes(view)) {
      render(true);
    }
  } catch {
    // 401 is handled inside apiGet; transient network errors retry on next tick.
  } finally {
    pollInFlight = false;
  }
}, 5000);

/* ================= BOOT ================= */

initTheme();
render();
if (sameOriginUrl) {
  syncTopicsFromServer(sameOriginUrl);
}
