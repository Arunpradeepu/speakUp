'use strict';
/* ═══════════════════════════════════════════
   RESULTS — tabs, transcript with red mistakes,
   audio playback, polish, day feedback
═══════════════════════════════════════════ */
const Results = (() => {
  const R = { day: '', topics: [], session: null, vocab: null, tab: 0, fix: -1, url: null, tok: 0 };
  const cur = () => R.topics[R.tab];
  const mins = s => Math.max(1, Math.round(s / 60));

  /* ── open / load ── */
  async function openDay(day) {
    R.day = day; R.tab = 0; R.fix = -1;
    await load();
    showScreen('resultsScreen');
    render();
  }
  async function load() {
    R.topics = await DB.topicsForDay(R.day);
    R.session = await DB.get('sessions', 'day-' + R.day);
    R.vocab = await DB.get('vocab', R.day);
  }
  function render() {
    const secs = R.topics.reduce((a, t) => a + (t.duration || 0), 0);
    $('resultsMeta').textContent =
      `${R.topics.length} topic${R.topics.length === 1 ? '' : 's'} · ${mins(secs)} min`;
    const d = fmtDay(R.day);
    $('resultsTitle').textContent = d === 'Today' ? "Today's practice" : d;
    renderTabs();
    renderBody();
  }
  function renderTabs() {
    $('tabsRow').innerHTML =
      R.topics.map((t, i) =>
        `<button class="tab${R.tab === i ? ' active' : ''}" data-tab="${i}">Topic ${i + 1}</button>`).join('') +
      `<button class="tab fb${R.tab === 'fb' ? ' active' : ''}" data-tab="fb">Day feedback</button>`;
  }
  $('tabsRow').addEventListener('click', e => {
    const b = e.target.closest('.tab');
    if (!b) return;
    R.tab = b.dataset.tab === 'fb' ? 'fb' : +b.dataset.tab;
    R.fix = -1;
    renderTabs();
    renderBody();
  });
  $('resultsBack').addEventListener('click', () => { stopAudio(); goHome(); });

  /* ── transcript with highlights ── */
  function markedHTML(t) {
    const text = t.transcript || '';
    const low = text.toLowerCase();
    const found = [];
    (t.mistakes || []).forEach((m, i) => {
      const p = m.phrase.toLowerCase();
      let from = 0, k;
      while (p && (k = low.indexOf(p, from)) !== -1) {
        found.push({ a: k, b: k + p.length, kind: 'err', i });
        from = k + p.length;
      }
    });
    found.sort((x, y) => x.a - y.a);
    const list = [];
    found.forEach(r => {
      const last = list[list.length - 1];
      if (!last || r.a >= last.b) list.push(r);
    });
    Groq.findFillers(text).forEach(([a, b]) => {
      if (!list.some(r => a < r.b && b > r.a)) list.push({ a, b, kind: 'fill' });
    });
    const vocabWords = ((R.vocab && R.vocab.words) || [])
      .map(w => typeof w === 'string' ? w : (w && w.word) || '')
      .filter(Boolean);
    vocabWords.forEach(w => {
      const s = w.toLowerCase().trim();
      const escRe = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const pat = s.endsWith('e')
        ? escRe(s.slice(0, -1)) + '(?:e|es|ed|ing|d|ly)?'
        : s.endsWith('y')
          ? escRe(s.slice(0, -1)) + '(?:y|ies|ied|ying|ily)?'
          : escRe(s) + '(?:s|es|ed|ing|d|ly|ally)?';
      const re = new RegExp('\\b' + pat + '\\b', 'gi');
      let m;
      while ((m = re.exec(text))) {
        const a = m.index, b = m.index + m[0].length;
        if (!list.some(r => a < r.b && b > r.a)) list.push({ a, b, kind: 'vocab' });
      }
    });
    list.sort((x, y) => x.a - y.a);
    let html = '', pos = 0;
    list.forEach(r => {
      html += esc(text.slice(pos, r.a));
      const s = esc(text.slice(r.a, r.b));
      html += r.kind === 'err'
        ? `<span class="mk-err" data-i="${r.i}">${s}</span>`
        : r.kind === 'vocab'
          ? `<span class="mk-vocab">${s}</span>`
          : `<span class="mk-fill">${s}</span>`;
      pos = r.b;
    });
    return html + esc(text.slice(pos));
  }

  /* ── topic tab ── */
  function topicHTML(t) {
    let h = `<div class="res-card"><p class="res-topic">${esc(t.text)}</p>`;

    if (t.duration > 0) {
      h += `<div class="player" id="rPlayer">
        <button class="play-btn" id="rPlay" aria-label="Play">
          <svg id="rPlayIc" width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4l13 8-13 8z"/></svg>
          <svg id="rPauseIc" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" style="display:none"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>
        </button>
        <div class="p-track" id="rTrack"><div class="p-fill" id="rFill"></div></div>
        <span class="muted" id="rTime">${fmtT(t.duration)}</span>
      </div>`;
    }

    if (!t.transcript) {
      h += `<div class="muted" style="margin-top:18px;line-height:1.6">${
        t.duration > 0 ? esc(t.error || 'No transcript yet.') : 'Nothing was recorded for this topic.'}</div>`;
      h += `<div class="r-actions">${
        t.duration > 0 ? '<button class="btn-mint small" data-act="process">Transcribe</button>' : ''
      }<button class="btn-danger small" data-act="delete">Delete</button></div>`;
    } else {
      const s = t.stats;
      if (s) h += `<div class="chips"><span class="chip">${s.wpm} words/min</span>
        <span class="chip">${s.fillers} fillers</span><span class="chip">${s.longPauses} long pauses</span></div>`;

      h += `<div class="muted label" style="margin:16px 0 8px">MY TRANSCRIPT</div>
        <div class="transcript">${markedHTML(t)}</div>
        <div id="rFix" class="fix-sticky"></div>
        <div class="legend muted"><span><span class="mk-err">&nbsp;&nbsp;</span> mistake</span>
        <span><span class="mk-fill">&nbsp;&nbsp;</span> filler</span>
        <span><span class="mk-vocab">&nbsp;&nbsp;</span> today's word</span></div>`;

      if (t.analyzed && !(t.mistakes || []).length)
        h += `<div class="muted" style="margin-top:12px">No clear mistakes found in this one.</div>`;
      if ((t.repeated || []).length)
        h += `<div class="muted" style="margin-top:12px">Repeated words: ${t.repeated.map(esc).join(', ')}</div>`;

      h += `<div class="r-actions">
        ${t.analyzed ? '' : '<button class="btn-mint small" data-act="analyze">Check mistakes</button>'}
        <button class="btn-outline small" data-act="polish">${t.polished ? 'Polish again' : 'AI Polish'}</button>
        <button class="btn-danger small" data-act="delete">Delete</button></div>`;

      if (t.polished)
        h += `<div class="polish-box">
          <div class="polish-head">
            <span class="muted label">POLISHED VERSION</span>
            <button class="btn-mint small tts-btn" id="ttsBtn" data-act="tts">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>
              <span id="ttsBtnText">Listen</span>
            </button>
          </div>
          <div>${esc(t.polished)}</div>
          <div class="tts-status" id="ttsStatus"></div>
        </div>`;
    }
    return h + `<div class="r-msg" id="rMsg"></div></div>`;
  }

  function renderFix(t, scrollToMark = false) {
    const box = $('rFix');
    if (!box) return;
    const list = (t && t.mistakes) || [];
    const m = list[R.fix];
    document.querySelectorAll('#resultsBody .mk-err').forEach(el =>
      el.classList.toggle('active', +el.dataset.i === R.fix));
    if (!m) { box.innerHTML = ''; return; }
    if (scrollToMark) {
      const target = document.querySelector(`#resultsBody .mk-err[data-i="${R.fix}"]`);
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    box.innerHTML = `<div class="fix-box">
      <div class="fix-head">
        <span class="fix-meta">${R.fix + 1} of ${list.length}${m.type ? ` · ${esc(m.type)}` : ''}</span>
        <div class="fix-nav">
          ${list.length > 1 ? '<button type="button" class="fix-btn" data-fix="prev" aria-label="Previous mistake">‹</button><button type="button" class="fix-btn" data-fix="next" aria-label="Next mistake">›</button>' : ''}
          <button type="button" class="fix-btn" data-fix="close" aria-label="Close">✕</button>
        </div>
      </div>
      <div><s>${esc(m.phrase)}</s> → <b>${esc(m.correction)}</b></div>
      <div class="muted" style="margin-top:4px;line-height:1.5">${esc(m.reason)}</div>
    </div>`;
  }

  /* ── audio ── */
  async function setupAudio(t, tok) {
    const a = $('audioPlayer');
    if (R.url) { URL.revokeObjectURL(R.url); R.url = null; }
    const rec = await DB.getAudio(t.id);
    if (tok !== R.tok || !$('rPlayer')) return;
    if (!rec || !rec.blob) { $('rPlayer').classList.add('hidden'); return; }
    R.url = URL.createObjectURL(rec.blob);
    a.src = R.url;
    const dur = () => (isFinite(a.duration) && a.duration > 0) ? a.duration : (t.duration || 1);
    const icons = playing => {
      const p = $('rPlayIc'), q = $('rPauseIc');
      if (p && q) { p.style.display = playing ? 'none' : ''; q.style.display = playing ? '' : 'none'; }
    };
    a.onplay = () => icons(true);
    a.onpause = () => icons(false);
    a.onended = () => { icons(false); if ($('rFill')) $('rFill').style.width = '0%'; };
    a.ontimeupdate = () => {
      if (!$('rFill')) return;
      $('rFill').style.width = Math.min(100, a.currentTime / dur() * 100) + '%';
      $('rTime').textContent = fmtT(a.currentTime) + ' / ' + fmtT(dur());
    };
    $('rPlay').onclick = () => {
      if (a.paused) { stopTTS(); a.play().catch(err => toast('Cannot play: ' + err.message)); }
      else a.pause();
    };
    $('rTrack').onclick = e => {
      const r = $('rTrack').getBoundingClientRect();
      a.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * dur();
    };
  }

  /* ── speaking score (local, no AI key needed) ── */
  function calcDayScore(topics) {
    const done = topics.filter(t => t.transcript);
    const durationSeconds = done.reduce((a, t) => a + (t.duration || 0), 0);
    const wordCount = done.reduce((a, t) => a + ((t.stats && t.stats.words) || 0), 0);
    if (durationSeconds < 30 || wordCount < 35) return null;

    const uniqueGrammarErrors = done.reduce((a, t) => a + ((t.mistakes && t.mistakes.length) || 0), 0);
    const fillerCount = done.reduce((a, t) => a + ((t.stats && t.stats.fillers) || 0), 0);
    const longPauseCount = done.reduce((a, t) => a + ((t.stats && t.stats.longPauses) || 0), 0);

    const eG = (uniqueGrammarErrors / wordCount) * 100;
    const sG = Math.max(0, 100 - eG * 8);

    const eF = (fillerCount / wordCount) * 100;
    const sF = Math.max(0, 100 - eF * 10);

    const eP = longPauseCount / (durationSeconds / 60);
    const sP = Math.max(0, 100 - eP * 12);

    const score = Math.round(0.50 * sG + 0.30 * sF + 0.20 * sP);
    const wpm = Math.round(done.reduce((a, t) => a + ((t.stats && t.stats.wpm) || 0), 0) / done.length);
    return { score, sG, sF, sP, wpm };
  }

  function scoreLabel(s) {
    if (s >= 85) return 'Crisp & Clear';
    if (s >= 72) return 'Solid Flow';
    if (s >= 58) return 'Building Rhythm';
    return 'Keep Practicing';
  }

  function scoreHint(info) {
    if (!info) return 'Speak at least 30s & 35 words for a score';
    const pace = info.wpm >= 105 ? 'Good pace' : 'Steady pace';
    const min = Math.min(info.sG, info.sF, info.sP);
    if (min >= 85) return `${pace}, clean delivery`;
    if (min === info.sG) return `${pace}, tighten grammar`;
    if (min === info.sF) return `${pace}, cut filler words`;
    return `${pace}, reduce long pauses`;
  }

  /* ── day feedback tab ── */
  async function fbHTML() {
    const done = R.topics.filter(t => t.transcript);
    const secs = R.topics.reduce((a, t) => a + (t.duration || 0), 0);
    const sum = k => done.reduce((a, t) => a + ((t.stats && t.stats[k]) || 0), 0);
    const wpm = done.length ? Math.round(sum('wpm') / done.length) : 0;

    const todayInfo = calcDayScore(R.topics);
    let prevScore = null;
    if (todayInfo) {
      const all = (await DB.allTopics()).filter(t => !t.skipped && (t.duration > 0 || t.transcript) && t.day < R.day);
      const byDay = {};
      all.forEach(t => (byDay[t.day] = byDay[t.day] || []).push(t));
      const prevDays = Object.keys(byDay).sort().reverse();
      for (const d of prevDays) {
        const info = calcDayScore(byDay[d]);
        if (info) { prevScore = info.score; break; }
      }
    }

    const scoreNum = todayInfo ? todayInfo.score : null;
    const deg = scoreNum !== null ? Math.round((scoreNum / 100) * 360) : 0;
    const deltaTxt = (scoreNum !== null && prevScore !== null)
      ? ` · ${(scoreNum - prevScore >= 0 ? '+' : '') + (scoreNum - prevScore)} vs yesterday`
      : '';
    const pillTxt = scoreNum !== null ? `${scoreLabel(scoreNum)}${deltaTxt}` : 'Insufficient data';

    let h = `<div class="fb-card score-card">
      <div class="score-top">
        <div class="score-ring" style="--deg:${deg}deg">
          <div class="score-ring-in">
            <span class="score-num">${scoreNum !== null ? scoreNum : '--'}</span>
            <span class="score-den">/100</span>
          </div>
        </div>
        <div class="score-meta">
          <div class="score-title">Speaking Score</div>
          <div class="score-pill${scoreNum === null ? ' muted-pill' : ''}">${esc(pillTxt)}</div>
          <div class="muted" style="margin-top:6px">${esc(scoreHint(todayInfo))}</div>
        </div>
      </div>
      <div class="score-div"></div>
      <div class="chips" style="margin:0"><span class="chip">${R.topics.length} topic${R.topics.length === 1 ? '' : 's'}</span>
      <span class="chip">${mins(secs)} min</span><span class="chip">${wpm} words/min</span>
      <span class="chip">${sum('fillers')} fillers</span><span class="chip">${sum('longPauses')} long pauses</span></div>
    </div>`;

    const fb = R.session && R.session.feedback;
    if (fb && fb.summary) {
      h += `<div class="fb-card"><h3>Overall</h3>${esc(fb.summary)}</div>`;
      if (Array.isArray(fb.improve) && fb.improve.length)
        h += `<div class="fb-card"><h3>Work on these</h3><ul>${fb.improve.map(i =>
          `<li><b>${esc(i.area || '')}</b>: ${esc(i.why || '')}<div class="muted">Fix: ${esc(i.fix || '')}</div></li>`).join('')}</ul></div>`;
      if (fb.exercise)
        h += `<div class="fb-card"><h3>Tomorrow's exercise</h3>${esc(fb.exercise)}</div>`;
    } else {
      h += `<div class="fb-card"><h3>AI Coach Summary</h3>${done.length
        ? (Settings.groqKey
            ? 'Not generated yet.<div class="r-actions"><button class="btn-mint small" data-act="fb">Generate feedback</button></div>'
            : 'Add your free Groq API key to generate the written AI summary.<div class="r-actions"><button class="btn-outline small" data-act="fb">Add API key</button></div>')
        : 'Record and transcribe at least one topic first.'}<div class="r-msg" id="rMsg"></div></div>`;
    }

    const rec = await Groq.topRecurring(5);
    if (rec.length)
      h += `<div class="fb-card"><h3>Your repeated mistakes (all time)</h3><ul>${rec.map(r =>
        `<li><b>${esc(r.type)}</b> · ${r.count} times<div class="muted">e.g. ${esc(r.example)}</div></li>`).join('')}</ul></div>`;
    return h;
  }

  /* ── render body ── */
  async function renderBody() {
    const tok = ++R.tok;
    stopAudio();
    const a = $('audioPlayer');
    a.onplay = a.onpause = a.onended = a.ontimeupdate = null;
    const body = $('resultsBody');
    if (!R.topics.length) { body.innerHTML = '<div class="empty">No topics for this day.</div>'; return; }
    if (R.tab === 'fb') {
      const h = await fbHTML();
      if (tok === R.tok) body.innerHTML = h;
      return;
    }
    const t = cur() || R.topics[0];
    body.innerHTML = topicHTML(t);
    renderFix(t);
    if (t.duration > 0) setupAudio(t, tok);
  }

  /* ── actions ── */
  async function transcribeFull(t) {
    const rec = await DB.getAudio(t.id);
    if (!rec || !rec.blob) throw new Error('Audio not found for this topic');
    const r = await Groq.transcribe(rec.blob, rec.mimeType || t.mimeType);
    t.transcript = r.text;
    t.stats = Groq.stats(r.text, t.duration, r.segments);
    await DB.put('topics', t);
    if (!r.text) throw new Error('No speech detected');
  }
  async function analyzeFull(t) {
    const a = await Groq.analyze(t.transcript, t.text);
    t.mistakes = a.mistakes;
    t.repeated = a.repeated;
    t.analyzed = true;
    t.error = '';
    await Groq.addMistakeCounts(a.mistakes);
    await DB.put('topics', t);
  }
  async function makeFeedback() {
    const items = R.topics.filter(t => t.transcript).map(t => ({
      text: t.text,
      stats: t.stats || { wpm: 0, fillers: 0, longPauses: 0 },
      mistakes: t.mistakes || [],
    }));
    const feedback = await Groq.dayFeedback(items);
    const s = R.session || {
      id: 'day-' + R.day, day: R.day,
      startedAt: R.topics[0].createdAt, endedAt: Date.now(),
      topicIds: R.topics.map(t => t.id),
    };
    s.feedback = feedback;
    await DB.put('sessions', s);
    R.session = s;
  }

  /* ── TTS playback (Orpheus, sentence-chunked) ── */
  const TTS = {
    playing: false, loading: false, idx: 0, total: 0,
    audio: new Audio(), url: null, ctrl: null, cache: new Map(), runId: 0,
  };

  function updateTTSUI(statusText) {
    const btn = $('ttsBtn'), txt = $('ttsBtnText'), st = $('ttsStatus');
    if (txt) txt.textContent = (TTS.playing || TTS.loading) ? 'Stop' : 'Listen';
    if (btn) btn.classList.toggle('btn-outline', TTS.playing || TTS.loading);
    if (btn) btn.classList.toggle('btn-mint', !(TTS.playing || TTS.loading));
    if (st && statusText !== undefined) st.textContent = statusText;
  }

  function stopTTS() {
    TTS.runId++;
    if (TTS.ctrl) { try { TTS.ctrl.abort(); } catch (_) {} TTS.ctrl = null; }
    TTS.audio.onended = TTS.audio.onerror = null;
    TTS.audio.pause();
    TTS.audio.removeAttribute('src');
    if (TTS.url) { URL.revokeObjectURL(TTS.url); TTS.url = null; }
    TTS.playing = false;
    TTS.loading = false;
    TTS.idx = 0;
    TTS.total = 0;
    updateTTSUI('');
  }

  async function playTTS(t) {
    if (TTS.playing || TTS.loading) { stopTTS(); return; }
    if (!t || !t.polished) return;

    const a = $('audioPlayer');
    if (a && !a.paused) a.pause();

    const chunks = Groq.chunkTTS(t.polished, 200);
    if (!chunks.length) return;

    const key = `${t.id}:${t.polished}`;
    if (!TTS.cache.has(key)) TTS.cache.set(key, new Array(chunks.length));
    const blobs = TTS.cache.get(key);

    const runId = ++TTS.runId;
    TTS.ctrl = new AbortController();
    TTS.loading = true;
    TTS.playing = false;
    TTS.total = chunks.length;
    const inflight = new Map();

    const getChunk = i => {
      if (blobs[i]) return Promise.resolve(blobs[i]);
      if (inflight.has(i)) return inflight.get(i);
      const p = Groq.tts(chunks[i], { signal: TTS.ctrl.signal }).then(b => {
        blobs[i] = b;
        inflight.delete(i);
        return b;
      });
      inflight.set(i, p);
      return p;
    };

    try {
      for (let i = 0; i < chunks.length; i++) {
        if (runId !== TTS.runId) return;
        TTS.idx = i + 1;
        if (!blobs[i]) {
          TTS.loading = true;
          updateTTSUI(`Loading part ${i + 1} of ${chunks.length}…`);
        }
        const blob = await getChunk(i);
        if (runId !== TTS.runId) return;

        // Prefetch next chunk while this one plays
        if (i + 1 < chunks.length && !blobs[i + 1]) {
          getChunk(i + 1).catch(() => {});
        }

        TTS.loading = false;
        TTS.playing = true;
        updateTTSUI(`Playing ${i + 1} of ${chunks.length}`);

        if (TTS.url) URL.revokeObjectURL(TTS.url);
        TTS.url = URL.createObjectURL(blob);
        TTS.audio.src = TTS.url;

        await new Promise((res, rej) => {
          TTS.audio.onended = res;
          TTS.audio.onerror = () => rej(new Error('Could not play audio'));
          TTS.audio.play().catch(rej);
        });
      }
      if (runId === TTS.runId) stopTTS();
    } catch (err) {
      if (runId !== TTS.runId || err.name === 'AbortError') return;
      stopTTS();
      if ($('ttsStatus')) $('ttsStatus').textContent = err.message;
      if (err.needKey && typeof openKeyModal === 'function') openKeyModal(err.message);
      else toast(err.message);
    }
  }

  async function deleteTopic(t) {
    if (!t || !confirm('Delete this topic and its recording?')) return;
    stopAudio();
    await DB.remove('topics', t.id);
    await DB.remove('audio', t.id);
    if (R.session) {
      R.session.topicIds = (R.session.topicIds || []).filter(id => id !== t.id);
      if (R.session.topicIds.length) await DB.put('sessions', R.session);
      else await DB.remove('sessions', R.session.id);
    }
    await load();
    toast('Topic deleted');
    if (!R.topics.length) {
      goHome();
      return;
    }
    R.tab = Math.min(typeof R.tab === 'number' ? R.tab : 0, R.topics.length - 1);
    R.fix = -1;
    render();
  }

  $('resultsBody').addEventListener('click', async e => {
    const fBtn = e.target.closest('[data-fix]');
    if (fBtn) {
      const t = cur();
      const len = (t && t.mistakes && t.mistakes.length) || 0;
      const act = fBtn.dataset.fix;
      if (act === 'close') { R.fix = -1; renderFix(t); }
      else if (act === 'prev' && len) { R.fix = (R.fix - 1 + len) % len; renderFix(t, true); }
      else if (act === 'next' && len) { R.fix = (R.fix + 1) % len; renderFix(t, true); }
      return;
    }
    const mk = e.target.closest('.mk-err');
    if (mk) {
      const i = +mk.dataset.i;
      R.fix = R.fix === i ? -1 : i;
      renderFix(cur());
      return;
    }
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act, t = cur();
    if (act === 'tts') { playTTS(t); return; }
    if (act === 'delete') { await deleteTopic(t); return; }
    b.disabled = true;
    const msg = $('rMsg');
    if (msg) { msg.style.color = 'var(--mint)'; msg.textContent = 'Working…'; }
    let err = '';
    try {
      if (act === 'process') { await transcribeFull(t); await analyzeFull(t); }
      else if (act === 'analyze') await analyzeFull(t);
      else if (act === 'polish') { stopTTS(); t.polished = await Groq.polish(t.transcript); await DB.put('topics', t); }
      else if (act === 'fb') await makeFeedback();
    } catch (ex) {
      err = ex.message;
      if (ex.needKey && typeof openKeyModal === 'function') openKeyModal(ex.message);
    }
    await renderBody();
    if (err && $('rMsg')) { $('rMsg').style.color = ''; $('rMsg').textContent = err; }
  });

  return { openDay, stopTTS, calcDayScore };
})();