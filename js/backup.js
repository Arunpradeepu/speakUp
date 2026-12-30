'use strict';
/* ═══════════════════════════════════════════
   BACKUP — daily auto file, full backup, restore
═══════════════════════════════════════════ */
const Backup = (() => {
  const toB64 = blob => new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(',')[1]);
    r.onerror = () => rej(r.error);
    r.readAsDataURL(blob);
  });
  const fromB64 = async (b64, mime) =>
    (await fetch(`data:${mime || 'audio/webm'};base64,${b64}`)).blob();

  function download(parts, name) {
    const url = URL.createObjectURL(new Blob(parts, { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  /* period = 'YYYY-MM-DD' (daily) or 'YYYY-MM' (monthly), or null for everything */
  async function make(period) {
    const match = d => !period || (d && d.startsWith(period));
    const topics   = (await DB.allTopics()).filter(t => match(t.day));
    const sessions = (await DB.all('sessions')).filter(s => match(s.day));
    const vocab    = (await DB.all('vocab')).filter(v => match(v.day));
    const entries  = period ? [] : await DB.all('entries');
    const keys     = period ? topics.map(t => t.id) : await DB.audioKeys();

    const parts = [
      '{"app":"speak-practice","v":1,"made":' + Date.now() +
      ',"day":' + JSON.stringify(period) +
      ',"topics":'   + JSON.stringify(topics) +
      ',"sessions":' + JSON.stringify(sessions) +
      ',"vocab":'    + JSON.stringify(vocab) +
      ',"entries":'  + JSON.stringify(entries) +
      ',"meta":{"mistakeCounts":' + JSON.stringify(await DB.getMeta('mistakeCounts', {})) + '}' +
      ',"settings":' + JSON.stringify({ pin: Settings.pin }) +
      ',"audio":[',
    ];
    let n = 0;
    for (const key of keys) {
      const rec = await DB.getAudio(key);
      if (!rec || !rec.blob) continue;
      parts.push((n++ ? ',' : '') +
        '{"key":' + JSON.stringify(key) +
        ',"mime":' + JSON.stringify(rec.mimeType || rec.blob.type || '') +
        ',"data":"' + await toB64(rec.blob) + '"}');
    }
    parts.push(']}');
    return { parts, n, count: topics.length + sessions.length + vocab.length };
  }

  async function run(period, name, kind, requireData = false) {
    const { parts, n, count } = await make(period);
    if (requireData && !count && !n) return null;
    download(parts, name);
    await DB.setMeta('lastBackup', { at: Date.now(), name, kind });
    return n;
  }

  /* called by session.js after End for today */
  function auto() {
    const day = DB.dayKey();
    return run(day, `speak-${day}.json`, 'daily');
  }
  function month(monthKey) {
    return run(monthKey, `speak-${monthKey}.json`, 'monthly', true);
  }
  function full() {
    return run(null, `speak-full-${DB.dayKey()}.json`, 'full');
  }

  /* ── restore ── */
  async function restoreOne(file) {
    let d;
    try { d = JSON.parse(await file.text()); } catch (_) { throw new Error(`${file.name}: not a valid backup`); }
    if (d.app !== 'speak-practice') throw new Error(`${file.name}: not a Speak backup`);
    const c = { topics: 0, audio: 0 };

    for (const t of d.topics || []) {
      const ex = await DB.get('topics', t.id);
      if (!ex || (!ex.transcript && t.transcript)) { await DB.put('topics', t); c.topics++; }
    }
    for (const s of d.sessions || []) {
      const ex = await DB.get('sessions', s.id);
      if (!ex || (s.endedAt || 0) > (ex.endedAt || 0)) await DB.put('sessions', s);
    }
    for (const v of d.vocab || []) {
      if (!(await DB.get('vocab', v.day))) await DB.put('vocab', v);
    }
    for (const e of d.entries || []) {
      if (!(await DB.get('entries', e.id))) await DB.put('entries', e);
    }
    for (const a of d.audio || []) {
      if (await DB.getAudio(a.key)) continue;
      await DB.saveAudio(a.key, await fromB64(a.data, a.mime), a.mime);
      c.audio++;
    }
    const mc = (d.meta && d.meta.mistakeCounts) || {};
    const cur = await DB.getMeta('mistakeCounts', {});
    Object.keys(mc).forEach(k => {
      if (!cur[k] || mc[k].count > cur[k].count) cur[k] = mc[k];
    });
    await DB.setMeta('mistakeCounts', cur);
    if (!Settings.pin && d.settings && d.settings.pin) Settings.pin = d.settings.pin;
    return c;
  }

  async function status() {
    const m = $('backupMsg');
    const last = await DB.getMeta('lastBackup', null);
    let persisted = false;
    try { persisted = await navigator.storage.persisted(); } catch (_) {}
    setMsg(m, (last ? `Last backup: ${new Date(last.at).toLocaleString('en-IN')}. ` : 'No backup yet. ') +
      (persisted ? 'Storage is protected.' : 'Install the app to protect your data.'));
  }

  $('homeSettingsBtn').addEventListener('click', status);

  const MONTHS = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];

  async function openBackupModal() {
    const now = new Date();
    const curY = now.getFullYear();
    const curM = now.getMonth() + 1;

    const topics = await DB.allTopics();
    const yearsSet = new Set([curY]);
    topics.forEach(t => {
      const y = parseInt(String(t.day || '').slice(0, 4), 10);
      if (y) yearsSet.add(y);
    });
    const years = [...yearsSet].sort((a, b) => b - a);

    $('backupMonthSelect').innerHTML = MONTHS.map((name, i) => {
      const val = String(i + 1).padStart(2, '0');
      return `<option value="${val}"${i + 1 === curM ? ' selected' : ''}>${name}</option>`;
    }).join('');
    $('backupYearSelect').innerHTML = years.map(y =>
      `<option value="${y}"${y === curY ? ' selected' : ''}>${y}</option>`).join('');

    setMsg($('backupModalMsg'), '');
    $('backupDownloadBtn').disabled = false;
    $('backupModal').classList.remove('hidden');
  }
  function closeBackupModal() { $('backupModal').classList.add('hidden'); }

  $('backupBtn').addEventListener('click', openBackupModal);
  $('backupModalClose').addEventListener('click', closeBackupModal);
  $('backupModalCancel').addEventListener('click', closeBackupModal);
  $('backupModal').addEventListener('click', e => {
    if (e.target === $('backupModal')) closeBackupModal();
  });

  $('backupDownloadBtn').addEventListener('click', async () => {
    const b = $('backupDownloadBtn');
    const y = $('backupYearSelect').value;
    const m = $('backupMonthSelect').value;
    const monthKey = `${y}-${m}`;
    const label = `${MONTHS[+m - 1]} ${y}`;

    b.disabled = true;
    setMsg($('backupModalMsg'), `Preparing ${label} backup…`);
    try {
      const n = await month(monthKey);
      if (n === null) {
        setMsg($('backupModalMsg'), `No data found for ${label}`, true);
      } else {
        await status();
        closeBackupModal();
        toast(`${label} backup downloaded (${n} recordings)`);
      }
    } catch (err) {
      setMsg($('backupModalMsg'), err.message, true);
    }
    b.disabled = false;
  });

  /* ── multi-file restore modal ── */
  let queuedFiles = [];

  function renderRestoreList() {
    const list = $('restoreFileList');
    if (!queuedFiles.length) {
      list.innerHTML = '<div class="muted" style="padding:6px 0">No files selected yet.</div>';
      $('restoreConfirmBtn').disabled = true;
      return;
    }
    list.innerHTML = queuedFiles.map((f, i) => `
      <div class="restore-item">
        <span class="restore-name">${esc(f.name)}</span>
        <button class="restore-rm" data-rm="${i}" aria-label="Remove">✕</button>
      </div>`).join('');
    $('restoreConfirmBtn').disabled = false;
    $('restoreConfirmBtn').textContent = `Restore ${queuedFiles.length} file${queuedFiles.length > 1 ? 's' : ''}`;
  }

  function openRestoreModal() {
    queuedFiles = [];
    setMsg($('restoreModalMsg'), '');
    renderRestoreList();
    $('restoreModal').classList.remove('hidden');
  }
  function closeRestoreModal() { $('restoreModal').classList.add('hidden'); }

  $('restoreBtn').addEventListener('click', openRestoreModal);
  $('restoreModalClose').addEventListener('click', closeRestoreModal);
  $('restoreModalCancel').addEventListener('click', closeRestoreModal);
  $('restoreModal').addEventListener('click', e => {
    if (e.target === $('restoreModal')) closeRestoreModal();
  });

  $('restoreAddFilesBtn').addEventListener('click', () => $('restoreFile').click());
  $('restoreFile').addEventListener('change', e => {
    const files = [...e.target.files];
    e.target.value = '';
    files.forEach(f => {
      if (!queuedFiles.some(q => q.name === f.name && q.size === f.size)) queuedFiles.push(f);
    });
    setMsg($('restoreModalMsg'), '');
    renderRestoreList();
  });

  $('restoreFileList').addEventListener('click', e => {
    const rm = e.target.closest('[data-rm]');
    if (!rm) return;
    queuedFiles.splice(+rm.dataset.rm, 1);
    renderRestoreList();
  });

  $('restoreConfirmBtn').addEventListener('click', async () => {
    if (!queuedFiles.length) return;
    const b = $('restoreConfirmBtn');
    const add = $('restoreAddFilesBtn');
    b.disabled = true;
    add.disabled = true;
    const m = $('restoreModalMsg');
    let topics = 0, audio = 0;
    try {
      for (let i = 0; i < queuedFiles.length; i++) {
        setMsg(m, `Restoring ${i + 1} of ${queuedFiles.length}: ${queuedFiles[i].name}…`);
        const c = await restoreOne(queuedFiles[i]);
        topics += c.topics; audio += c.audio;
      }
      setMsg($('backupMsg'), `Restored ${topics} topics and ${audio} recordings from ${queuedFiles.length} file${queuedFiles.length > 1 ? 's' : ''}`);
      if (typeof Leaderboard !== 'undefined') Leaderboard.sync(true).catch(() => {});
      closeRestoreModal();
      toast('Restore complete');
    } catch (err) {
      setMsg(m, err.message, true);
    }
    add.disabled = false;
    b.disabled = !queuedFiles.length;
  });

  /* ── PWA ── */
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }

  return { auto, month, full };
})();