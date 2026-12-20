/* QuizHive frontend application (zero-build vanilla JS) */
'use strict';

const LS = 'quizhive_v1';
const DEMO_SS = 'quizhive_demo_v1';
const MISTAKES_LS = 'quizhive_mistakes_v1';
const THEME_KEY = 'quizhive_theme';
const DEFAULT_TIMEZONE = 'Asia/Kolkata';
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const OPTION_LETTERS = ['A', 'B', 'C', 'D'];
const ALLOWED_EXTS = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.txt', '.md']);
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
const COMMON_TIMEZONES = [
  'Asia/Kolkata',
  'UTC',
  'Asia/Singapore',
  'Asia/Dubai',
  'Asia/Tokyo',
  'Europe/London',
  'Europe/Berlin',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'Australia/Sydney',
];
const TITLES = {
  home: 'Home',
  quiz: 'Daily quiz',
  practice: 'Practice',
  votes: 'Topic voting',
  board: 'Leaderboard',
  notes: 'Notes',
  admin: 'Host panel',
};

const SYLLABUS_TOPICS = [
  'Deep Learning',
  'Generative AI',
  'AI Governance & Policy',
  'Smart Device Integration',
  'AI Security & Adversarial ML',
];
const BANK = window.QUIZHIVE_BANK || {};
let builtInTopics = Object.keys(BANK);
let isDemoMode = false;
let soloPractice = false;
let S = initInitialState();
let view = 'home';
let QZ = null;
let PR = null;
let practiceSelectedTopic = SYLLABUS_TOPICS[0];
let practiceSelectedUnit = 'all';
let customDraft = createEmptyDraft();
let builderError = '';
let builderDirty = false;
let pollInFlight = false;
let showTransferPanel = false;
let notesQuery = '';
let reviewFetchInFlight = false;
let lastActivityAt = Date.now();
let countdownTimer = null;
let activePreviewBlobUrl = null;

const sameOriginUrl = location.protocol === 'http:' || location.protocol === 'https:'
  ? location.origin
  : '';

/* ================= INITIAL STATE & DEMO MODE ================= */

function initInitialState() {
  const demo = loadDemoState();
  if (demo && demo.community) {
    isDemoMode = true;
    return demo;
  }
  return loadRealState();
}

function loadRealState() {
  try {
    return JSON.parse(localStorage.getItem(LS)) || null;
  } catch {
    return null;
  }
}

function loadDemoState() {
  try {
    return JSON.parse(sessionStorage.getItem(DEMO_SS)) || null;
  } catch {
    return null;
  }
}

function saveState() {
  try {
    if (isDemoMode) {
      sessionStorage.setItem(DEMO_SS, JSON.stringify(S));
    } else if (S) {
      localStorage.setItem(LS, JSON.stringify(S));
    }
  } catch {}
}

function clearCurrentSession() {
  if (isDemoMode) {
    try { sessionStorage.removeItem(DEMO_SS); } catch {}
    isDemoMode = false;
    S = loadRealState();
  } else {
    try { localStorage.removeItem(LS); } catch {}
    S = null;
  }
  QZ = null;
  PR = null;
  showTransferPanel = false;
}

function createDemoState() {
  const tz = DEFAULT_TIMEZONE;
  const today = todayKey(tz);
  const weekDays = weekDates(tz);
  const pastDays = weekDays.filter((d) => d < today);
  const d1 = pastDays[pastDays.length - 1] || shiftDateKey(today, -1);
  const d2 = pastDays[pastDays.length - 2] || shiftDateKey(today, -2);
  const d3 = pastDays[pastDays.length - 3] || shiftDateKey(today, -3);
  const now = Date.now();
  return {
    userId: 'demo-aarav',
    demo: true,
    community: {
      code: 'DEMO26',
      name: 'BSc AI Sem VI Study Group',
      hostId: 'demo-aarav',
      timezone: tz,
      todayTopic: 'Deep Learning',
      tomorrowTopic: 'Generative AI',
      rolloverDate: today,
      topics: [
        { name: 'Generative AI', date: today, votes: 4, createdBy: 'demo-meera' },
        { name: 'AI Security & Adversarial ML', date: today, votes: 3, createdBy: 'demo-rohan' },
        { name: 'Smart Device Integration', date: today, votes: 2, createdBy: 'demo-diya' },
      ],
      votes: {
        [today]: {
          votedBy: ['demo-aarav', 'demo-meera', 'demo-rohan', 'demo-diya', 'demo-kabir'],
          perTopic: {
            'Generative AI': ['demo-meera', 'demo-aarav', 'demo-diya', 'demo-kabir'],
            'AI Security & Adversarial ML': ['demo-rohan', 'demo-meera', 'demo-kabir'],
            'Smart Device Integration': ['demo-diya', 'demo-rohan'],
          },
        },
      },
      notes: [
        {
          id: 'demo-note-1',
          title: 'CNN vs Transformer quick comparison',
          body: 'CNNs extract local spatial patterns using shared kernels and pooling. Transformers use self-attention so every token attends across the full sequence.',
          author: 'Meera',
          authorId: 'demo-meera',
          fileName: null,
          hasFile: false,
          ts: now - 3600_000 * 6,
        },
        {
          id: 'demo-note-2',
          title: 'Regularization checklist for finals',
          body: 'Dropout randomly zeroes activations during training. Batch normalization stabilizes layer input distributions. Combine with Adam for smooth adaptive updates.',
          author: 'Aarav',
          authorId: 'demo-aarav',
          fileName: null,
          hasFile: false,
          ts: now - 3600_000 * 2,
        },
      ],
      customQuizzes: [],
      weeklySnapshots: [],
      members: [
        {
          id: 'demo-aarav',
          name: 'Aarav',
          role: 'host',
          results: {
            [d3]: { score: 148, total: 200, correct: 4 },
            [d2]: { score: 162, total: 200, correct: 4 },
            [d1]: { score: 174, total: 200, correct: 5 },
          },
          joinedAt: now - 86400_000 * 14,
        },
        {
          id: 'demo-meera',
          name: 'Meera',
          role: 'member',
          results: {
            [d3]: { score: 155, total: 200, correct: 4 },
            [d2]: { score: 170, total: 200, correct: 5 },
            [d1]: { score: 142, total: 200, correct: 4 },
            [today]: { score: 166, total: 200, correct: 4 },
          },
          joinedAt: now - 86400_000 * 12,
        },
        {
          id: 'demo-rohan',
          name: 'Rohan',
          role: 'member',
          results: {
            [d3]: { score: 120, total: 200, correct: 3 },
            [d2]: { score: 158, total: 200, correct: 4 },
            [d1]: { score: 168, total: 200, correct: 4 },
          },
          joinedAt: now - 86400_000 * 11,
        },
        {
          id: 'demo-diya',
          name: 'Diya',
          role: 'member',
          results: {
            [d2]: { score: 139, total: 200, correct: 4 },
            [d1]: { score: 151, total: 200, correct: 4 },
            [today]: { score: 144, total: 200, correct: 4 },
          },
          joinedAt: now - 86400_000 * 9,
        },
        {
          id: 'demo-kabir',
          name: 'Kabir',
          role: 'member',
          results: {
            [d1]: { score: 126, total: 200, correct: 3 },
          },
          joinedAt: now - 86400_000 * 7,
        },
      ],
      created: now - 86400_000 * 14,
      updatedAt: now,
    },
  };
}

function enterDemoMode() {
  isDemoMode = true;
  S = createDemoState();
  QZ = null;
  PR = null;
  showTransferPanel = false;
  view = 'home';
  saveState();
  render();
  toast('Interactive demo loaded');
}

function exitDemoMode() {
  try { sessionStorage.removeItem(DEMO_SS); } catch {}
  isDemoMode = false;
  S = loadRealState();
  QZ = null;
  PR = null;
  showTransferPanel = false;
  view = 'home';
  render();
  toast('Exited demo mode');
}

/* ================= MISTAKE BANK ================= */

function loadMistakes() {
  try {
    const parsed = JSON.parse(localStorage.getItem(MISTAKES_LS) || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function saveMistakes(map) {
  try {
    localStorage.setItem(MISTAKES_LS, JSON.stringify(map));
  } catch {}
}

function recordMistake(item, topic) {
  if (!item || !item.q || !Array.isArray(item.opts) || item.opts.length !== 4) return;
  const ans = Number.isInteger(item.correctIndex) ? item.correctIndex : item.ans;
  if (!Number.isInteger(ans) || ans < 0 || ans > 3) return;
  const key = item.q.trim().toLowerCase();
  const map = loadMistakes();
  map[key] = {
    q: item.q,
    opts: item.opts,
    ans,
    ...(item.explanation ? { explanation: item.explanation } : {}),
    ...(item.unit ? { unit: item.unit } : {}),
    topic: topic || 'General',
    missedAt: Date.now(),
  };
  saveMistakes(map);
}

function removeMistakeByQuestion(qText) {
  const key = String(qText || '').trim().toLowerCase();
  const map = loadMistakes();
  if (!Object.hasOwn(map, key)) return false;
  delete map[key];
  saveMistakes(map);
  return true;
}

function mistakesList() {
  return Object.values(loadMistakes()).sort((a, b) => (b.missedAt || 0) - (a.missedAt || 0));
}

/* ================= THEME ================= */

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

/* ================= TIMEZONE & DATE HELPERS ================= */

function roomTimezone() {
  return (S && S.community && S.community.timezone) || DEFAULT_TIMEZONE;
}

function todayKey(timeZone = roomTimezone(), dateInput = new Date()) {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const year = parts.find((p) => p.type === 'year').value;
    const month = parts.find((p) => p.type === 'month').value;
    const day = parts.find((p) => p.type === 'day').value;
    return `${year}-${month}-${day}`;
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

function shiftDateKey(dateStr, deltaDays) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const shifted = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}-${String(shifted.getUTCDate()).padStart(2, '0')}`;
}

function weekKey(dateInput = new Date(), timeZone = roomTimezone()) {
  const key = typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateInput)
    ? dateInput
    : todayKey(timeZone, dateInput);
  const [y, m, d] = key.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const wk = Math.ceil((((date.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(wk).padStart(2, '0')}`;
}

function weekDates(timeZone = roomTimezone()) {
  const today = todayKey(timeZone);
  const [y, m, d] = today.split('-').map(Number);
  const dayOfWeek = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const offsetToMon = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  const monday = shiftDateKey(today, offsetToMon);
  return Array.from({ length: 7 }, (_, i) => shiftDateKey(monday, i));
}

function msUntilNextMidnight(timeZone = roomTimezone()) {
  const now = new Date();
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now);
    const get = (t) => Number(parts.find((p) => p.type === t).value);
    const elapsedMs = ((get('hour') * 3600) + (get('minute') * 60) + get('second')) * 1000 + now.getMilliseconds();
    return Math.max(0, 86400_000 - elapsedMs);
  } catch {
    return 0;
  }
}

