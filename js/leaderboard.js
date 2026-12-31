'use strict';
/* ═══════════════════════════════════════════
   LEADERBOARD — Supabase (REST + Anonymous Auth)
   Stores: user_id, name, avatar, total_minutes, longest_streak
   Ranked by total_minutes DESC
═══════════════════════════════════════════ */
const Leaderboard = (() => {
  const SB_URL = 'https://smunimpmfpazxmhghgjg.supabase.co';
  const SB_KEY = 'sb_publishable_IF0ar8XhvmMKJILljQiwLg_VkEVMaZY';
  const AUTH_KEY = 'vd_sb_auth';
  const AVATARS = Array.from({ length: 10 }, (_, i) =>
    `avatars/avatar_${String(i + 1).padStart(2, '0')}.png`);

  let editAvatar = Settings.lbAvatar;

  const isConfigured = () =>
    SB_URL.startsWith('https://') && !SB_URL.includes('YOUR_SUPABASE') &&
    SB_KEY.length > 20 && !SB_KEY.includes('YOUR_SUPABASE');

  function renderAvatarGrid(container, current, onPick) {
    if (!container) return;
    let active = AVATARS.includes(current) ? current : AVATARS[0];
    container.innerHTML = AVATARS.map(av =>
      `<button type="button" class="avatar-opt${av === active ? ' active' : ''}" data-av="${av}">
        <img src="${av}" alt="Avatar" loading="lazy" />
      </button>`).join('');
    container.onclick = e => {
      const b = e.target.closest('.avatar-opt');
      if (!b) return;
      active = b.dataset.av;
      container.querySelectorAll('.avatar-opt').forEach(x =>
        x.classList.toggle('active', x === b));
      if (onPick) onPick(active);
    };
  }

  function readAuth() {
    try { return JSON.parse(localStorage.getItem(AUTH_KEY)) || null; } catch (_) { return null; }
  }
  function writeAuth(a) {
    localStorage.setItem(AUTH_KEY, JSON.stringify(a));
  }

  async function sbFetch(path, init = {}) {
    const r = await fetch(SB_URL + path, {
      ...init,
      headers: {
        apikey: SB_KEY,
        'Content-Type': 'application/json',
        ...(init.headers || {}),
      },
    });
    if (!r.ok) {
      const txt = await r.text().catch(() => '');
      throw new Error(`Supabase ${r.status}: ${txt.slice(0, 120)}`);
    }
    const ct = r.headers.get('content-type') || '';
    return ct.includes('application/json') ? r.json() : null;
  }

  async function ensureAuth() {
    let a = readAuth();
    const now = Math.floor(Date.now() / 1000);
    if (a && a.access_token && a.user_id && a.expires_at && a.expires_at - 60 > now) {
      return a;
    }
    if (a && a.refresh_token) {
      try {
        const d = await sbFetch('/auth/v1/token?grant_type=refresh_token', {
          method: 'POST',
          body: JSON.stringify({ refresh_token: a.refresh_token }),
        });
        a = {
          access_token: d.access_token,
          refresh_token: d.refresh_token,
          user_id: d.user.id,
          expires_at: now + (d.expires_in || 3600),
        };
        writeAuth(a);
        return a;
      } catch (_) {}
    }
    const d = await sbFetch('/auth/v1/signup', {
      method: 'POST',
      body: JSON.stringify({}),
    });
    if (!d || !d.access_token || !d.user) {
      throw new Error('Enable Anonymous Sign-Ins in Supabase Auth settings');
    }
    a = {
      access_token: d.access_token,
      refresh_token: d.refresh_token,
      user_id: d.user.id,
      expires_at: now + (d.expires_in || 3600),
    };
    writeAuth(a);
    return a;
  }

  async function localStats() {
    const topics = (await DB.allTopics()).filter(t => !t.skipped && (t.duration > 0 || t.transcript));
    const totalMinutes = Math.round(topics.reduce((a, t) => a + (t.duration || 0), 0) / 60);
    const days = [...new Set(topics.map(t => t.day))].sort();
    let longestStreak = days.length ? 1 : 0, cur = 1;
    for (let i = 1; i < days.length; i++) {
      const prev = new Date(days[i - 1] + 'T00:00:00').getTime();
      const next = new Date(days[i] + 'T00:00:00').getTime();
      if (Math.round((next - prev) / 864e5) === 1) {
        cur++;
        if (cur > longestStreak) longestStreak = cur;
      } else cur = 1;
    }
    return { totalMinutes, longestStreak };
  }

  async function sync(silent = true) {
    if (!isConfigured() || !Settings.lbName || !navigator.onLine) return false;
    try {
      const auth = await ensureAuth();
      const { totalMinutes, longestStreak } = await localStats();
      await sbFetch('/rest/v1/leaderboard?on_conflict=user_id', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${auth.access_token}`,
          Prefer: 'resolution=merge-duplicates',
        },
        body: JSON.stringify({
          user_id: auth.user_id,
          name: Settings.lbName.slice(0, 24),
          avatar: Settings.lbAvatar,
          total_minutes: totalMinutes,
          longest_streak: longestStreak,
          updated_at: new Date().toISOString(),
        }),
      });
      return true;
    } catch (err) {
      if (!silent) throw err;
      console.warn('Leaderboard sync skipped:', err.message);
      return false;
    }
  }

  const CROWN_SVG = `<svg class="pod-crown" width="32" height="26" viewBox="0 0 36 28" fill="none">
    <defs><linearGradient id="crG" x1="0" y1="0" x2="36" y2="28" gradientUnits="userSpaceOnUse"><stop stop-color="#FF8CB7"/><stop offset="1" stop-color="#FF2E78"/></linearGradient></defs>
    <path d="M5 21L3.5 9.5l7.5 5L18 6l7 8.5 7.5-5L31 21a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2z" fill="url(#crG)"/>
    <circle cx="3.5" cy="8.5" r="2.2" fill="#FF98BE"/>
    <circle cx="18" cy="4.5" r="2.5" fill="#FF98BE"/>
    <circle cx="32.5" cy="8.5" r="2.2" fill="#FF98BE"/>
  </svg>`;

  const UP_ARROW = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg>`;
  const P1_ARROWS = [
    ['18%', '2.2s', '0s'], ['36%', '2.6s', '-1.1s'], ['52%', '2.1s', '-0.5s'],
    ['68%', '2.5s', '-1.7s'], ['84%', '2.3s', '-0.9s'],
  ].map(([x, d, dl]) => `<span class="pod-arrow" style="--x:${x};--d:${d};--dl:${dl}">${UP_ARROW}</span>`).join('');

  function ordinal(n) {
    const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }

  function podHTML(r, rank) {
    const barInner = rank === 1
      ? `<div class="pod-arrows">${P1_ARROWS}</div><span class="pod-num">${rank}</span>`
      : `<span class="pod-num">${rank}</span>`;
    if (!r) {
      return `<div class="pod-col p${rank}">
        <div class="pod-3d"><div class="pod-top"></div><div class="pod-bar">${barInner}</div></div>
      </div>`;
    }
    const av = esc(r.avatar || 'avatars/avatar_01.png');
    return `<div class="pod-col p${rank}">
      <div class="pod-av-wrap">
        ${rank === 1 ? CROWN_SVG : ''}
        <div class="pod-av"><img src="${av}" alt="${esc(r.name)}" /></div>
      </div>
      <div class="pod-name">@${esc(r.name)}</div>
      <div class="pod-score">${r.total_minutes}m</div>
      <div class="pod-3d"><div class="pod-top"></div><div class="pod-bar">${barInner}</div></div>
    </div>`;
  }

  async function load() {
    const podium = $('lbPodium');
    const list = $('lbList');
    const floatMe = $('lbFloatingMe');
    const nameCard = $('lbNameCard');
    nameCard.classList.toggle('hidden', Boolean(Settings.lbName));
    $('lbNameInput').value = Settings.lbName || '';
    editAvatar = Settings.lbAvatar;
    renderAvatarGrid($('lbAvatarGrid'), editAvatar, av => { editAvatar = av; });
    setMsg($('lbNameMsg'), '');
    floatMe.innerHTML = '';

    if (!navigator.onLine) {
      podium.innerHTML = '';
      list.innerHTML = '<div class="empty">You are offline. Connect to the internet to view the leaderboard.</div>';
      return;
    }

    podium.innerHTML = '';
    list.innerHTML = '<div class="empty">Loading leaderboard…</div>';
    try {
      if (Settings.lbName) await sync(false);
      const auth = readAuth();
      const myId = auth && auth.user_id;

      const rows = await sbFetch(
        '/rest/v1/leaderboard?select=user_id,name,avatar,total_minutes,longest_streak&order=total_minutes.desc,longest_streak.desc&limit=50'
      );

      if (!rows.length) {
        podium.innerHTML = '';
        list.innerHTML = '<div class="empty">No entries yet. Set your name above to be first!</div>';
        return;
      }

      podium.innerHTML = `<div class="lb-podium">
        ${podHTML(rows[1], 2)}
        ${podHTML(rows[0], 1)}
        ${podHTML(rows[2], 3)}
      </div>`;

      const rest = rows.slice(3);
      list.innerHTML = rest.length
        ? rest.map((r, i) => {
            const rank = i + 4;
            const isMe = myId && r.user_id === myId;
            const av = esc(r.avatar || 'avatars/avatar_01.png');
            return `<div class="lb-row${isMe ? ' me' : ''}"${isMe ? ' id="lbMyRow"' : ''}>
              <div class="lb-rank">${rank}</div>
              <img class="lb-av-sm" src="${av}" alt="${esc(r.name)}" />
              <div class="lb-info">
                <div class="lb-name">@${esc(r.name)}${isMe ? ' <span class="mint">(You)</span>' : ''}</div>
                <div class="lb-sub">${r.longest_streak}d longest streak</div>
              </div>
              <div class="lb-pts">${r.total_minutes}m</div>
            </div>`;
          }).join('')
        : '<div class="empty" style="padding:28px 16px">More speakers will appear here as they join!</div>';

      const myIdx = rows.findIndex(r => r.user_id === myId);
      if (myIdx >= 0) {
        const me = rows[myIdx];
        floatMe.innerHTML = `<button type="button" class="lb-me-pill" id="lbMePill">
          <img src="${esc(me.avatar || Settings.lbAvatar)}" alt="You" />
          <span>You · ${ordinal(myIdx + 1)}</span>
        </button>`;
        $('lbMePill').onclick = () => {
          const el = $('lbMyRow');
          if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          else window.scrollTo({ top: 0, behavior: 'smooth' });
        };
      }
    } catch (err) {
      podium.innerHTML = '';
      list.innerHTML = `<div class="empty">${esc(err.message)}</div>`;
    }
  }

  function open() {
    showScreen('leaderboardScreen');
    load();
  }

  if ($('leaderboardBack')) $('leaderboardBack').addEventListener('click', goHome);
  $('lbEditNameBtn').addEventListener('click', () => {
    const card = $('lbNameCard');
    card.classList.toggle('hidden');
    if (!card.classList.contains('hidden')) {
      $('lbNameInput').value = Settings.lbName || '';
      editAvatar = Settings.lbAvatar;
      renderAvatarGrid($('lbAvatarGrid'), editAvatar, av => { editAvatar = av; });
      setMsg($('lbNameMsg'), '');
      $('lbNameInput').focus();
    }
  });

  async function claimName(raw, avatar) {
    const val = String(raw || '').trim().replace(/\s+/g, ' ');
    if (val.length < 2) throw new Error('Username must be at least 2 characters');
    if (val.length > 24) throw new Error('Username must be 24 characters or fewer');
    const av = avatar || Settings.lbAvatar || 'avatars/avatar_01.png';

    if (!isConfigured() || !navigator.onLine) {
      Settings.lbName = val;
      Settings.lbAvatar = av;
      return val;
    }

    const auth = await ensureAuth();
    const q = encodeURIComponent(val.replace(/[%_\\]/g, '\\$&'));
    const existing = await sbFetch(`/rest/v1/leaderboard?select=user_id,name&name=ilike.${q}`);
    const taken = (existing || []).some(
      r => r.name.toLowerCase() === val.toLowerCase() && r.user_id !== auth.user_id
    );
    if (taken) throw new Error('That username is already taken. Try another.');

    const { totalMinutes, longestStreak } = await localStats();
    try {
      await sbFetch('/rest/v1/leaderboard?on_conflict=user_id', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${auth.access_token}`,
          Prefer: 'resolution=merge-duplicates',
        },
        body: JSON.stringify({
          user_id: auth.user_id,
          name: val,
          avatar: av,
          total_minutes: totalMinutes,
          longest_streak: longestStreak,
          updated_at: new Date().toISOString(),
        }),
      });
    } catch (err) {
      if (/409|23505|unique|duplicate/i.test(err.message)) {
        throw new Error('That username is already taken. Try another.');
      }
      throw err;
    }
    Settings.lbName = val;
    Settings.lbAvatar = av;
    return val;
  }

  async function saveName() {
    const btn = $('lbSaveNameBtn');
    const m = $('lbNameMsg');
    btn.disabled = true;
    setMsg(m, 'Saving profile…');
    try {
      await claimName($('lbNameInput').value, editAvatar);
      $('lbNameCard').classList.add('hidden');
      toast('Profile updated');
      load();
    } catch (err) {
      setMsg(m, err.message, true);
    } finally {
      btn.disabled = false;
    }
  }
  $('lbSaveNameBtn').addEventListener('click', saveName);
  $('lbNameInput').addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); saveName(); }
  });

  return { open, sync, claimName, renderAvatarGrid };
})();
