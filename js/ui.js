'use strict';
/* ═══════════════════════════════════════════
   UI — helpers, screens, lock, home, settings
═══════════════════════════════════════════ */
const $ = id => document.getElementById(id);

/* ── helpers ── */
function fmtT(s) {
  s = Math.max(0, Math.round(s || 0));
  return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
}
function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function fmtDay(key) {
  if (key === DB.dayKey()) return 'Today';
  if (key === DB.dayKey(Date.now() - 864e5)) return 'Yesterday';
  return new Date(key + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'long' });
}
let _toastTimer;
function toast(msg) {
  let t = document.querySelector('.toast');
  if (!t) { t = document.createElement('div'); t.className = 'toast'; document.body.appendChild(t); }
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}
function setMsg(el, text, isErr) {
  el.textContent = text;
  el.classList.toggle('err', !!isErr);
}

/* ── screens ── */
function showScreen(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  $(id).classList.add('active');
  const name = id.replace('Screen', '');
  document.body.dataset.screen = name;
  document.querySelectorAll('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.go === name));
  window.scrollTo(0, 0);
  // leaving the session screen: make sure the mic is released
  if (id !== 'sessionScreen' && typeof Session !== 'undefined') Session.release();
}

function stopAudio() {
  const a = $('audioPlayer');
  if (a) { a.pause(); a.removeAttribute('src'); a.load(); }
  if (typeof Results !== 'undefined' && Results.stopTTS) Results.stopTTS();
}
function goHome() { showScreen('homeScreen'); loadHome(); }

/* ═════════ PIN LOCK ═════════ */
const Lock = { buf: '', setup: false };

function initLock() {
  Lock.setup = !Settings.pin;
  Lock.buf = '';
  $('pinLabel').textContent = Lock.setup ? 'Create a 4-digit PIN' : 'Enter your PIN';
  $('pinHint').textContent = '';
  renderDots();
}
function renderDots() {
  document.querySelectorAll('.pin-dot').forEach((d, i) => {
    d.classList.remove('error');
    d.classList.toggle('filled', i < Lock.buf.length);
  });
}
function pinInput(val) {
  if (val === 'del') { Lock.buf = Lock.buf.slice(0, -1); renderDots(); return; }
  if (val === 'ok')  { if (Lock.buf.length === 4) submitPin(); return; }
  if (Lock.buf.length >= 4) return;
  Lock.buf += val;
  renderDots();
  if (Lock.buf.length === 4) submitPin();
}
function submitPin() {
  if (Lock.setup) {
    Settings.pin = Lock.buf;
    toast('PIN created');
    goHome();
  } else if (Lock.buf === Settings.pin) {
    goHome();
  } else {
    document.querySelectorAll('.pin-dot').forEach(d => d.classList.add('error'));
    $('pinHint').textContent = 'Incorrect PIN. Try again.';
    setTimeout(() => { Lock.buf = ''; renderDots(); }, 650);
  }
}
document.querySelectorAll('.num-btn').forEach(b =>
  b.addEventListener('click', () => pinInput(b.dataset.num)));

$('homeLockBtn').addEventListener('click', () => {
  stopAudio();
  initLock();
  showScreen('lockScreen');
});

/* ═════════ HOME ═════════ */
function calcLongestDaily(days) {
  const sorted = [...new Set(days)].sort();
  if (!sorted.length) return 0;
  let best = 1, cur = 1;
  for (let i = 1; i < sorted.length; i++) {
    const prev = new Date(sorted[i - 1] + 'T00:00:00').getTime();
    const next = new Date(sorted[i] + 'T00:00:00').getTime();
    if (Math.round((next - prev) / 864e5) === 1) {
      cur++;
      if (cur > best) best = cur;
    } else cur = 1;
  }
  return best;
}

function weekStartKey(dayStr) {
  const d = new Date(dayStr + 'T00:00:00');
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return DB.dayKey(d.getTime());
}

function calcWeeklyStreaks(days) {
  const weeks = [...new Set(days.map(weekStartKey))].sort();
  if (!weeks.length) return { current: 0, longest: 0 };

  let longest = 1, cur = 1;
  for (let i = 1; i < weeks.length; i++) {
    const prev = new Date(weeks[i - 1] + 'T00:00:00').getTime();
    const next = new Date(weeks[i] + 'T00:00:00').getTime();
    if (Math.round((next - prev) / (7 * 864e5)) === 1) {
      cur++;
      if (cur > longest) longest = cur;
    } else cur = 1;
  }

  const set = new Set(weeks);
  let t = new Date(weekStartKey(DB.dayKey()) + 'T00:00:00').getTime();
  if (!set.has(DB.dayKey(t))) t -= 7 * 864e5;
  let current = 0;
  while (set.has(DB.dayKey(t))) {
    current++;
    t -= 7 * 864e5;
  }
  return { current, longest };
}

function calcStreak(days) {
  const set = new Set(days);
  let t = Date.now();
  if (!set.has(DB.dayKey(t))) t -= 864e5;
  let n = 0;
  while (set.has(DB.dayKey(t))) { n++; t -= 864e5; }
  return n;
}

async function loadHome() {
  $('homeDate').textContent = Settings.lbName ? `Hi ${Settings.lbName}` : 'Welcome';
  const av = $('navProfileImg');
  if (av) av.src = Settings.lbAvatar || 'avatars/avatar_01.png';

  const topics = (await DB.allTopics()).filter(t => !t.skipped && (t.duration > 0 || t.transcript));
  const byDay = {};
  topics.forEach(t => (byDay[t.day] = byDay[t.day] || []).push(t));
  const days = Object.keys(byDay).sort().reverse();

  const currentDays = calcStreak(days);
  const longestDaily = calcLongestDaily(days);
  const totalMins = Math.round(topics.reduce((a, t) => a + (t.duration || 0), 0) / 60);

  if (currentDays >= 7) {
    const w = Math.floor(currentDays / 7);
    $('statWeekStreak').textContent = w;
    $('statWeekUnit').textContent = w === 1 ? 'Week' : 'Weeks';
  } else {
    $('statWeekStreak').textContent = currentDays;
    $('statWeekUnit').textContent = currentDays === 1 ? 'Day' : 'Days';
  }
  $('statLongestDaily').textContent = longestDaily;
  $('statLongestDailyUnit').textContent = longestDaily === 1 ? 'Day' : 'Days';
  $('statTotalMins').textContent = totalMins;
  $('statTotalMinsUnit').textContent = totalMins === 1 ? 'Min' : 'Mins';

  const list = $('daysList');
  list.innerHTML = '';
  if (!days.length) {
    list.innerHTML = '<div class="empty">Nothing here yet.<br>Tap the mic to start your first topic.</div>';
    return;
  }
  days.forEach((day, i) => {
    const ts = byDay[day];
    const mins = Math.max(1, Math.round(ts.reduce((a, t) => a + (t.duration || 0), 0) / 60));
    const info = (typeof Results !== 'undefined' && Results.calcDayScore) ? Results.calcDayScore(ts) : null;
    const score = info ? info.score : null;
    const deg = score !== null ? Math.round((score / 100) * 360) : 0;
    const card = document.createElement('div');
    card.className = 'day-card';
    card.style.animationDelay = (i * 40) + 'ms';
    card.innerHTML = `
      <div>
        <div class="day-title">${esc(fmtDay(day))}</div>
        <div class="muted">${ts.length} topic${ts.length > 1 ? 's' : ''} · ${mins} min</div>
      </div>
      <div class="day-ring" style="--deg:${deg}deg">
        <div class="day-ring-in">${score !== null ? score : '--'}</div>
      </div>`;
    card.addEventListener('click', () => {
      if (typeof Results !== 'undefined') Results.openDay(day);
      else toast('Results screen comes in chunk 6');
    });
    list.appendChild(card);
  });
}

/* ── mic button + bottom nav ── */
$('newSessionBtn').addEventListener('click', () => {
  if (typeof Session !== 'undefined') Session.open();
  else toast('Session screen comes in chunk 5');
});
document.querySelectorAll('.nav-item').forEach(b =>
  b.addEventListener('click', () => {
    const go = b.dataset.go;
    if (go === 'home') goHome();
    else if (go === 'leaderboard') {
      if (typeof Leaderboard !== 'undefined') Leaderboard.open();
    } else if (go === 'progress') {
      showScreen('progressScreen');
      if (typeof Progress !== 'undefined') Progress.load();
    } else if (go === 'profile') {
      openProfile();
    }
  }));

/* ═════════ THEME & PROFILE ═════════ */
function applyTheme(t) {
  const light = t === 'light';
  document.documentElement.dataset.theme = light ? 'light' : 'dark';
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = light ? '#FAF7F5' : '#131020';
  document.querySelectorAll('#profileThemeToggle .mode-btn').forEach(b =>
    b.classList.toggle('active', b.dataset.theme === (light ? 'light' : 'dark')));
  const desc = $('profileThemeDesc');
  if (desc) desc.textContent = light ? 'Light mode' : 'Dark mode';
}
applyTheme(Settings.theme);

let profileAvatar = Settings.lbAvatar;
function openProfile() {
  profileAvatar = Settings.lbAvatar;
  $('profileNameInput').value = Settings.lbName || '';
  setMsg($('profileSaveMsg'), '');
  const count = Settings.topicPrefs.length;
  $('profileTopicsDesc').textContent = `${count} active topic${count === 1 ? '' : 's'}`;
  if (typeof Leaderboard !== 'undefined' && Leaderboard.renderAvatarGrid) {
    Leaderboard.renderAvatarGrid($('profileAvatarGrid'), profileAvatar, av => { profileAvatar = av; });
  }
  applyTheme(Settings.theme);
  showScreen('profileScreen');
}

let topicsReturnTo = 'profile';
$('profileTopicsBtn').addEventListener('click', () => openTopics('profile'));
$('profileThemeToggle').addEventListener('click', e => {
  const b = e.target.closest('.mode-btn');
  if (!b) return;
  Settings.theme = b.dataset.theme;
  applyTheme(b.dataset.theme);
});

async function saveProfile() {
  const btn = $('profileSaveBtn');
  const m = $('profileSaveMsg');
  btn.disabled = true;
  setMsg(m, 'Saving profile…');
  try {
    await Leaderboard.claimName($('profileNameInput').value, profileAvatar);
    const av = $('navProfileImg');
    if (av) av.src = Settings.lbAvatar;
    setMsg(m, 'Profile updated');
    toast('Profile saved');
  } catch (err) {
    setMsg(m, err.message, true);
  } finally {
    btn.disabled = false;
  }
}
$('profileSaveBtn').addEventListener('click', saveProfile);
$('profileNameInput').addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); saveProfile(); }
});

