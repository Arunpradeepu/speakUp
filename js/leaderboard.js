'use strict';
/* ═══════════════════════════════════════════
   LEADERBOARD — Supabase (REST + Anonymous Auth)
   Stores only: user_id, name, total_minutes, longest_streak
═══════════════════════════════════════════ */
const Leaderboard = (() => {
  const SB_URL = 'https://smunimpmfpazxmhghgjg.supabase.co';
  const SB_KEY = 'sb_publishable_IF0ar8XhvmMKJILljQiwLg_VkEVMaZY';
  const AUTH_KEY = 'vd_sb_auth';

  let sortBy = 'minutes'; // 'minutes' | 'streak'

  const isConfigured = () =>
    SB_URL.startsWith('https://') && !SB_URL.includes('YOUR_SUPABASE') &&
    SB_KEY.length > 20 && !SB_KEY.includes('YOUR_SUPABASE');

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

  function rankLabel(i) {
    if (i === 0) return '🥇';
    if (i === 1) return '🥈';
    if (i === 2) return '🥉';
    return `#${i + 1}`;
  }

  async function load() {
    const box = $('lbContent');
    const nameCard = $('lbNameCard');
    nameCard.classList.toggle('hidden', Boolean(Settings.lbName));
    $('lbNameInput').value = Settings.lbName || '';
    setMsg($('lbNameMsg'), '');

    if (!isConfigured()) {
      box.innerHTML = `<div class="card settings-card">
        <div class="s-label">Supabase setup needed</div>
        <div class="s-desc">Add your Supabase Project URL and Anon Key in <code>js/leaderboard.js</code> to enable the live leaderboard.</div>
      </div>`;
      return;
    }
    if (!navigator.onLine) {
      box.innerHTML = '<div class="empty">You are offline. Connect to the internet to view the leaderboard.</div>';
      return;
    }

    box.innerHTML = '<div class="empty">Loading leaderboard…</div>';
    try {
      if (Settings.lbName) await sync(false);
      const auth = readAuth();
      const myId = auth && auth.user_id;
      const order = sortBy === 'streak'
        ? 'longest_streak.desc,total_minutes.desc'
        : 'total_minutes.desc,longest_streak.desc';

      const rows = await sbFetch(
        `/rest/v1/leaderboard?select=user_id,name,total_minutes,longest_streak&order=${order}&limit=50`
      );
      const { totalMinutes, longestStreak } = await localStats();

      let h = '';
      if (Settings.lbName) {
        const myIdx = rows.findIndex(r => r.user_id === myId);
        h += `<div class="lb-me">
          <div>
            <div class="muted" style="font-size:11px;font-weight:700">YOUR RANK</div>
            <div style="font-weight:800;font-size:18px;margin-top:2px">${myIdx >= 0 ? rankLabel(myIdx) : 'Top 50+'} · ${esc(Settings.lbName)}</div>
          </div>
          <div class="lb-metrics">
            <b>${totalMinutes} min${totalMinutes === 1 ? '' : 's'}</b>
            <span class="muted">${longestStreak} day streak</span>
          </div>
        </div>`;
      }

      if (!rows.length) {
        h += '<div class="empty">No entries yet. Set your name above to be first!</div>';
      } else {
        h += `<div class="lb-list">${rows.map((r, i) => {
          const isMe = myId && r.user_id === myId;
          return `<div class="lb-row${isMe ? ' me' : ''}">
            <div class="lb-rank">${rankLabel(i)}</div>
            <div class="lb-name">${esc(r.name)}${isMe ? ' <span class="mint">(You)</span>' : ''}</div>
            <div class="lb-metrics">
              <b>${r.total_minutes} min${r.total_minutes === 1 ? '' : 's'}</b>
              <span class="muted">${r.longest_streak}d streak</span>
            </div>
          </div>`;
        }).join('')}</div>`;
      }
      box.innerHTML = h;
    } catch (err) {
      box.innerHTML = `<div class="empty">${esc(err.message)}</div>`;
    }
  }

  function open() {
    showScreen('leaderboardScreen');
    load();
  }

  $('leaderboardBack').addEventListener('click', goHome);
  $('lbEditNameBtn').addEventListener('click', () => {
    const card = $('lbNameCard');
    card.classList.toggle('hidden');
    if (!card.classList.contains('hidden')) {
      $('lbNameInput').value = Settings.lbName || '';
      setMsg($('lbNameMsg'), '');
      $('lbNameInput').focus();
    }
  });

  async function saveName() {
    const val = $('lbNameInput').value.trim().replace(/\s+/g, ' ');
    const m = $('lbNameMsg');
    if (val.length < 2) return setMsg(m, 'Enter at least 2 characters', true);
    Settings.lbName = val;
    $('lbNameCard').classList.add('hidden');
    toast('Display name saved');
    load();
  }
  $('lbSaveNameBtn').addEventListener('click', saveName);
  $('lbNameInput').addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); saveName(); }
  });
  $('lbTabs').addEventListener('click', e => {
    const b = e.target.closest('.tab');
    if (!b) return;
    sortBy = b.dataset.sort;
    document.querySelectorAll('#lbTabs .tab').forEach(t =>
      t.classList.toggle('active', t === b));
    load();
  });

  return { open, sync };
})();
