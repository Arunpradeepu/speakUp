'use strict';
/* ═══════════════════════════════════════════
   SESSION — generate, record, pause, finish,
   next topic, end for today
═══════════════════════════════════════════ */
const Session = (() => {
  const S = {
    day: '', order: 0, topic: null, mode: 'ai',
    stream: null, rec: null, chunks: [], mime: '',
    secs: 0, timer: null,
    busy: false, pending: [], wake: null, vocabBusy: false,
    audioCtx: null, analyser: null, waveRaf: 0, waveLevel: 0,
    funData: null, funUrl: null, funFix: -1,
  };
  const MIMES = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/ogg'];
  const state = () => $('sessionScreen').dataset.state;
  const isLive = () => state() === 'recording' || state() === 'paused';

  /* ── UI state ── */
  function setState(st) {
    $('sessionScreen').dataset.state = st;
    $('finishBtn').disabled = !(st === 'recording' || st === 'paused');
    $('nextBtn').disabled = !(st === 'finished' || st === 'ready') || S.busy || (S.mode === 'self' && st === 'ready');
    $('nextBtn').classList.toggle('glow', st === 'finished' && !S.busy);
    $('pauseBtn').textContent = st === 'paused' ? 'Resume' : 'Pause';
    $('modeToggle').classList.toggle('locked', isLive() || S.busy);
  }
  function setModeUI(mode) {
    S.mode = mode;
    $('sessionScreen').dataset.mode = mode;
    document.querySelectorAll('#modeToggle .mode-btn').forEach(b =>
      b.classList.toggle('active', b.dataset.mode === mode));
  }
  function resetSelfReady() {
    S.topic = null;
    S.secs = 0;
    $('timerText').textContent = '00:00';
    $('selfTopicInput').value = '';
    $('topicCounter').textContent = `Topic ${S.order + 1} today`;
    $('sessionStatus').textContent = 'Offline mode · type a topic or start right away';
    setState('ready');
  }
  function setBusy(b) {
    S.busy = b;
    $('generateBtn').disabled = b;
    $('generateBtn').textContent = b ? 'Generating…' : (S.mode === 'fun' ? 'Start a story' : 'Generate topic');
    $('nextBtn').textContent = b ? 'Generating…' : (S.mode === 'fun' ? 'New story' : 'Next topic');
    $('endBtn').disabled = b;
    setState(state());
  }

  function clearFun() {
    if (S.funUrl) { URL.revokeObjectURL(S.funUrl); S.funUrl = null; }
    S.funData = null;
    S.funFix = -1;
    const box = $('funReview');
    if (box) box.innerHTML = '';
    stopAudio();
  }

  /* ── open ── */
  async function open() {
    S.day = DB.dayKey();
    S.order = (await DB.topicsForDay(S.day)).length;
    S.topic = null;
    S.secs = 0;
    $('timerText').textContent = '00:00';
    $('topicText').textContent = 'Tap the button below and a fresh topic appears here.';
    $('selfTopicInput').value = '';
    $('topicCounter').textContent = `Topic ${S.order + 1} today`;
    $('endBtn').textContent = 'End for today';
    const tc = Settings.topicPrefs.length;
    if ($('sessionTopicsDesc')) $('sessionTopicsDesc').textContent = `${tc} active topic${tc === 1 ? '' : 's'}`;
    clearFun();
    setModeUI('ai');
    setBusy(false);
    setState('idle');
    renderFrameworks();
    renderSessionWords();
    showScreen('sessionScreen');
  }

  async function switchMode(mode) {
    if (mode === S.mode || isLive() || S.busy) return;
    if (S.mode === 'ai') await dropReady(true);
    if (S.mode === 'fun') clearFun();
    setModeUI(mode);
    setBusy(false);
    if (mode === 'self') {
      resetSelfReady();
    } else if (mode === 'fun') {
      S.topic = null;
      S.secs = 0;
      $('timerText').textContent = '00:00';
      $('topicText').textContent = 'Tap below for a story opening, then complete the story your way!';
      $('topicCounter').textContent = 'Fun story';
      $('sessionStatus').textContent = '';
      setState('idle');
    } else {
      S.topic = null;
      S.secs = 0;
      $('timerText').textContent = '00:00';
      $('topicText').textContent = 'Tap the button below and a fresh topic appears here.';
      $('topicCounter').textContent = `Topic ${S.order + 1} today`;
      $('sessionStatus').textContent = '';
      setState('idle');
    }
  }

  /* ── mic / wake lock ── */
  async function getMic() {
    if (S.stream && S.stream.getTracks().some(t => t.readyState === 'live')) return;
    S.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  }
  function stopWaves() {
    if (S.waveRaf) { cancelAnimationFrame(S.waveRaf); S.waveRaf = 0; }
    if (S.audioCtx) { try { S.audioCtx.close(); } catch (_) {} S.audioCtx = null; S.analyser = null; }
    const cv = $('waveCanvas');
    if (cv) { const ctx = cv.getContext('2d'); ctx && ctx.clearRect(0, 0, cv.width, cv.height); }
  }

  function startWaves() {
    stopWaves();
    const cv = $('waveCanvas');
    if (!cv || !S.stream) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) {
      try {
        S.audioCtx = new AC();
        const src = S.audioCtx.createMediaStreamSource(S.stream);
        S.analyser = S.audioCtx.createAnalyser();
        S.analyser.fftSize = 128;
        src.connect(S.analyser);
      } catch (_) {}
    }
    const ctx = cv.getContext('2d');
    const data = S.analyser ? new Uint8Array(S.analyser.frequencyBinCount) : null;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const size = 300;
    cv.width = size * dpr;
    cv.height = size * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    let phase = 0;
    const draw = () => {
      S.waveRaf = requestAnimationFrame(draw);
      if (!isLive()) return;
      let target = 0.08;
      if (state() === 'recording' && S.analyser && data) {
        S.analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) {
          const v = (data[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / data.length);
        target = Math.min(1, Math.max(0.12, rms * 5.5));
      } else if (state() === 'paused') {
        target = 0.04;
      }
      S.waveLevel += (target - S.waveLevel) * 0.16;
      phase += state() === 'recording' ? (0.018 + S.waveLevel * 0.025) : 0.005;

      ctx.clearRect(0, 0, size, size);
      const cx = size / 2, cy = size / 2;
      const baseR = 76 + S.waveLevel * 14;

      for (let ring = 0; ring < 5; ring++) {
        const grad = ctx.createLinearGradient(0, 0, size, size);
        grad.addColorStop(0, `rgba(255, 115, 168, ${0.44 - ring * 0.06})`);
        grad.addColorStop(0.5, `rgba(255, 59, 130, ${0.38 - ring * 0.05})`);
        grad.addColorStop(1, `rgba(157, 124, 244, ${0.4 - ring * 0.06})`);

        ctx.beginPath();
        const pts = 90;
        const lobes = 5 + (ring % 2);
        const amp = (5 + ring * 2.5) * (0.45 + S.waveLevel * 1.35);
        const rot = phase * (ring % 2 === 0 ? 1 : -0.8) + ring * 0.9;

        for (let i = 0; i <= pts; i++) {
          const a = (i / pts) * Math.PI * 2;
          const wobble = Math.sin(a * lobes + rot) * amp + Math.cos(a * (lobes - 2) - rot * 1.3) * (amp * 0.45);
          const r = baseR + ring * 9 + wobble;
          const x = cx + Math.cos(a) * r;
          const y = cy + Math.sin(a) * r;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.strokeStyle = grad;
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }
    };
    draw();
  }

  function stopStream() {
    stopWaves();
    try { S.stream && S.stream.getTracks().forEach(t => t.stop()); } catch (_) {}
    S.stream = null;
  }
  async function lockOn() {
    try { if ('wakeLock' in navigator) S.wake = await navigator.wakeLock.request('screen'); } catch (_) {}
  }
  function lockOff() {
    try { S.wake && S.wake.release(); } catch (_) {}
    S.wake = null;
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && S.rec && S.rec.state === 'recording' && !S.wake) lockOn();
  });
  window.addEventListener('beforeunload', e => {
    if (isLive()) { e.preventDefault(); e.returnValue = ''; }
  });

  /* ── vocabulary (background) & session hints ── */
  const FRAMEWORKS = {
    prep: [
      ['Point', 'State your clear opinion or main answer in 1 sentence.'],
      ['Reason', 'Explain why you think that (1–2 key reasons).'],
      ['Example', 'Give a concrete story, observation, or real-life case.'],
      ['Point', 'Wrap up by restating your main takeaway.'],
    ],
    ppf: [
      ['Past', 'How this used to work or how you viewed it before.'],
      ['Present', 'What is happening right now and why it matters.'],
      ['Future', 'Where it is heading or what you expect next.'],
    ],
    pcf: [
      ['Problem', 'Describe the core issue clearly and simply.'],
      ['Cause', 'Explain why this problem happens in the first place.'],
      ['Fix', 'Suggest one or two practical ways to improve it.'],
    ],
    star: [
      ['Situation', 'Set the scene briefly (where, when, context).'],
      ['Task', 'What needed to be done or solved.'],
      ['Action', 'What you (or someone) actually did.'],
      ['Result', 'What happened in the end and what was learned.'],
    ],
  };
  let curFw = 'prep';
  let todayWords = [];
  let enrichBusy = false;

  function renderFrameworks() {
    document.querySelectorAll('#fwTabs .fw-tab').forEach(b =>
      b.classList.toggle('active', b.dataset.fw === curFw));
    $('fwSteps').innerHTML = (FRAMEWORKS[curFw] || []).map(([k, v]) =>
      `<li><b>${esc(k)}:</b> ${esc(v)}</li>`).join('');
  }

  async function renderSessionWords() {
    const rec = await DB.get('vocab', S.day);
    const btn = $('sessionWordsToggle');
    if (!rec || !Array.isArray(rec.words) || !rec.words.length) {
      btn.style.display = 'none';
      $('sessionWordsBody').classList.add('hidden');
      btn.classList.remove('active');
      return;
    }
    todayWords = rec.words.map(w => typeof w === 'string'
      ? { word: w, meaning: '', example: '' }
      : { word: w.word || '', meaning: w.meaning || '', example: w.example || '' }).filter(w => w.word);
    btn.style.display = '';
    $('sessionWordChips').innerHTML = todayWords.map((w, i) =>
      `<span class="word-chip" data-wi="${i}">${esc(w.word)}</span>`).join('');
    $('sessionWordDetail').innerHTML = 'Tap a word to see its meaning &amp; example.';

    if (todayWords.some(w => !w.meaning) && Settings.groqKey && !enrichBusy) {
      enrichBusy = true;
      Groq.defineVocab(todayWords).then(async enriched => {
        if (enriched.some(e => e.meaning)) {
          await DB.put('vocab', { day: S.day, words: enriched });
          todayWords = enriched;
          const sel = document.querySelector('#sessionWordChips .word-chip.selected');
          if (sel) sel.click();
        }
      }).catch(() => {}).finally(() => { enrichBusy = false; });
    }
  }

  async function ensureVocab() {
    if (S.vocabBusy) return;
    S.vocabBusy = true;
    try {
      if (await DB.get('vocab', S.day)) { await renderSessionWords(); return; }
      const words = await Groq.generateVocab();
      await DB.put('vocab', { day: S.day, words });
      await renderSessionWords();
    } catch (err) {
      console.warn('Vocabulary failed:', err.message);
    } finally { S.vocabBusy = false; }
  }

  async function dropReady(keepMic) {
    if (state() !== 'ready' || !S.topic) return;
    if (!S.topic.fun) {
      S.topic.skipped = true;
      await DB.put('topics', S.topic);
      S.order--;
    }
    S.topic = null;
    if (!keepMic) stopStream();
  }

  /* ── start a topic (Generate topic / Next topic) ── */
  async function begin() {
    if (S.busy) return;
    if (S.mode === 'self') {
      resetSelfReady();
      return;
    }
    if (S.mode === 'fun') {
      clearFun();
      setBusy(true);
      try {
        const story = await Groq.generateStory();
        S.topic = { text: story, fun: true };
        $('topicText').textContent = story;
        $('topicCounter').textContent = 'Fun story';
      } catch (err) {
        if (err.needKey && typeof openKeyModal === 'function') openKeyModal(err.message);
        else toast(err.message);
        return setBusy(false);
      }
      $('timerText').textContent = '00:00';
      $('sessionStatus').textContent = 'Read the opening, then continue the story!';
      setBusy(false);
      setState('ready');
      return;
    }
    await dropReady();
    setBusy(true);
    try {
      if (Settings.groqKey) ensureVocab();
      const t = await Groq.generateTopic();
      S.order++;
      S.topic = {
        id: 't' + Date.now(), sessionId: 'day-' + S.day, day: S.day, order: S.order,
        text: t.text, domain: t.domain, createdAt: Date.now(),
        duration: 0, mimeType: '', transcript: '', polished: '', mistakes: [], analyzed: false,
      };
      await DB.put('topics', S.topic);   // saved now, so it can never repeat
      $('topicText').textContent = t.text;
      $('topicCounter').textContent = `Topic ${S.order} today`;
    } catch (err) {
      stopStream();
      if (err.needKey && typeof openKeyModal === 'function') openKeyModal(err.message);
      else toast(err.message);
      return setBusy(false);
    }
    $('timerText').textContent = '00:00';
    const left = Math.max(0, Settings.trialLimit - Settings.trialUsed);
    $('sessionStatus').textContent = Settings.groqKey
      ? 'Take a moment to think, then start'
      : `Free trial · ${left} topic${left === 1 ? '' : 's'} left after this`;
    setBusy(false);
    setState('ready');
  }

  /* ── recording ── */
  function tick() {
    S.secs++;
    $('timerText').textContent = fmtT(S.secs);
  }
  async function startRecording() {
    if (state() !== 'ready') return;
    try { await getMic(); } catch (_) { return toast('Microphone access denied'); }
    if (S.mode === 'self' && !S.topic) {
      const custom = $('selfTopicInput').value.trim() || 'Free speaking';
      S.order++;
      S.topic = {
        id: 't' + Date.now(), sessionId: 'day-' + S.day, day: S.day, order: S.order,
        text: custom, domain: 'self', selfMode: true, createdAt: Date.now(),
        duration: 0, mimeType: '', transcript: '', polished: '', mistakes: [], analyzed: false,
      };
      $('topicText').textContent = custom;
      $('topicCounter').textContent = `Topic ${S.order} today`;
    }
    const pick = MIMES.find(m => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || '';
    S.rec = new MediaRecorder(S.stream, pick ? { mimeType: pick } : {});
    S.mime = S.rec.mimeType || pick || 'audio/webm';
    S.chunks = [];
    S.secs = 0;
    S.rec.ondataavailable = e => { if (e.data && e.data.size) S.chunks.push(e.data); };
    S.rec.start(250);
    $('timerText').textContent = '00:00';
    clearInterval(S.timer);
    S.timer = setInterval(tick, 1000);
    setState('recording');
    startWaves();
    lockOn();
  }
  function togglePause() {
    if (!S.rec) return;
    if (state() === 'recording') {
      S.rec.pause();
      clearInterval(S.timer);
      setState('paused');
    } else if (state() === 'paused') {
      S.rec.resume();
      S.timer = setInterval(tick, 1000);
      setState('recording');
    }
  }

  /* ── finish ── */
  function finish() {
    return new Promise(resolve => {
      if (!S.rec || S.rec.state === 'inactive') return resolve();
      clearInterval(S.timer);
      S.rec.onstop = async () => {
        stopStream();
        lockOff();
        const t = S.topic;
        const blob = new Blob(S.chunks, { type: S.mime });
        S.chunks = [];
        t.duration = S.secs;
        t.mimeType = S.mime;
        if (blob.size < 1000) {
          if (S.mode === 'fun') {
            $('sessionStatus').textContent = 'Nothing was recorded';
            setState('ready');
            return resolve();
          }
          t.duration = 0;
          t.skipped = true;
          await DB.put('topics', t);
          $('sessionStatus').textContent = 'Nothing was recorded';
          setState('finished');
          return resolve();
        }
        t.duration = Math.max(1, S.secs);
        if (S.mode === 'fun') {
          S.funData = {
            text: t.text, blob, mimeType: S.mime, duration: t.duration,
            transcript: '', stats: null, mistakes: [], polished: '', analyzed: false, error: '',
          };
          setState('finished');
          renderFunReview();
          processFun(S.funData);
          return resolve();
        }
        try {
          await DB.saveAudio(t.id, blob, S.mime);
          await DB.put('topics', t);
        } catch (_) { toast('Could not save the audio'); }
        if (S.mode === 'self' || t.selfMode) {
          $('sessionStatus').textContent = 'Saved offline';
          setState('finished');
          return resolve();
        }
        $('sessionStatus').textContent = 'Saved · transcribing…';
        setState('finished');
        S.pending.push(process(t, blob));
        resolve();
      };
      S.rec.stop();
    });
  }

  /* ── background: transcript, stats, mistakes ── */
  async function process(t, blob) {
    const say = m => { if (S.topic && S.topic.id === t.id) $('sessionStatus').textContent = m; };
    try {
      const r = await Groq.transcribe(blob, t.mimeType);
      t.transcript = r.text;
      t.stats = Groq.stats(r.text, t.duration, r.segments);
      await DB.put('topics', t);
      if (!r.text) return say('No speech detected');
      say('Transcript ready · checking mistakes…');
      const a = await Groq.analyze(r.text, t.text);
      t.mistakes = a.mistakes;
      t.repeated = a.repeated;
      t.analyzed = true;
      t.error = '';
      await Groq.addMistakeCounts(a.mistakes);
      await DB.put('topics', t);
      say('Transcript ready');
    } catch (err) {
      t.error = err.message;
      await DB.put('topics', t).catch(() => {});
      say(err.message);
      toast(err.message);
    }
  }

  /* ── end for today ── */
  async function end() {
    if (S.busy) return;
    await dropReady();
    if (isLive()) {
      if (!confirm('Save this recording and end for today?')) return;
      await finish();
    }
    const today = await DB.topicsForDay(S.day);
    if (!today.length) { toast('No topics yet'); return goHome(); }

    setBusy(true);
    $('endBtn').textContent = 'Preparing your results…';
    try {
      await Promise.all(S.pending);
      S.pending = [];
      const all = await DB.topicsForDay(S.day);
      const items = all.filter(t => t.transcript).map(t => ({
        text: t.text,
        stats: t.stats || { wpm: 0, fillers: 0, longPauses: 0 },
        mistakes: t.mistakes || [],
      }));
      const prev = await DB.get('sessions', 'day-' + S.day);
      let feedback = null;
      if (S.mode === 'ai' && items.length && Settings.groqKey) {
        try { feedback = await Groq.dayFeedback(items); }
        catch (err) { toast(err.message); }
      }
      await DB.put('sessions', {
        id: 'day-' + S.day, day: S.day,
        startedAt: prev ? prev.startedAt : all[0].createdAt,
        endedAt: Date.now(),
        topicIds: all.map(t => t.id),
        feedback: feedback || (prev && prev.feedback) || null,
      });
      if (typeof Backup !== 'undefined') { try { await Backup.auto(); } catch (e) { console.warn(e); } }
      if (typeof Leaderboard !== 'undefined') { Leaderboard.sync(true).catch(() => {}); }
    } finally {
      setBusy(false);
      $('endBtn').textContent = 'End for today';
    }
    lockOff();
    if (typeof Results !== 'undefined') Results.openDay(S.day);
    else { toast('Saved. Results screen comes in chunk 6'); goHome(); }
  }

  /* ── fun mode in-memory review (not saved to DB) ── */
  function funMarkedHTML(f) {
    const text = f.transcript || '';
    const low = text.toLowerCase();
    const found = [];
    (f.mistakes || []).forEach((m, i) => {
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
    list.sort((x, y) => x.a - y.a);
    let html = '', pos = 0;
    list.forEach(r => {
      html += esc(text.slice(pos, r.a));
      const s = esc(text.slice(r.a, r.b));
      html += r.kind === 'err'
        ? `<span class="mk-err" data-fi="${r.i}">${s}</span>`
        : `<span class="mk-fill">${s}</span>`;
      pos = r.b;
    });
    return html + esc(text.slice(pos));
  }

  function renderFunFix(f, scrollToMark = false) {
    const box = $('fFix');
    if (!box) return;
    const list = (f && f.mistakes) || [];
    const m = list[S.funFix];
    document.querySelectorAll('#funReview .mk-err').forEach(el =>
      el.classList.toggle('active', +el.dataset.fi === S.funFix));
    if (!m) { box.innerHTML = ''; return; }
    if (scrollToMark) {
      const target = document.querySelector(`#funReview .mk-err[data-fi="${S.funFix}"]`);
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    box.innerHTML = `<div class="fix-box">
      <div class="fix-head">
        <span class="fix-meta">${S.funFix + 1} of ${list.length}${m.type ? ` · ${esc(m.type)}` : ''}</span>
        <div class="fix-nav">
          ${list.length > 1 ? '<button type="button" class="fix-btn" data-ffix="prev" aria-label="Previous mistake">‹</button><button type="button" class="fix-btn" data-ffix="next" aria-label="Next mistake">›</button>' : ''}
          <button type="button" class="fix-btn" data-ffix="close" aria-label="Close">✕</button>
        </div>
      </div>
      <div><s>${esc(m.phrase)}</s> → <b>${esc(m.correction)}</b></div>
      <div class="muted" style="margin-top:4px;line-height:1.5">${esc(m.reason)}</div>
    </div>`;
  }

  function renderFunReview() {
    const f = S.funData;
    const box = $('funReview');
    if (!f || !box) return;
    let h = `<div class="res-card">
      <div class="player" id="fPlayer">
        <button class="play-btn" id="fPlay" aria-label="Play">
          <svg id="fPlayIc" width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4l13 8-13 8z"/></svg>
          <svg id="fPauseIc" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" style="display:none"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>
        </button>
        <div class="p-track" id="fTrack"><div class="p-fill" id="fFill"></div></div>
        <span class="muted" id="fTime">${fmtT(f.duration)}</span>
      </div>`;
    if (!f.transcript) {
      h += `<div class="muted" style="margin-top:16px">${esc(f.error || 'Transcribing your story…')}</div>`;
    } else {
      if (f.stats) {
        h += `<div class="chips"><span class="chip">${f.stats.wpm} words/min</span>
          <span class="chip">${f.stats.fillers} fillers</span><span class="chip">${f.stats.longPauses} long pauses</span></div>`;
      }
      h += `<div class="muted label" style="margin:16px 0 8px">YOUR STORY (NOT SAVED)</div>
        <div class="transcript">${funMarkedHTML(f)}</div>
        <div id="fFix" class="fix-sticky"></div>
        <div class="r-actions">
          <button class="btn-outline small" id="fPolishBtn">${f.polished ? 'Polish again' : 'AI Polish'}</button>
        </div>`;
      if (f.polished) {
        h += `<div class="polish-box"><div class="muted label" style="margin-bottom:8px">POLISHED VERSION</div>${esc(f.polished)}</div>`;
      }
    }
    h += `<div class="r-msg" id="fMsg"></div></div>`;
    box.innerHTML = h;
    renderFunFix(f);

    const a = $('audioPlayer');
    if (S.funUrl) URL.revokeObjectURL(S.funUrl);
    S.funUrl = URL.createObjectURL(f.blob);
    a.src = S.funUrl;
    const dur = () => (isFinite(a.duration) && a.duration > 0) ? a.duration : (f.duration || 1);
    const icons = playing => {
      const p = $('fPlayIc'), q = $('fPauseIc');
      if (p && q) { p.style.display = playing ? 'none' : ''; q.style.display = playing ? '' : 'none'; }
    };
    a.onplay = () => icons(true);
    a.onpause = () => icons(false);
    a.onended = () => { icons(false); if ($('fFill')) $('fFill').style.width = '0%'; };
    a.ontimeupdate = () => {
      if (!$('fFill')) return;
      $('fFill').style.width = Math.min(100, a.currentTime / dur() * 100) + '%';
      $('fTime').textContent = fmtT(a.currentTime) + ' / ' + fmtT(dur());
    };
    $('fPlay').onclick = () => {
      if (a.paused) a.play().catch(err => toast('Cannot play: ' + err.message));
      else a.pause();
    };
    $('fTrack').onclick = e => {
      const r = $('fTrack').getBoundingClientRect();
      a.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * dur();
    };
  }

  async function processFun(f) {
    try {
      const r = await Groq.transcribe(f.blob, f.mimeType);
      if (S.funData !== f) return;
      f.transcript = r.text;
      f.stats = Groq.stats(r.text, f.duration, r.segments);
      renderFunReview();
      if (!r.text) { f.error = 'No speech detected'; renderFunReview(); return; }
      const a = await Groq.analyze(r.text, f.text);
      if (S.funData !== f) return;
      f.mistakes = a.mistakes;
      f.analyzed = true;
      renderFunReview();
    } catch (err) {
      if (S.funData !== f) return;
      f.error = err.message;
      renderFunReview();
    }
  }

  $('funReview').addEventListener('click', async e => {
    const fBtn = e.target.closest('[data-ffix]');
    if (fBtn && S.funData) {
      const len = (S.funData.mistakes && S.funData.mistakes.length) || 0;
      const act = fBtn.dataset.ffix;
      if (act === 'close') { S.funFix = -1; renderFunFix(S.funData); }
      else if (act === 'prev' && len) { S.funFix = (S.funFix - 1 + len) % len; renderFunFix(S.funData, true); }
      else if (act === 'next' && len) { S.funFix = (S.funFix + 1) % len; renderFunFix(S.funData, true); }
      return;
    }
    const mk = e.target.closest('[data-fi]');
    if (mk && S.funData) {
      const i = +mk.dataset.fi;
      S.funFix = S.funFix === i ? -1 : i;
      renderFunFix(S.funData);
      return;
    }
    if (e.target.id === 'fPolishBtn' && S.funData && S.funData.transcript) {
      const b = e.target;
      b.disabled = true;
      if ($('fMsg')) { $('fMsg').style.color = 'var(--mint)'; $('fMsg').textContent = 'Polishing…'; }
      try {
        S.funData.polished = await Groq.polish(S.funData.transcript);
        renderFunReview();
      } catch (err) {
        b.disabled = false;
        if ($('fMsg')) { $('fMsg').style.color = ''; $('fMsg').textContent = err.message; }
      }
    }
  });

  /* ── back ── */
  async function back() {
    if (S.busy) return;
    await dropReady();
    if (isLive()) {
      if (S.mode === 'fun') {
        if (!confirm('Leave and discard this story recording?')) return;
        clearInterval(S.timer);
        if (S.rec && S.rec.state !== 'inactive') {
          S.rec.onstop = null;
          try { S.rec.stop(); } catch (_) {}
        }
        stopStream();
        lockOff();
        clearFun();
        goHome();
        return;
      }
      if (!confirm('Save this recording and leave?')) return;
      await finish();
    }
    clearFun();
    goHome();
  }

  function release() {
    if (!isLive()) { stopStream(); lockOff(); }
  }

  $('generateBtn').addEventListener('click', begin);
  $('startBtn').addEventListener('click', startRecording); 
  $('nextBtn').addEventListener('click', begin);
  $('pauseBtn').addEventListener('click', togglePause);
  $('finishBtn').addEventListener('click', finish);
  $('endBtn').addEventListener('click', end);
  $('sessionBack').addEventListener('click', back);
  $('modeToggle').addEventListener('click', e => {
    const b = e.target.closest('.mode-btn');
    if (b) switchMode(b.dataset.mode);
  });
  $('sessionTopicsBtn').addEventListener('click', () => {
    if (typeof openTopics === 'function') openTopics('session');
  });
  function toggleHint(which) {
    const wordsOpen = which === 'words' && $('sessionWordsBody').classList.contains('hidden');
    const fwOpen = which === 'fw' && $('frameworkBody').classList.contains('hidden');
    $('sessionWordsBody').classList.toggle('hidden', !wordsOpen);
    $('sessionWordsToggle').classList.toggle('active', wordsOpen);
    $('frameworkBody').classList.toggle('hidden', !fwOpen);
    $('frameworkToggle').classList.toggle('active', fwOpen);
  }
  $('sessionWordsToggle').addEventListener('click', () => toggleHint('words'));
  $('frameworkToggle').addEventListener('click', () => toggleHint('fw'));
  $('sessionWordChips').addEventListener('click', e => {
    const chip = e.target.closest('[data-wi]');
    if (!chip) return;
    const w = todayWords[+chip.dataset.wi];
    if (!w) return;
    document.querySelectorAll('#sessionWordChips .word-chip').forEach(c =>
      c.classList.toggle('selected', c === chip));
    $('sessionWordDetail').innerHTML = w.meaning
      ? `<b>${esc(w.word)}</b>: ${esc(w.meaning)}${w.example ? `<div class="muted" style="margin-top:2px">"${esc(w.example)}"</div>` : ''}`
      : enrichBusy
        ? `<b>${esc(w.word)}</b>: Loading meaning…`
        : `<b>${esc(w.word)}</b>: Try using this word naturally in your answer.`;
  });
  $('fwTabs').addEventListener('click', e => {
    const b = e.target.closest('.fw-tab');
    if (!b) return;
    curFw = b.dataset.fw;
    renderFrameworks();
  });

  return { open, release };
})();


// begin()