/* ═════════ WORDS & TOPIC PREFERENCES ═════════ */
$('homeWordsBtn').addEventListener('click', () => {
  showScreen('wordsScreen');
  if (typeof Words !== 'undefined') Words.load();
});
$('wordsBack').addEventListener('click', goHome);
$('topicsBack').addEventListener('click', () => {
  if (topicsReturnTo === 'session') {
    const count = Settings.topicPrefs.length;
    if ($('sessionTopicsDesc')) $('sessionTopicsDesc').textContent = `${count} active topic${count === 1 ? '' : 's'}`;
    showScreen('sessionScreen');
  } else {
    openProfile();
  }
});

function renderTopicPrefs() {
  const selected = new Set(Settings.topicPrefs);
  const custom = Settings.customTopics;
  const presets = Settings.defaultTopics;
  const all = [...presets, ...custom.filter(c => !presets.includes(c))];
  const customSet = new Set(custom);

  $('topicPrefCount').textContent = `${selected.size} selected`;
  const box = $('topicPrefChips');
  box.innerHTML = all.map(t => {
    const on = selected.has(t);
    const isCustom = customSet.has(t);
    return `<span class="pref-chip${on ? ' active' : ''}" data-topic="${esc(t)}">
      <span>${esc(t)}</span>
      ${isCustom ? `<span class="pref-chip-del" data-del="${esc(t)}" title="Remove">✕</span>` : ''}
    </span>`;
  }).join('');
}