function formatRolloverCountdown(timeZone = roomTimezone()) {
  const ms = msUntilNextMidnight(timeZone);
  const totalMins = Math.max(1, Math.ceil(ms / 60_000));
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  const duration = hours > 0 ? `${hours}h ${String(mins).padStart(2, '0')}m` : `${mins}m`;
  return `Next quiz in ${duration} (${timeZone})`;
}

function startCountdownTicker() {
  clearInterval(countdownTimer);
  countdownTimer = null;
  const el = document.getElementById('rollover-countdown');
  if (!el) return;
  const update = () => {
    const target = document.getElementById('rollover-countdown');
    if (!target) {
      clearInterval(countdownTimer);
      countdownTimer = null;
      return;
    }
    target.textContent = formatRolloverCountdown(roomTimezone());
  };
  update();
  countdownTimer = setInterval(update, 30_000);
}

function isSaturday(timeZone = roomTimezone()) {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short' }).format(new Date()) === 'Sat';
  } catch {
    return new Date().getUTCDay() === 6;
  }
}

/* ================= GENERAL UTILITIES ================= */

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

function resolveBuiltInTopic(topic) {
  if (typeof topic !== 'string' || !topic.trim()) return null;
  if (Object.hasOwn(BANK, topic)) return topic;
  const target = topic.trim().toLowerCase();
  return Object.keys(BANK).find((key) => key.toLowerCase() === target) || null;
}

function orderedTopicsSplit(topicsList = builtInTopics) {
  const syllabusSet = new Set(SYLLABUS_TOPICS.map((t) => t.toLowerCase()));
  const syllabus = SYLLABUS_TOPICS.filter((t) => topicsList.some((k) => k.toLowerCase() === t.toLowerCase()));
  const general = topicsList.filter((t) => !syllabusSet.has(t.toLowerCase()));
  return { syllabus, general };
}

function renderTopicOptgroups({ selectedTopic = '', customTopics = [], includeCounts = false } = {}) {
  const { syllabus, general } = orderedTopicsSplit(builtInTopics);
  const renderOpt = (t) => {
    const countLabel = includeCounts && Array.isArray(BANK[t]) ? ` (${BANK[t].length} questions)` : '';
    const isSelected = t.toLowerCase() === String(selectedTopic || '').toLowerCase();
    return `<option value="${esc(t)}" ${isSelected ? 'selected' : ''}>${esc(t)}${countLabel}</option>`;
  };
  const parts = [];
  const filteredSyllabus = includeCounts ? syllabus.filter((t) => Array.isArray(BANK[t]) && BANK[t].length > 0) : syllabus;
  const filteredGeneral = includeCounts ? general.filter((t) => Array.isArray(BANK[t]) && BANK[t].length > 0) : general;
  if (filteredSyllabus.length) {
    parts.push(`<optgroup label="B.Sc. AI Syllabus">${filteredSyllabus.map(renderOpt).join('')}</optgroup>`);
  }
  const uniqueCustom = [...new Set(customTopics.filter((t) => t && !resolveBuiltInTopic(t)))];
  if (uniqueCustom.length) {
    parts.push(`<optgroup label="Custom Topics">${uniqueCustom.map((t) => {
      const isSelected = t.toLowerCase() === String(selectedTopic || '').toLowerCase();
      return `<option value="${esc(t)}" ${isSelected ? 'selected' : ''}>${esc(t)}</option>`;
    }).join('')}</optgroup>`);
  }
  if (filteredGeneral.length) {
    parts.push(`<optgroup label="General Subjects">${filteredGeneral.map(renderOpt).join('')}</optgroup>`);
  }
  return parts.join('');
}

function getQuestions(topic, n = 5) {
  const today = todayKey();
  const target = topic.toLowerCase();
  const builtInKey = resolveBuiltInTopic(topic);
  const quizzes = S.community.customQuizzes || [];
  const exactToday = quizzes.find((q) => q.topic.toLowerCase() === target && q.date === today);
  const latestHost = !exactToday
    ? quizzes
        .filter((q) => q.topic.toLowerCase() === target && q.source === 'host')
        .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))[0]
    : null;
  const custom = exactToday || latestHost;
  const bank = (builtInKey && BANK[builtInKey]) || (custom && custom.questions.map((q) => [q.q, q.opts, q.ans]));
  if (!bank || bank.length < n) {
    throw new Error('No questions are available for this topic yet. Ask the host to add custom questions.');
  }
  const r = rnd(hash(`${S.community.code}|${topic}|${today}`));
  const idx = [...bank.keys()];
  for (let i = idx.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  return idx.slice(0, n).map((i) => ({
    q: bank[i][0],
    opts: bank[i][1],
    ans: bank[i][2],
    ...(bank[i][3] ? { explanation: bank[i][3] } : {}),
  }));
}

function members() {
  return (S && S.community && S.community.members) || [];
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
  const tz = roomTimezone();
  const wk = weekKey(new Date(), tz);
  let total = 0;
  for (const [date, res] of Object.entries(member.results || {})) {
    if (weekKey(date, tz) === wk) total += res.score || 0;
  }
  return total;
}

function calcStreak(user) {
  if (!user || !user.results) return 0;
  const today = todayKey();
  let streak = 0;
  let cursor = user.results[today] ? today : shiftDateKey(today, -1);
  while (user.results[cursor]) {
    streak++;
    cursor = shiftDateKey(cursor, -1);
  }
  return streak;
}

function rollOfflineTopic() {
  if (!S || !S.community || S.serverUrl) return;
  const c = S.community;
  const today = todayKey(c.timezone || DEFAULT_TIMEZONE);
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
  return `${location.href.split('?')[0].split('#')[0]}?join=${encodeURIComponent(code)}`;
}