function openTopics(from = 'profile') {
  topicsReturnTo = from;
  $('customTopicInput').value = '';
  setMsg($('topicPrefMsg'), '');
  renderTopicPrefs();
  showScreen('topicsScreen');
}

function addCustomTopic() {
  const inp = $('customTopicInput');
  const val = inp.value.trim().replace(/\s+/g, ' ');
  const m = $('topicPrefMsg');
  if (!val) return setMsg(m, 'Type a topic or keyword first', true);

  const low = val.toLowerCase();
  const presets = Settings.defaultTopics;
  const custom = Settings.customTopics;
  const existing = [...presets, ...custom].find(x => x.toLowerCase() === low);
  const target = existing || val;

  if (!existing) Settings.customTopics = [...custom, val];
  const prefs = Settings.topicPrefs;
  if (!prefs.includes(target)) Settings.topicPrefs = [...prefs, target];

  inp.value = '';
  setMsg(m, `Added "${target}"`);
  renderTopicPrefs();
}

$('addTopicPrefBtn').addEventListener('click', addCustomTopic);
$('customTopicInput').addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); addCustomTopic(); }
});

$('topicPrefChips').addEventListener('click', e => {
  const del = e.target.closest('[data-del]');
  if (del) {
    const t = del.dataset.del;
    Settings.customTopics = Settings.customTopics.filter(x => x !== t);
    Settings.topicPrefs = Settings.topicPrefs.filter(x => x !== t);
    setMsg($('topicPrefMsg'), `Removed "${t}"`);
    renderTopicPrefs();
    return;
  }
  const chip = e.target.closest('.pref-chip');
  if (!chip) return;
  const t = chip.dataset.topic;
  const prefs = Settings.topicPrefs;
  if (prefs.includes(t)) {
    if (prefs.length <= 1) return setMsg($('topicPrefMsg'), 'Keep at least 1 topic selected', true);
    Settings.topicPrefs = prefs.filter(x => x !== t);
  } else {
    Settings.topicPrefs = [...prefs, t];
  }
  setMsg($('topicPrefMsg'), '');
  renderTopicPrefs();
});