function restoreUrl() {
  const base = sameOriginUrl ? `${sameOriginUrl}/` : location.href.split('?')[0].split('#')[0];
  return `${base}#restore=${encodeURIComponent(S.community.code)}:${encodeURIComponent(S.token)}`;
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
    toast(`Could not copy ${label.toLowerCase()}. Copy manually.`);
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

function isOnlineRoom() {
  return !!(S && S.serverUrl && !isDemoMode);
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
  const response = await fetchWithWake(S.serverUrl + path, { headers: authHeaders() });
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
  if (!S || isDemoMode) return;
  clearCurrentSession();
  view = 'home';
  render();
  toast('Your session ended. Rejoin the community to continue.');
}

async function syncTopicsFromServer(baseUrl = (isOnlineRoom() && S.serverUrl) || sameOriginUrl) {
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
  if (!isOnlineRoom() || !S.community) return false;
  const since = options.force ? '' : `?since=${encodeURIComponent(S.community.updatedAt || 0)}`;
  const data = await apiGet(`/api/communities/${encodeURIComponent(S.community.code)}/state${since}`);
  if (data.unchanged) return false;
  const changed = !S.community || S.community.updatedAt !== data.community.updatedAt;
  if (data.memberId) S.userId = data.memberId;
  S.community = data.community;
  saveState();
  return changed;
}

async function loadReport() {
  if (!isOnlineRoom()) return;
  try {
    const data = await apiGet(`/api/communities/${encodeURIComponent(S.community.code)}/report`);
    S.report = data;
    saveState();
    if (view === 'board') render();
  } catch (error) {
    toast(error.message);
  }
}

/* ================= CROSS-DEVICE HASH RECOVERY ================= */

async function checkHashRestore() {
  const rawHash = location.hash || '';
  const match = rawHash.match(/^#restore=([^:&]+):([^&]+)$/);
  if (!match) return false;

  // Strip the sensitive token from the address bar immediately.
  history.replaceState(null, '', location.pathname + location.search);

  const code = decodeURIComponent(match[1]).trim().toUpperCase();
  const token = decodeURIComponent(match[2]).trim();
  if (!code || !token || !sameOriginUrl) {
    toast('Invalid recovery link.');
    return false;
  }

  const existingReal = loadRealState();
  if (existingReal && existingReal.community && (existingReal.community.code !== code || existingReal.token !== token)) {
    const ok = confirm(`Replace your current session (${existingReal.community.name}) with room ${code}?`);
    if (!ok) return false;
  }

  try {
    const response = await fetchWithWake(`${sameOriginUrl}/api/communities/${encodeURIComponent(code)}/state`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = await response.json();
    if (!response.ok || !data.community || !data.memberId) {
      throw new Error(data.error || 'Could not restore session from link.');
    }
    try { sessionStorage.removeItem(DEMO_SS); } catch {}
    isDemoMode = false;
    S = {
      userId: data.memberId,
      token,
      serverUrl: sameOriginUrl,
      community: data.community,
    };
    saveState();
    view = 'home';
    render();
    toast(`Restored session for ${data.community.name}`);
    return true;
  } catch (error) {
    toast(error.message);
    return false;
  }
}

/* ================= SERVICE WORKER ================= */

function registerServiceWorker() {
  if (!sameOriginUrl || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

/* ================= ROUTER ================= */

function nav(target) {
  if (QZ && view === 'quiz' && target !== 'quiz') {
    clearInterval(QZ.timer);
    QZ.timer = null;
  }
  view = target;
  render();
  if (target === 'board' && isOnlineRoom()) loadReport();
}

function renderDemoBanner() {
  const slot = document.getElementById('demo-banner-slot');
  if (!slot) return;
  if (!isDemoMode) {
    slot.innerHTML = '';
    return;
  }
  slot.innerHTML = `
    <div class="demo-banner" role="region" aria-label="Demo mode notice">
      <div class="demo-banner-inner">
        <span>Interactive demo mode. Changes stay local in this tab.</span>
        <button type="button" class="btn btn-quiet btn-small" id="exit-demo-btn">Exit demo</button>
      </div>
    </div>
  `;
  document.getElementById('exit-demo-btn').addEventListener('click', exitDemoMode);
}

function render(preserveScroll = false) {
  const prevScroll = preserveScroll ? window.scrollY : null;
  rollOfflineTopic();
  renderDemoBanner();

  const main = document.getElementById('main');
  const sub = document.getElementById('brand-sub');
  if (!main) return;

  if (!S || !S.community) {
    if (soloPractice) {
      const savedRoom = loadRealState();
      const hasSavedRoom = !!(savedRoom && savedRoom.community);
      if (sub) sub.textContent = 'B.Sc. AI Syllabus & General Practice';
      main.innerHTML = `
        <div class="solo-practice-bar">
          <span class="small-text" style="font-weight:600">Standalone practice mode (no room required)</span>
          <button type="button" class="btn btn-quiet btn-small" id="exit-solo-practice-btn">${hasSavedRoom ? 'Return to room' : 'Back to home'}</button>
        </div>
        <div id="page"></div>
      `;
      document.getElementById('exit-solo-practice-btn').addEventListener('click', () => exitSoloPractice());
      renderPractice(document.getElementById('page'));
      if (prevScroll !== null) {
        window.scrollTo({ top: prevScroll, behavior: 'instant' in window ? 'instant' : 'auto' });
      }
      return;
    }
    if (sub) sub.textContent = 'Shared daily quizzes for study groups';
    renderLanding(main);
    return;
  }

  if (sub) sub.textContent = `${S.community.name} (${S.community.code})`;

  const tabs = ['home', 'quiz', 'practice', 'votes', 'board', 'notes'];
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
    practice: renderPractice,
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
    return raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  } catch {
    return '';
  }
}

function openSoloPractice(topic = null) {
  soloPractice = true;
  view = 'practice';
  practiceSelectedUnit = 'all';
  if (topic) {
    practiceSelectedTopic = topic;
    startPracticeRun(topic, 'all');
    return;
  }
  PR = null;
  render();
}

function exitSoloPractice(focusId = '') {
  soloPractice = false;
  PR = null;
  view = 'home';
  if (!S || !S.community) {
    const saved = loadRealState();
    if (saved && saved.community && !focusId) S = saved;
  }
  if (location.search && new URLSearchParams(location.search).has('practice')) {
    const params = new URLSearchParams(location.search);
    params.delete('practice');
    const qs = params.toString();
    history.replaceState(null, '', location.pathname + (qs ? `?${qs}` : '') + location.hash);
  }
  render();
  if (focusId) {
    const el = document.getElementById(focusId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.focus();
    }
  }
}

function applyPracticeUrlParam() {
  try {
    const raw = new URLSearchParams(location.search).get('practice');
    if (!raw) return false;
    const trimmed = raw.trim();
    const hasRoom = !!(S && S.community);
    if (trimmed.toLowerCase() === 'syllabus') {
      if (hasRoom) {
        practiceSelectedTopic = SYLLABUS_TOPICS[0];
        view = 'practice';
        PR = null;
        render();
      } else {
        openSoloPractice(null);
      }
      return true;
    }
    const matched = resolveBuiltInTopic(trimmed);
    if (matched) {
      practiceSelectedTopic = matched;
      if (hasRoom) {
        view = 'practice';
        startPracticeRun(matched);
      } else {
        openSoloPractice(matched);
      }
      return true;
    }
  } catch {}
  return false;
}

function renderLanding(main) {
  const inviteCode = getInviteCodeFromUrl();
  const availableSyllabus = SYLLABUS_TOPICS.filter((t) => Array.isArray(BANK[t]) && BANK[t].length > 0);
  main.innerHTML = `
    <section class="hero">
      <h1>Learn together with daily quizzes.</h1>
      <p>Create a study room, play the same five questions every day, practice missed questions, share notes, and track weekly standings.</p>
      ${inviteCode ? `<div class="hero-note">Invite code <span class="mono">${esc(inviteCode)}</span> is ready below. Enter your name to join.</div>` : ''}
      <div class="hero-actions">
        <button type="button" class="btn btn-primary" id="landing-practice-btn">Practice syllabus</button>
        <button type="button" class="btn btn-quiet" id="try-demo-btn">Try interactive demo</button>
      </div>
    </section>

    <section class="card syllabus-card" aria-labelledby="syllabus-heading">
      <div class="row-between">
        <div>
          <h2 id="syllabus-heading" style="margin-bottom:2px">B.Sc. AI Syllabus Quick Practice</h2>
          <p class="muted small-text">Launch a 5-question unscored quiz in one click, with explanations and no room needed.</p>
        </div>
      </div>
      <div class="syllabus-grid">
        ${availableSyllabus.map((topic) => `
          <button type="button" class="syllabus-btn" data-quick-syllabus="${esc(topic)}">
            <span class="syllabus-btn-title">${esc(topic)}</span>
            <span class="syllabus-btn-meta">${BANK[topic].length} questions · 1-click practice</span>
          </button>
        `).join('')}
      </div>
    </section>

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

    <details class="card landing-advanced">
      <summary>Connection and offline settings</summary>
      <label for="srvurl">Backend server URL</label>
      <input id="srvurl" type="text" value="${esc(sameOriginUrl)}" placeholder="Leave blank for browser-only offline mode">
      <label class="checkbox-label">
        <input id="offlineMode" type="checkbox">
        <span>Use browser-only offline mode (stored in this browser)</span>
      </label>
    </details>
  `;

  document.getElementById('landing-practice-btn').addEventListener('click', () => openSoloPractice(null));
  document.getElementById('try-demo-btn').addEventListener('click', enterDemoMode);
  main.querySelectorAll('[data-quick-syllabus]').forEach((btn) => {
    btn.addEventListener('click', () => openSoloPractice(btn.dataset.quickSyllabus));
  });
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
      isDemoMode = false;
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
  const tz = DEFAULT_TIMEZONE;
  isDemoMode = false;
  S = {
    userId: uid,
    community: {
      name,
      code,
      hostId: uid,
      timezone: tz,
      members: [{ id: uid, name: userName, role: 'host', results: {}, joinedAt: now }],
      todayTopic: null,
      tomorrowTopic: null,
      rolloverDate: todayKey(tz),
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
      isDemoMode = false;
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
  isDemoMode = false;
  S = { userId: uid, community: comm };
  saveState();
  view = 'home';
  render();
  toast(`Welcome to ${comm.name}`);
}

function persistOfflineRegistry() {
  if (!S || !S.community || S.serverUrl || isDemoMode) return;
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
  const today = todayKey();
  const doneCount = members().filter((m) => m.results && m.results[today]).length;
  const streak = calcStreak(user);
  const mistakeTotal = mistakesList().length;

  page.innerHTML = `
    <section class="card mb">
      <div class="row-between">
        <div>
          <h2>${esc(c.name)}</h2>
          <p class="muted small-text">${isDemoMode ? 'Interactive demo' : (isOnlineRoom() ? 'Online room' : 'Browser-only offline room')} · ${members().length} ${members().length === 1 ? 'member' : 'members'} · ${esc(roomTimezone())}</p>
          <div class="room-code-bar">
            <span class="code-badge" aria-label="Room code ${esc(c.code)}">${esc(c.code)}</span>
            <button type="button" class="btn btn-quiet btn-small" id="copy-code-btn">Copy code</button>
            <button type="button" class="btn btn-quiet btn-small" id="copy-link-btn">Copy invite link</button>
            ${isOnlineRoom() ? '<button type="button" class="btn btn-small" id="transfer-toggle-btn">Transfer to another device</button>' : ''}
          </div>
        </div>
        ${isDemoMode ? '' : '<button type="button" class="btn btn-small" id="leave-btn">Leave</button>'}
      </div>
      ${isOnlineRoom() && showTransferPanel ? `
        <div class="restore-box" role="note">
          <strong>Private device recovery link</strong>
          <p>Anyone with this link can act as ${esc(user ? user.name : 'this member')} in ${esc(c.name)}. The token stays in the URL fragment (<span class="inline-code">#restore=...</span>) so it is not sent to server logs.</p>
          <div class="row mt-sm">
            <button type="button" class="btn btn-small btn-primary" id="copy-restore-btn">Copy recovery link</button>
            <button type="button" class="btn btn-small" id="hide-restore-btn">Hide</button>
          </div>
        </div>
      ` : ''}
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
        <p class="muted mt-sm">Mistake bank: ${mistakeTotal} saved ${mistakeTotal === 1 ? 'question' : 'questions'}</p>
        <div class="row mt">
          <button type="button" class="btn btn-small" id="open-board-btn">${isSaturday() ? 'View Saturday report' : 'Open leaderboard'}</button>
          <button type="button" class="btn btn-quiet btn-small" id="open-practice-btn">Practice mode</button>
        </div>
      </section>
    </div>

    <section class="card mt">
      <h2>How QuizHive works</h2>
      <ol class="steps-list">
        <li>The host picks today's topic, or locks the top recommendation for tomorrow.</li>
        <li>Everyone answers the same five questions with a 30-second timer per question.</li>
        <li>Missed questions are saved locally in your Practice Mistake Bank for review.</li>
        <li>Share weekly summaries or PNG result cards from the Leaderboard tab.</li>
      </ol>
    </section>
  `;

  document.getElementById('copy-code-btn').addEventListener('click', () => copyText(c.code, 'Code'));
  document.getElementById('copy-link-btn').addEventListener('click', () => copyText(inviteUrl(c.code), 'Invite link'));
  const leaveBtn = document.getElementById('leave-btn');
  if (leaveBtn) leaveBtn.addEventListener('click', leaveCommunity);
  document.getElementById('open-board-btn').addEventListener('click', () => nav('board'));
  document.getElementById('open-practice-btn').addEventListener('click', () => nav('practice'));

  const transferBtn = document.getElementById('transfer-toggle-btn');
  if (transferBtn) {
    transferBtn.addEventListener('click', () => {
      showTransferPanel = !showTransferPanel;
      render(true);
    });
  }
  const copyRestoreBtn = document.getElementById('copy-restore-btn');
  if (copyRestoreBtn) copyRestoreBtn.addEventListener('click', () => copyText(restoreUrl(), 'Recovery link'));
  const hideRestoreBtn = document.getElementById('hide-restore-btn');
  if (hideRestoreBtn) {
    hideRestoreBtn.addEventListener('click', () => {
      showTransferPanel = false;
      render(true);
    });
  }

  const playBtn = document.getElementById('play-quiz-btn');
  if (playBtn) playBtn.addEventListener('click', () => nav('quiz'));
  const reviewBtn = document.getElementById('view-review-btn');
  if (reviewBtn) reviewBtn.addEventListener('click', () => nav('quiz'));
  const pickBtn = document.getElementById('pick-topic-btn');
  if (pickBtn) pickBtn.addEventListener('click', () => nav(isHost() ? 'admin' : 'votes'));
}

/* ================= DAILY QUIZ & REVIEW ================= */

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
    if (isOnlineRoom() && !reviewFetchInFlight) {
      reviewFetchInFlight = true;
      page.innerHTML = `
        <section class="card center">
          <h2>Loading your quiz review...</h2>
          <p class="stat-value mt-sm">${existing.score}/${existing.total}</p>
          <p class="countdown-note" id="rollover-countdown">${esc(formatRolloverCountdown(roomTimezone()))}</p>
        </section>
      `;
      startCountdownTicker();
      apiGet(`/api/communities/${encodeURIComponent(c.code)}/review`)
        .then((data) => {
          const summary = {
            date: data.date,
            code: c.code,
            topic: data.topic || c.todayTopic,
            score: data.result.score,
            total: data.result.total,
            correct: data.result.correct ?? (data.review || []).filter((r) => r.isCorrect).length,
            review: data.review || [],
          };
          S.lastReview = summary;
          saveState();
          if (view === 'quiz') renderResultWithReview(document.getElementById('page'), summary);
        })
        .catch(() => {
          if (view === 'quiz') renderAlreadyPlayedFallback(document.getElementById('page'), existing);
        })
        .finally(() => {
          reviewFetchInFlight = false;
        });
      return;
    }
    renderAlreadyPlayedFallback(page, existing);
    return;
  }

  if (!QZ) {
    QZ = { qs: [], i: 0, score: 0, secs: 30, deadline: 0, results: [], answers: [], review: [], locked: false, loading: isOnlineRoom(), timer: null };
    if (isOnlineRoom()) {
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

function renderAlreadyPlayedFallback(page, existing) {
  if (!page) return;
  page.innerHTML = `
    <section class="card center">
      <h2>Already played today</h2>
      <p class="stat-value mt-sm">${existing.score}/${existing.total}</p>
      <p class="countdown-note" id="rollover-countdown">${esc(formatRolloverCountdown(roomTimezone()))}</p>
      <p class="muted mt-sm">New questions unlock at midnight in your room timezone and are identical for every member.</p>
      <div class="row mt" style="justify-content:center">
        <button type="button" class="btn btn-primary" id="already-board-btn">See leaderboard</button>
        <button type="button" class="btn" id="already-practice-btn">Practice mode</button>
      </div>
    </section>
  `;
  startCountdownTicker();
  document.getElementById('already-board-btn').addEventListener('click', () => nav('board'));
  document.getElementById('already-practice-btn').addEventListener('click', () => nav('practice'));
}

function drawQuizQuestion(page) {
  if (!page || !QZ) return;
  const q = QZ.qs[QZ.i];
  QZ.locked = false;
  QZ.deadline = Date.now() + 30_000;
  QZ.secs = 30;

  page.innerHTML = `
    <section class="card">
      <div class="row-between">
        <span class="pill pill-accent">${esc(S.community.todayTopic)}</span>
        <div class="row" style="gap:8px">
          <span class="pill tabular" id="q-timer">30s</span>
          <span class="pill tabular">Q ${QZ.i + 1}/${QZ.qs.length}${isOnlineRoom() ? '' : ` · ${QZ.score} pts`}</span>
        </div>
      </div>
      <div class="timerbar" role="progressbar" aria-label="Time remaining" aria-valuemin="0" aria-valuemax="30" aria-valuenow="30">
        <div id="tb" style="width:100%"></div>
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
    const remainingMs = Math.max(0, QZ.deadline - Date.now());
    QZ.secs = Math.max(0, Math.ceil(remainingMs / 1000));
    const tb = document.getElementById('tb');
    const timerLabel = document.getElementById('q-timer');
    const barWrap = tb ? tb.parentElement : null;
    if (!tb) {
      clearInterval(QZ.timer);
      return;
    }
    const pct = (remainingMs / 30_000) * 100;
    tb.style.width = `${pct}%`;
    tb.classList.toggle('urgent', QZ.secs <= 7);
    if (barWrap) barWrap.setAttribute('aria-valuenow', String(QZ.secs));
    if (timerLabel) timerLabel.textContent = `${QZ.secs}s`;
    if (remainingMs <= 0) {
      clearInterval(QZ.timer);
      submitAnswer(-1);
    }
  }, 250);
}

function submitAnswer(chosenIndex) {
  if (!QZ || QZ.locked) return;
  QZ.locked = true;
  clearInterval(QZ.timer);

  const q = QZ.qs[QZ.i];
  const online = isOnlineRoom();
  const secsLeft = QZ.deadline ? Math.max(0, Math.ceil((QZ.deadline - Date.now()) / 1000)) : Math.max(0, QZ.secs);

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
      ...(q.explanation ? { explanation: q.explanation } : {}),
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
      // Capture missed daily quiz questions into the local Mistake Bank.
      for (const item of summary.review) {
        if (!item.isCorrect) recordMistake(item, summary.topic);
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
  const missedCount = review.filter((item) => !item.isCorrect).length;
  page.innerHTML = `
    <section class="card center mb">
      <span class="pill pill-accent">${esc(summary.topic || S.community.todayTopic)}</span>
      <h2 class="mt-sm" style="font-size:22px">Quiz complete</h2>
      <p class="stat-value mt-sm" style="font-size:40px">${summary.score}<span class="muted" style="font-size:16px;font-weight:500"> / ${summary.total} pts</span></p>
      <p class="muted mt-sm">${summary.correct}/${review.length || 5} correct (speed bonus included)</p>
      <p class="countdown-note" id="rollover-countdown">${esc(formatRolloverCountdown(roomTimezone()))}</p>
      ${missedCount ? `<p class="muted small-text mt-sm">${missedCount} missed ${missedCount === 1 ? 'question was' : 'questions were'} saved to your Mistake Bank in Practice.</p>` : ''}
      <div class="row mt" style="justify-content:center">
        <button type="button" class="btn btn-primary" id="result-board-btn">View leaderboard</button>
        <button type="button" class="btn" id="result-practice-btn">Practice mistakes</button>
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
                ${item.explanation ? `<p class="explanation-text">${esc(item.explanation)}</p>` : ''}
              </article>
            `;
          }).join('')}
        </div>
      </section>
    ` : ''}
  `;

  startCountdownTicker();
  document.getElementById('result-board-btn').addEventListener('click', () => nav('board'));
  document.getElementById('result-practice-btn').addEventListener('click', () => nav('practice'));
  document.getElementById('result-notes-btn').addEventListener('click', () => nav('notes'));
}

/* ================= UNSCORED PRACTICE MODE & MISTAKE BANK ================= */

function shuffleArray(list) {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function getTopicUnits(topic) {
  const bank = BANK[topic];
  if (!Array.isArray(bank)) return [];
  const counts = new Map();
  for (const row of bank) {
    const unit = row[4];
    if (typeof unit === 'string' && unit.trim()) {
      counts.set(unit, (counts.get(unit) || 0) + 1);
    }
  }
  return [...counts.entries()].map(([unit, count]) => ({ unit, count }));
}

function renderUnitFilterHtml(topic, selectedUnit) {
  const units = getTopicUnits(topic);
  if (!units.length) return '';
  const total = BANK[topic].length;
  const validSelection = selectedUnit === 'all' || units.some((u) => u.unit === selectedUnit)
    ? selectedUnit
    : 'all';
  return `
    <label for="practice-unit-sel">Unit filter</label>
    <select id="practice-unit-sel">
      <option value="all" ${validSelection === 'all' ? 'selected' : ''}>All units (${total} questions)</option>
      ${units.map(({ unit, count }) => `<option value="${esc(unit)}" ${validSelection === unit ? 'selected' : ''}>${esc(unit)} (${count} ${count === 1 ? 'question' : 'questions'})</option>`).join('')}
    </select>
  `;
}

function startPracticeRun(topic, unit = 'all') {
  const bank = BANK[topic];
  if (!bank || !bank.length) return toast('No questions available for that topic');
  const pool = unit && unit !== 'all'
    ? bank.filter((row) => row[4] === unit)
    : bank;
  if (!pool.length) return toast('No questions available for that unit');
  const chosen = shuffleArray(pool).slice(0, 5).map(([q, opts, ans, explanation, rowUnit]) => ({
    q,
    opts,
    ans,
    ...(explanation ? { explanation } : {}),
    ...(rowUnit ? { unit: rowUnit } : {}),
    topic,
  }));
  PR = { mode: 'topic', label: topic, qs: chosen, i: 0, correct: 0, picked: null, removedFromBank: false };
  render(true);
}

function startMistakePractice() {
  const saved = mistakesList();
  if (!saved.length) return toast('Your mistake bank is empty');
  const chosen = shuffleArray(saved).slice(0, 5);
  PR = { mode: 'mistakes', label: 'Mistake Bank', qs: chosen, i: 0, correct: 0, picked: null, removedFromBank: false };
  render(true);
}

function renderPractice(page) {
  if (PR && PR.i < PR.qs.length) {
    renderPracticeQuestion(page);
    return;
  }
  if (PR && PR.i >= PR.qs.length) {
    const done = PR;
    PR = null;
    const remaining = mistakesList().length;
    const hasSavedRoom = !!(loadRealState()?.community);
    const showGroupBridge = soloPractice && (!S || !S.community) && !hasSavedRoom;
    page.innerHTML = `
      <section class="card center">
        <span class="pill pill-accent">${esc(done.label)}</span>
        <h2 class="mt-sm" style="font-size:22px">Practice finished</h2>
        <p class="stat-value mt-sm">${done.correct}/${done.qs.length}</p>
        <p class="muted mt-sm">Unscored session: your daily score and leaderboard were not affected.</p>
        <p class="muted small-text mt-sm">Mistake bank remaining: ${remaining} ${remaining === 1 ? 'question' : 'questions'}</p>
        <div class="row mt" style="justify-content:center">
          <button type="button" class="btn btn-primary" id="pr-again-btn">Back to practice</button>
          ${remaining ? '<button type="button" class="btn" id="pr-mistakes-btn">Practice mistakes</button>' : ''}
        </div>
      </section>
      ${showGroupBridge ? `
        <section class="card card-subtle mt center solo-bridge-card" aria-labelledby="group-bridge-heading">
          <h2 id="group-bridge-heading" style="margin-bottom:6px">Study with your group</h2>
          <p class="muted">Create or join a room for shared daily quizzes, streaks, voting, and weekly leaderboards. Your Mistake Bank carries over automatically.</p>
          <div class="row mt" style="justify-content:center">
            <button type="button" class="btn btn-primary" id="bridge-create-btn">Create a room</button>
            <button type="button" class="btn btn-quiet" id="bridge-join-btn">Join with a code</button>
          </div>
        </section>
      ` : ''}
    `;
    document.getElementById('pr-again-btn').addEventListener('click', () => render(true));
    const retryBtn = document.getElementById('pr-mistakes-btn');
    if (retryBtn) retryBtn.addEventListener('click', startMistakePractice);
    const bridgeCreate = document.getElementById('bridge-create-btn');
    if (bridgeCreate) bridgeCreate.addEventListener('click', () => exitSoloPractice('cname'));
    const bridgeJoin = document.getElementById('bridge-join-btn');
    if (bridgeJoin) bridgeJoin.addEventListener('click', () => exitSoloPractice('jcode'));
    return;
  }

  const mistakes = mistakesList();
  const options = builtInTopics.filter((t) => Array.isArray(BANK[t]) && BANK[t].length > 0);
  if (!options.includes(practiceSelectedTopic) && options.length) {
    practiceSelectedTopic = options[0];
    practiceSelectedUnit = 'all';
  }
  const availableUnits = getTopicUnits(practiceSelectedTopic);
  if (practiceSelectedUnit !== 'all' && !availableUnits.some((u) => u.unit === practiceSelectedUnit)) {
    practiceSelectedUnit = 'all';
  }

  page.innerHTML = `
    <section class="card mb">
      <h2>Practice mode (unscored)</h2>
      <p class="muted">Drill any built-in or syllabus topic with instant feedback. Scores do not affect your daily quiz or leaderboard.</p>
      <label for="practice-topic-sel">Choose a topic</label>
      <select id="practice-topic-sel">
        ${renderTopicOptgroups({ selectedTopic: practiceSelectedTopic, includeCounts: true })}
      </select>
      <div id="practice-unit-wrap">${renderUnitFilterHtml(practiceSelectedTopic, practiceSelectedUnit)}</div>
      <button type="button" class="btn btn-primary mt" id="start-practice-btn">Start 5-question practice</button>
    </section>

    <section class="card">
      <h2>Personal Mistake Bank</h2>
      <p class="muted">Missed questions from both your Daily Quiz and Practice runs are saved locally in this browser. Answer one correctly here to clear it.</p>
      <div class="mistake-card mt">
        <div>
          <div class="mistake-count">${mistakes.length}</div>
          <div class="muted small-text">saved ${mistakes.length === 1 ? 'mistake' : 'mistakes'} to review</div>
        </div>
        <div class="row" style="gap:8px">
          <button type="button" class="btn btn-primary btn-small" id="practice-mistakes-btn" ${mistakes.length ? '' : 'disabled'}>Practice missed questions</button>
          <button type="button" class="btn btn-danger btn-small" id="clear-mistakes-btn" ${mistakes.length ? '' : 'disabled'}>Clear</button>
        </div>
      </div>
    </section>
  `;

  const bindUnitListener = () => {
    const unitSel = document.getElementById('practice-unit-sel');
    if (unitSel) {
      unitSel.addEventListener('change', (e) => {
        practiceSelectedUnit = e.target.value;
      });
    }
  };
  bindUnitListener();

  document.getElementById('practice-topic-sel').addEventListener('change', (e) => {
    practiceSelectedTopic = e.target.value;
    practiceSelectedUnit = 'all';
    const wrap = document.getElementById('practice-unit-wrap');
    if (wrap) {
      wrap.innerHTML = renderUnitFilterHtml(practiceSelectedTopic, 'all');
      bindUnitListener();
    }
  });
  document.getElementById('start-practice-btn').addEventListener('click', () => {
    startPracticeRun(practiceSelectedTopic, practiceSelectedUnit);
  });
  document.getElementById('practice-mistakes-btn').addEventListener('click', startMistakePractice);
  document.getElementById('clear-mistakes-btn').addEventListener('click', () => {
    if (!confirm('Clear all saved questions from your Mistake Bank?')) return;
    saveMistakes({});
    render(true);
    toast('Mistake Bank cleared');
  });
}

function renderPracticeQuestion(page) {
  const item = PR.qs[PR.i];
  const answered = PR.picked !== null;
  const isRight = answered && PR.picked === item.ans;

  page.innerHTML = `
    <section class="card">
      <div class="row-between">
        <div class="row" style="gap:8px">
          <span class="pill pill-accent">${esc(PR.label)}</span>
          ${item.unit ? `<span class="pill">${esc(item.unit)}</span>` : `<span class="pill">${esc(item.topic || 'Review')}</span>`}
        </div>
        <span class="pill tabular">Q ${PR.i + 1}/${PR.qs.length} · ${PR.correct} right</span>
      </div>
      <h2 class="quiz-question mt">${esc(item.q)}</h2>
      <div id="pr-opts">
        ${item.opts.map((opt, idx) => {
          let cls = '';
          if (answered) {
            if (idx === item.ans) cls = 'correct';
            else if (idx === PR.picked) cls = 'wrong';
          }
          return `
            <button type="button" class="opt ${cls}" data-pr-opt="${idx}" ${answered ? 'disabled' : ''}>
              <span class="opt-key" aria-hidden="true">${idx + 1}</span>
              <span>${esc(opt)}</span>
            </button>
          `;
        }).join('')}
      </div>
      ${answered ? `
        <div class="practice-feedback ${isRight ? 'is-ok' : 'is-bad'}" role="status">
          <div>${isRight
            ? (PR.removedFromBank ? 'Correct. Removed from your Mistake Bank.' : 'Correct.')
            : `Incorrect. Correct answer: ${OPTION_LETTERS[item.ans]}. ${esc(item.opts[item.ans])}`}</div>
          ${item.explanation ? `<p class="explanation-text">${esc(item.explanation)}</p>` : ''}
        </div>
        <div class="row mt">
          <button type="button" class="btn btn-primary" id="pr-next-btn">${PR.i + 1 >= PR.qs.length ? 'Finish practice' : 'Next question'}</button>
          <button type="button" class="btn btn-small" id="pr-exit-btn">Exit</button>
        </div>
      ` : `
        <div class="row-between mt">
          <p class="quiz-hint" style="margin:0">Unscored practice. Press keys 1 to 4 to answer.</p>
          <button type="button" class="btn btn-small" id="pr-exit-btn">Exit</button>
        </div>
      `}
    </section>
  `;

  page.querySelectorAll('[data-pr-opt]').forEach((btn) => {
    btn.addEventListener('click', () => answerPracticeQuestion(Number(btn.dataset.prOpt)));
  });
  const nextBtn = document.getElementById('pr-next-btn');
  if (nextBtn) nextBtn.addEventListener('click', advancePracticeQuestion);
  document.getElementById('pr-exit-btn').addEventListener('click', () => {
    PR = null;
    render(true);
  });
}

function answerPracticeQuestion(idx) {
  if (!PR || PR.picked !== null) return;
  const item = PR.qs[PR.i];
  PR.picked = idx;
  if (idx === item.ans) {
    PR.correct++;
    PR.removedFromBank = PR.mode === 'mistakes' ? removeMistakeByQuestion(item.q) : false;
  } else {
    PR.removedFromBank = false;
    recordMistake(item, item.topic || PR.label);
  }
  renderPracticeQuestion(document.getElementById('page'));
}

function advancePracticeQuestion() {
  if (!PR) return;
  PR.i++;
  PR.picked = null;
  PR.removedFromBank = false;
  render(true);
}

/* ================= VOTES ================= */

function renderVotes(page) {
  const c = S.community;
  const vk = todayKey();
  const recs = (c.topics || []).filter((t) => t.date === vk);
  const totalVotes = recs.reduce((acc, t) => acc + t.votes, 0);
  const { syllabus, general } = orderedTopicsSplit(builtInTopics);
  const orderedSuggestions = [...syllabus, ...general];

  page.innerHTML = `
    <section class="card mb">
      <h2>Recommend tomorrow's topic</h2>
      <p class="muted">Suggest a subject and vote on ideas. The host locks the final pick for tomorrow.</p>
      <form class="row mt" id="recommend-form">
        <input id="newtopic" type="text" list="topic-suggestions" maxlength="60" placeholder="Suggest a topic (e.g. Deep Learning)" style="flex:1;min-width:200px">
        <datalist id="topic-suggestions">
          ${orderedSuggestions.map((t) => `<option value="${esc(t)}"></option>`).join('')}
        </datalist>
        <button type="submit" class="btn btn-primary">Recommend</button>
      </form>
      <div class="quick-pick-row" role="group" aria-label="Syllabus quick picks">
        <span class="quick-pick-label">Quick pick:</span>
        ${SYLLABUS_TOPICS.map((t) => `<button type="button" class="btn btn-quiet btn-small" data-quick-topic="${esc(t)}">${esc(t)}</button>`).join('')}
      </div>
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
  page.querySelectorAll('[data-quick-topic]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = document.getElementById('newtopic');
      if (input) {
        input.value = btn.dataset.quickTopic;
        input.focus();
      }
    });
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

  if (isOnlineRoom()) {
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

  if (isOnlineRoom()) {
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
  if (isOnlineRoom()) {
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

/* ================= LEADERBOARD & SHAREABLE RESULT CARDS ================= */

function getSortedBoard() {
  return members()
    .map((m) => ({ m, pts: weeklyScore(m) }))
    .sort((a, b) => b.pts - a.pts || a.m.name.localeCompare(b.m.name));
}

function buildTextSummary(board) {
  const user = me();
  const wk = weekKey();
  const tz = roomTimezone();
  const rankIdx = board.findIndex((row) => row.m.id === S.userId);
  const myPts = rankIdx >= 0 ? board[rankIdx].pts : 0;
  const streak = calcStreak(user);
  const blocks = weekDates(tz).map((date) => (user && user.results && user.results[date] ? '🟩' : '⬜')).join('');
  const top3 = board.slice(0, 3).map((row, i) => `${i + 1}. ${row.m.name}: ${row.pts} pts`).join('\n');
  return [
    `QuizHive | ${S.community.name} (${wk})`,
    `Week: ${blocks}`,
    `My rank: #${rankIdx + 1} (${myPts} pts, ${streak}-day streak)`,
    '',
    'Top standings:',
    top3,
    sameOriginUrl ? `\nJoin code: ${S.community.code} (${sameOriginUrl}/?join=${S.community.code})` : `\nJoin code: ${S.community.code}`,
  ].join('\n');
}

function downloadPngCard(board) {
  const isDark = currentTheme() === 'dark';
  const palette = isDark
    ? {
        bg: '#0f1218',
        surface: '#171b24',
        subtle: '#1f2532',
        border: '#272e3d',
        text: '#eef1f6',
        muted: '#9aa4b5',
        accent: '#8294ff',
        accentSoft: '#1f2642',
        teal: '#45c4b8',
      }
    : {
        bg: '#f6f7f9',
        surface: '#ffffff',
        subtle: '#eef1f5',
        border: '#dde2ea',
        text: '#181c24',
        muted: '#525b6c',
        accent: '#3f4fd6',
        accentSoft: '#ebeefe',
        teal: '#0e746d',
      };

  const canvas = document.createElement('canvas');
  canvas.width = 1200;
  canvas.height = 630;
  const ctx = canvas.getContext('2d');
  if (!ctx) return toast('Canvas is unavailable in this browser');

  const roundRect = (x, y, w, h, r) => {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  };

  // Canvas background
  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, 1200, 630);

  // Outer card
  roundRect(48, 48, 1104, 534, 24);
  ctx.fillStyle = palette.surface;
  ctx.fill();
  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 2;
  ctx.stroke();

  // Brand badge
  roundRect(92, 92, 54, 54, 14);
  ctx.fillStyle = palette.accent;
  ctx.fill();
  ctx.fillStyle = isDark ? '#0f1218' : '#ffffff';
  ctx.font = '700 22px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('QH', 119, 120);

  // Title & subtitle
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = palette.text;
  ctx.font = '700 38px system-ui, -apple-system, sans-serif';
  ctx.fillText(S.community.name.slice(0, 34), 166, 122);
  ctx.fillStyle = palette.muted;
  ctx.font = '500 22px system-ui, -apple-system, sans-serif';
  ctx.fillText(`Weekly Standings · ${weekKey()} · ${roomTimezone()}`, 166, 152);

  // Player summary card (left)
  const user = me();
  const rankIdx = board.findIndex((row) => row.m.id === S.userId);
  const myPts = rankIdx >= 0 ? board[rankIdx].pts : 0;
  const streak = calcStreak(user);

  roundRect(92, 204, 380, 290, 18);
  ctx.fillStyle = palette.accentSoft;
  ctx.fill();
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = palette.accent;
  ctx.font = '700 18px system-ui, -apple-system, sans-serif';
  ctx.fillText('YOUR SUMMARY', 124, 248);

  ctx.fillStyle = palette.text;
  ctx.font = '700 68px system-ui, -apple-system, sans-serif';
  ctx.fillText(`#${rankIdx + 1}`, 124, 330);

  ctx.fillStyle = palette.muted;
  ctx.font = '600 22px system-ui, -apple-system, sans-serif';
  ctx.fillText(user ? user.name : 'Player', 124, 372);

  ctx.fillStyle = palette.text;
  ctx.font = '700 28px system-ui, -apple-system, sans-serif';
  ctx.fillText(`${myPts} pts`, 124, 424);

  ctx.fillStyle = palette.teal;
  ctx.font = '600 22px system-ui, -apple-system, sans-serif';
  ctx.fillText(`${streak}-day streak`, 124, 462);

  // Top 3 standings (right)
  ctx.fillStyle = palette.muted;
  ctx.font = '700 18px system-ui, -apple-system, sans-serif';
  ctx.fillText('TOP STANDINGS', 514, 232);

  const top3 = board.slice(0, 3);
  top3.forEach((row, idx) => {
    const y = 256 + idx * 82;
    roundRect(514, y, 594, 68, 14);
    ctx.fillStyle = row.m.id === S.userId ? palette.accentSoft : palette.subtle;
    ctx.fill();
    ctx.strokeStyle = row.m.id === S.userId ? palette.accent : palette.border;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = palette.muted;
    ctx.font = '700 24px monospace';
    ctx.fillText(`#${idx + 1}`, 540, y + 42);

    ctx.fillStyle = palette.text;
    ctx.font = '600 24px system-ui, -apple-system, sans-serif';
    ctx.fillText(row.m.name.slice(0, 22), 596, y + 42);

    ctx.textAlign = 'right';
    ctx.fillStyle = palette.text;
    ctx.font = '700 24px monospace';
    ctx.fillText(`${row.pts} pts`, 1082, y + 42);
    ctx.textAlign = 'left';
  });

  // Footer
  ctx.fillStyle = palette.muted;
  ctx.font = '500 18px monospace';
  const footerHost = sameOriginUrl ? sameOriginUrl.replace(/^https?:\/\//, '') : 'QuizHive';
  ctx.fillText(`Room code: ${S.community.code}`, 92, 544);
  ctx.textAlign = 'right';
  ctx.fillText(footerHost, 1108, 544);

  const filename = `quizhive-${S.community.code.toLowerCase()}-${weekKey()}.png`;
  const triggerDownload = (blob) => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.download = filename;
    link.href = url;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('Result card downloaded');
  };

  if (!canvas.toBlob) {
    const link = document.createElement('a');
    link.download = filename;
    link.href = canvas.toDataURL('image/png');
    link.click();
    toast('Result card downloaded');
    return;
  }

  canvas.toBlob(async (blob) => {
    if (!blob) return toast('Could not generate result card image');
    if (navigator.share && typeof File === 'function') {
      try {
        const file = new File([blob], filename, { type: 'image/png' });
        if (!navigator.canShare || navigator.canShare({ files: [file] })) {
          await navigator.share({
            files: [file],
            title: `QuizHive | ${S.community.name} (${weekKey()})`,
            text: buildTextSummary(board),
          });
          return;
        }
      } catch (error) {
        if (error && error.name === 'AbortError') return;
      }
    }
    triggerDownload(blob);
  }, 'image/png');
}

function renderBoard(page) {
  const board = getSortedBoard();
  const user = me();
  const tz = roomTimezone();
  const today = todayKey(tz);

  page.innerHTML = `
    ${isSaturday(tz) ? `
      <section class="card report-banner mb">
        <h2>Saturday weekly report</h2>
        <p class="muted">Final standings for ${esc(weekKey())} (${esc(tz)}) are ready below.</p>
      </section>
    ` : ''}

    <section class="card">
      <div class="row-between mb">
        <div>
          <h2 style="margin-bottom:2px">Weekly leaderboard (${esc(weekKey())})</h2>
          <p class="muted small-text">Room timezone: ${esc(tz)}</p>
        </div>
        <div class="share-actions">
          <button type="button" class="btn btn-quiet btn-small" id="copy-summary-btn">Copy text summary</button>
          <button type="button" class="btn btn-primary btn-small" id="download-card-btn">${navigator.share ? 'Share / Download PNG' : 'Download PNG card'}</button>
        </div>
      </div>
      ${board.map((row, idx) => {
        const playedToday = !!(row.m.results && row.m.results[today]);
        const streak = calcStreak(row.m);
        return `
        <div class="lb-row ${row.m.id === S.userId ? 'me' : ''}">
          <span class="rank">${idx + 1}</span>
          <span class="avatar ${avatarClass(idx)}" aria-hidden="true">${esc(row.m.name[0].toUpperCase())}</span>
          <span class="member-meta">
            <span>${esc(row.m.name)}</span>
            ${row.m.role === 'host' ? '<span class="pill pill-warn">Host</span>' : ''}
            ${row.m.id === S.userId ? '<span class="pill pill-accent">You</span>' : ''}
            ${playedToday ? '<span class="pill pill-ok">Played today</span>' : ''}
            ${streak >= 1 ? `<span class="pill">${streak}d streak</span>` : ''}
          </span>
          <span class="pts">${row.pts} pts</span>
        </div>`;
      }).join('')}
    </section>

    <section class="card mt">
      <h2>Your week at a glance</h2>
      <div class="week-grid mt-sm">
        ${weekDates(tz).map((date) => {
          const r = user && user.results ? user.results[date] : null;
          const [y, m, d] = date.split('-').map(Number);
          const dayName = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(undefined, { weekday: 'short', timeZone: 'UTC' });
          return `
            <div class="day-cell ${r ? 'played' : ''}">
              <div class="day-label">${esc(dayName)}</div>
              <div class="day-score">${r ? r.score : '-'}</div>
            </div>
          `;
        }).join('')}
      </div>
    </section>

    ${isOnlineRoom() && S.report && Array.isArray(S.report.history) && S.report.history.length ? `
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

  document.getElementById('copy-summary-btn').addEventListener('click', () => copyText(buildTextSummary(board), 'Summary'));
  document.getElementById('download-card-btn').addEventListener('click', () => downloadPngCard(board));
}

/* ================= NOTES ================= */

function canDraftQuizFromNote(note) {
  if (!isHost() || !isOnlineRoom()) return false;
  if (note.body && note.body.trim()) return true;
  if (note.hasFile && note.fileName) {
    return /\.(txt|md)$/i.test(note.fileName);
  }
  return false;
}

function canPreviewAttachment(fileName) {
  return /\.(png|jpe?g|txt|md)$/i.test(String(fileName || ''));
}

function filterNotes(allNotes, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return allNotes;
  return allNotes.filter((n) => [n.title, n.body, n.author, n.fileName || n.file].some(
    (field) => String(field || '').toLowerCase().includes(q)
  ));
}

function renderNotesCardsHtml(notes) {
  if (notes.length === 0) {
    return `<p class="muted">${notesQuery.trim() ? 'No notes match your search.' : 'No notes shared yet.'}</p>`;
  }
  return notes.map((n) => {
    const name = n.fileName || n.file || '';
    const hasOnlineFile = isOnlineRoom() && n.id && n.hasFile;
    const canDelete = n.authorId === S.userId || isHost();
    const canDraft = canDraftQuizFromNote(n);
    const canPreview = hasOnlineFile && canPreviewAttachment(name);
    return `
      <article class="note">
        <div class="row-between">
          <span class="note-title">${esc(n.title)}</span>
          <span class="muted small-text">${esc(n.author)} · ${new Date(n.ts).toLocaleDateString()}</span>
        </div>
        <p class="note-body">${esc(n.body) || '(attachment only)'}</p>
        ${(name || canDelete || canDraft) ? `
          <div class="note-actions">
            ${canPreview ? `<button type="button" class="btn btn-quiet btn-small" data-preview-note="${esc(n.id)}" data-file-name="${esc(name)}">Preview ${esc(name)}</button>` : ''}
            ${hasOnlineFile
              ? `<button type="button" class="file-link" data-download-note="${esc(n.id)}" data-file-name="${esc(name)}">Download ${esc(name)}</button>`
              : (name ? `<span class="pill">${esc(name)}</span>` : '')}
            ${canDraft ? `<button type="button" class="btn btn-quiet btn-small" data-draft-note="${esc(n.id)}">Draft quiz from note</button>` : ''}
            ${canDelete ? `<button type="button" class="btn btn-danger btn-small" data-del-note="${esc(n.id)}">Delete</button>` : ''}
          </div>
        ` : ''}
      </article>
    `;
  }).join('');
}

function bindNoteCardHandlers(container) {
  container.querySelectorAll('[data-preview-note]').forEach((btn) => {
    btn.addEventListener('click', () => openNotePreview(btn.dataset.previewNote, btn.dataset.fileName, btn));
  });
  container.querySelectorAll('[data-download-note]').forEach((btn) => {
    btn.addEventListener('click', () => downloadNoteAttachment(btn.dataset.downloadNote, btn.dataset.fileName, btn));
  });
  container.querySelectorAll('[data-draft-note]').forEach((btn) => {
    btn.addEventListener('click', () => draftQuizFromNote(btn.dataset.draftNote, btn));
  });
  container.querySelectorAll('[data-del-note]').forEach((btn) => {
    btn.addEventListener('click', () => deleteNote(btn.dataset.delNote));
  });
}

async function fetchNoteBlob(noteId) {
  const response = await fetchWithWake(
    `${S.serverUrl}/api/communities/${encodeURIComponent(S.community.code)}/notes/${encodeURIComponent(noteId)}/file`,
    { headers: authHeaders() }
  );
  if (response.status === 401) {
    handleSessionExpired();
    throw new Error('Session expired');
  }
  if (!response.ok) {
    let msg = 'Could not load attachment';
    try {
      const err = await response.json();
      if (err && err.error) msg = err.error;
    } catch {}
    throw new Error(msg);
  }
  return response.blob();
}

async function downloadNoteAttachment(noteId, fileName, btn) {
  const original = btn ? btn.textContent : '';
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Downloading...';
  }
  try {
    const blob = await fetchNoteBlob(noteId);
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName || 'attachment';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    toast(error.message);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = original;
    }
  }
}

function closePreviewDialog(dialog, returnFocusEl) {
  if (activePreviewBlobUrl) {
    URL.revokeObjectURL(activePreviewBlobUrl);
    activePreviewBlobUrl = null;
  }
  if (dialog && dialog.open) dialog.close();
  if (dialog && dialog.parentNode) dialog.parentNode.removeChild(dialog);
  if (returnFocusEl && typeof returnFocusEl.focus === 'function') returnFocusEl.focus();
}

async function openNotePreview(noteId, fileName, triggerBtn) {
  const original = triggerBtn ? triggerBtn.textContent : '';
  if (triggerBtn) {
    triggerBtn.disabled = true;
    triggerBtn.textContent = 'Loading preview...';
  }
  try {
    const blob = await fetchNoteBlob(noteId);
    const existing = document.getElementById('note-preview-dialog');
    if (existing) closePreviewDialog(existing, null);

    const dialog = document.createElement('dialog');
    dialog.id = 'note-preview-dialog';
    dialog.className = 'preview-dialog';
    dialog.setAttribute('aria-labelledby', 'preview-dialog-title');

    const isImage = /\.(png|jpe?g)$/i.test(fileName);
    let bodyHtml = '';
    if (isImage) {
      activePreviewBlobUrl = URL.createObjectURL(blob);
      bodyHtml = `<img src="${esc(activePreviewBlobUrl)}" alt="${esc(fileName)}">`;
    } else {
      const text = await blob.text();
      bodyHtml = `<pre class="preview-text">${esc(text)}</pre>`;
    }

    dialog.innerHTML = `
      <div class="preview-dialog-header">
        <span class="preview-dialog-title" id="preview-dialog-title">${esc(fileName)}</span>
        <button type="button" class="btn btn-quiet btn-small" id="preview-close-btn">Close</button>
      </div>
      <div class="preview-dialog-body">${bodyHtml}</div>
      <div class="preview-dialog-footer">
        <button type="button" class="btn btn-primary btn-small" id="preview-download-btn">Download ${esc(fileName)}</button>
      </div>
    `;
    document.body.appendChild(dialog);

    const onClose = () => closePreviewDialog(dialog, triggerBtn);
    dialog.querySelector('#preview-close-btn').addEventListener('click', onClose);
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      onClose();
    });
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) onClose();
    });
    dialog.querySelector('#preview-download-btn').addEventListener('click', () => {
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName || 'attachment';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    dialog.querySelector('#preview-close-btn').focus();
  } catch (error) {
    toast(error.message);
  } finally {
    if (triggerBtn) {
      triggerBtn.disabled = false;
      triggerBtn.textContent = original;
    }
  }
}

function renderNotes(page) {
  const allNotes = [...(S.community.notes || [])].reverse();
  const filtered = filterNotes(allNotes, notesQuery);

  page.innerHTML = `
    <section class="card mb">
      <h2>Share notes</h2>
      <p class="muted">Upload study notes or reference files (PDF, PNG, JPG, TXT, MD up to 2 MB; max 30 notes and 20 MB per room).</p>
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
      <div class="row-between mb">
        <h2 style="margin-bottom:0" id="notes-count-heading">Community notes (${filtered.length}${notesQuery.trim() ? ` of ${allNotes.length}` : ''})</h2>
      </div>
      <div class="notes-search-bar">
        <label for="notes-search" class="hidden">Search notes</label>
        <input id="notes-search" type="search" value="${esc(notesQuery)}" placeholder="Search by title, body, author, or file name...">
      </div>
      <div id="notes-list">${renderNotesCardsHtml(filtered)}</div>
    </section>
  `;

  document.getElementById('note-form').addEventListener('submit', (event) => {
    event.preventDefault();
    addNote();
  });

  const searchInput = document.getElementById('notes-search');
  const listEl = document.getElementById('notes-list');
  const countHeading = document.getElementById('notes-count-heading');
  searchInput.addEventListener('input', () => {
    notesQuery = searchInput.value;
    const matches = filterNotes([...(S.community.notes || [])].reverse(), notesQuery);
    countHeading.textContent = `Community notes (${matches.length}${notesQuery.trim() ? ` of ${allNotes.length}` : ''})`;
    listEl.innerHTML = renderNotesCardsHtml(matches);
    bindNoteCardHandlers(listEl);
  });

  bindNoteCardHandlers(listEl);
}

async function draftQuizFromNote(noteId, btn) {
  if (!isOnlineRoom()) return;
  const original = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Drafting...';
  try {
    const data = await apiPost('/api/note/generate-quiz', { noteId });
    customDraft = {
      topic: data.topic || '',
      questions: data.questions.map((q) => ({
        q: q.q,
        opts: [...q.opts],
        ans: Number(q.ans),
      })),
    };
    builderError = '';
    builderDirty = true;
    nav('admin');
    toast('Quiz draft loaded into the builder. Review and save.');
    const form = document.getElementById('custom-quiz-form');
    if (form) form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (error) {
    toast(error.message, 4500);
    btn.disabled = false;
    btn.textContent = original;
  }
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

  if (isOnlineRoom()) {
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
  toast(isDemoMode ? 'Note added to demo session' : 'Note shared locally');
}

async function deleteNote(noteId) {
  if (!confirm('Delete this note?')) return;
  if (isOnlineRoom()) {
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
  const customTopics = [...new Set([
    ...(S.community.customTopics || []),
    ...(S.community.customQuizzes || []).map((q) => q.topic),
  ])];
  const currentTz = roomTimezone();
  const tzOptions = [...new Set([currentTz, ...COMMON_TIMEZONES])];

  page.innerHTML = `
    <section class="card mb">
      <h2>Today's topic</h2>
      <p class="muted">Select a built-in syllabus topic or a custom quiz topic you created.</p>
      <label for="topicSel">Active topic</label>
      <select id="topicSel">
        ${renderTopicOptgroups({ selectedTopic: S.community.todayTopic || '', customTopics })}
      </select>
      <button type="button" class="btn btn-primary mt" id="set-topic-btn">Set as today's topic</button>
    </section>

    <section class="card mb">
      <h2>Room timezone</h2>
      <p class="muted">Controls daily topic rollover, streaks, and Saturday reports for everyone in this room.</p>
      <div class="tz-row mt-sm">
        <div>
          <label for="tzSel">IANA timezone</label>
          <select id="tzSel">
            ${tzOptions.map((tz) => `<option value="${esc(tz)}" ${tz === currentTz ? 'selected' : ''}>${esc(tz)}</option>`).join('')}
          </select>
        </div>
        <button type="button" class="btn btn-quiet" id="save-tz-btn">Save timezone</button>
      </div>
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
          ${isOnlineRoom() && m.id !== S.userId ? `
            <button type="button" class="btn btn-small" data-host="${esc(m.id)}">Make host</button>
            <button type="button" class="btn btn-danger btn-small" data-kick="${esc(m.id)}">Kick</button>
          ` : ''}
        </div>
      `).join('')}
    </section>

    ${isOnlineRoom() ? `
      <section class="card">
        <h2>Danger zone</h2>
        <p class="muted">Deleting the community permanently removes its members, scores, and notes.</p>
        <button type="button" class="btn btn-danger-solid mt" id="delete-community-btn">Delete community</button>
      </section>
    ` : ''}
  `;

  document.getElementById('set-topic-btn').addEventListener('click', setTodayTopic);
  document.getElementById('save-tz-btn').addEventListener('click', saveTimezone);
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

async function saveTimezone() {
  const timezone = document.getElementById('tzSel').value;
  if (!timezone) return;

  if (isOnlineRoom()) {
    try {
      const data = await apiPost('/api/timezone', { timezone });
      S.community = data.community;
      saveState();
      render(true);
      toast(`Timezone updated to ${data.timezone}`);
    } catch (error) {
      toast(error.message);
    }
    return;
  }

  S.community.timezone = timezone;
  S.community.updatedAt = Date.now();
  saveState();
  persistOfflineRegistry();
  render(true);
  toast(`Timezone updated to ${timezone}`);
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

  if (isOnlineRoom()) {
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
  if (!isOnlineRoom()) {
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
    clearCurrentSession();
    view = 'home';
    render();
    toast('Community deleted');
  } catch (error) {
    toast(error.message);
  }
}

async function leaveCommunity() {
  if (isOnlineRoom()) {
    if (isHost()) return toast('Transfer host or delete the community before leaving.');
    try {
      await apiPost('/api/leave', {});
      clearCurrentSession();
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
  clearCurrentSession();
  view = 'home';
  render();
  toast('You left the community');
}

/* ================= KEYBOARD & SMART POLLING ================= */

document.addEventListener('keydown', (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const tag = event.target && event.target.tagName;
  if (tag && /^(INPUT|TEXTAREA|SELECT)$/.test(tag)) return;

  if (view === 'quiz' && QZ && !QZ.loading && !QZ.locked) {
    if (event.key >= '1' && event.key <= '4') {
      event.preventDefault();
      submitAnswer(Number(event.key) - 1);
    }
    return;
  }

  if (view === 'practice' && PR && PR.i < PR.qs.length) {
    if (PR.picked === null && event.key >= '1' && event.key <= '4') {
      event.preventDefault();
      answerPracticeQuestion(Number(event.key) - 1);
    } else if (PR.picked !== null && event.key === 'Enter') {
      event.preventDefault();
      advancePracticeQuestion();
    }
  }
});

const POLL_INTERVAL_MS = 15_000;
const IDLE_PAUSE_MS = 5 * 60_000;

function markUserActive() {
  lastActivityAt = Date.now();
}

['pointerdown', 'keydown', 'scroll', 'touchstart'].forEach((evt) => {
  document.addEventListener(evt, markUserActive, { passive: true });
});

async function runPollCycle() {
  if (document.hidden || !S || !S.community) return;
  if (!isOnlineRoom()) {
    persistOfflineRegistry();
    return;
  }
  if (Date.now() - lastActivityAt > IDLE_PAUSE_MS) return;
  if (pollInFlight || view === 'quiz' || view === 'practice') return;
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
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    markUserActive();
    runPollCycle();
  }
});

setInterval(runPollCycle, POLL_INTERVAL_MS);

/* ================= BOOT ================= */

initTheme();
registerServiceWorker();
if (!applyPracticeUrlParam()) {
  render();
}
checkHashRestore();
window.addEventListener('hashchange', () => {
  checkHashRestore();
});
if (sameOriginUrl) {
  syncTopicsFromServer(sameOriginUrl);
}