/* ═════════ SETTINGS ═════════ */
$('homeSettingsBtn').addEventListener('click', openSettings);
$('settingsBack').addEventListener('click', goHome);

function openSettings() {
  $('groqKeyInput').value = Settings.groqKey ? '••••••••' : '';
  setMsg($('groqSaveMsg'), '');
  setMsg($('pinSaveMsg'), '');
  $('currentPinInput').value = '';
  $('newPinInput').value = '';
  showScreen('settingsScreen');
}

$('saveGroqBtn').addEventListener('click', () => {
  const v = $('groqKeyInput').value.trim();
  const m = $('groqSaveMsg');
  if (!v || v === '••••••••') return setMsg(m, 'Enter a valid key', true);
  if (!v.startsWith('gsk_'))  return setMsg(m, 'Key should start with gsk_', true);
  Settings.groqKey = v;
  $('groqKeyInput').value = '••••••••';
  setMsg(m, 'Key saved');
});

$('savePinBtn').addEventListener('click', () => {
  const cur = $('currentPinInput').value.trim();
  const nw  = $('newPinInput').value.trim();
  const m   = $('pinSaveMsg');
  if (Settings.pin && cur !== Settings.pin) {
    $('currentPinInput').value = '';
    return setMsg(m, 'Current PIN is incorrect', true);
  }
  if (!/^\d{4}$/.test(nw)) return setMsg(m, 'New PIN must be exactly 4 digits', true);
  Settings.pin = nw;
  $('currentPinInput').value = '';
  $('newPinInput').value = '';
  setMsg(m, 'PIN updated');
});

function openDeleteModal() {
  $('deletePinInput').value = '';
  setMsg($('deleteModalMsg'), '');
  $('deleteModal').classList.remove('hidden');
  setTimeout(() => $('deletePinInput').focus(), 50);
}
function closeDeleteModal() { $('deleteModal').classList.add('hidden'); }

async function confirmDeleteAll() {
  const pin = $('deletePinInput').value.trim();
  const m = $('deleteModalMsg');
  if (Settings.pin && pin !== Settings.pin) {
    $('deletePinInput').value = '';
    $('deletePinInput').focus();
    return setMsg(m, 'Incorrect PIN. Try again.', true);
  }
  await DB.clearAll();
  closeDeleteModal();
  toast('Everything deleted');
  goHome();
}

$('deleteAllBtn').addEventListener('click', openDeleteModal);
$('deleteModalClose').addEventListener('click', closeDeleteModal);
$('deleteModalCancel').addEventListener('click', closeDeleteModal);
$('deleteModal').addEventListener('click', e => {
  if (e.target === $('deleteModal')) closeDeleteModal();
});
$('deleteConfirmBtn').addEventListener('click', confirmDeleteAll);
$('deletePinInput').addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); confirmDeleteAll(); }
});

/* ═════════ GROQ KEY MODAL ═════════ */
function openKeyModal(desc) {
  $('keyModalInput').value = '';
  setMsg($('keyModalMsg'), '');
  if (desc) $('keyModalDesc').textContent = desc;
  else $('keyModalDesc').textContent = `You've used your ${Settings.trialLimit} free trial topics. Add your own free Groq API key (at console.groq.com) to unlock unlimited topics, day feedback, AI polish, and TTS.`;
  $('keyModal').classList.remove('hidden');
  setTimeout(() => $('keyModalInput').focus(), 50);
}
function closeKeyModal() { $('keyModal').classList.add('hidden'); }
function saveKeyModal() {
  const v = $('keyModalInput').value.trim();
  const m = $('keyModalMsg');
  if (!v) return setMsg(m, 'Enter a valid key', true);
  if (!v.startsWith('gsk_')) return setMsg(m, 'Key should start with gsk_', true);
  Settings.groqKey = v;
  closeKeyModal();
  toast('Groq API key saved');
}
$('keyModalClose').addEventListener('click', closeKeyModal);
$('keyModalCancel').addEventListener('click', closeKeyModal);
$('keyModal').addEventListener('click', e => {
  if (e.target === $('keyModal')) closeKeyModal();
});
$('keyModalSaveBtn').addEventListener('click', saveKeyModal);
$('keyModalInput').addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); saveKeyModal(); }
});

/* ═════════ USERNAME ONBOARDING ═════════ */
let selectedOnboardAvatar = Settings.lbAvatar;
if (typeof Leaderboard !== 'undefined' && Leaderboard.renderAvatarGrid) {
  Leaderboard.renderAvatarGrid($('onboardAvatarGrid'), selectedOnboardAvatar, av => {
    selectedOnboardAvatar = av;
  });
}

async function submitOnboardName() {
  const btn = $('onboardNameBtn');
  const m = $('onboardNameMsg');
  btn.disabled = true;
  setMsg(m, 'Checking availability…');
  try {
    await Leaderboard.claimName($('onboardNameInput').value, selectedOnboardAvatar);
    initLock();
    showScreen('lockScreen');
  } catch (err) {
    setMsg(m, err.message, true);
  } finally {
    btn.disabled = false;
  }
}
$('onboardNameBtn').addEventListener('click', submitOnboardName);
$('onboardNameInput').addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); submitOnboardName(); }
});

/* ═════════ START ═════════ */
(async () => {
  try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch (_) {}
  await DB.open();
  if (!Settings.lbName) {
    $('onboardNameInput').value = '';
    setMsg($('onboardNameMsg'), '');
    showScreen('nameScreen');
  } else {
    const av = $('navProfileImg');
    if (av) av.src = Settings.lbAvatar || 'avatars/avatar_01.png';
    initLock();
    showScreen('lockScreen');
  }
})();

//showScreen