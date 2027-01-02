'use strict';
/* ═══════════════════════════════════════════
   GROQ — transcribe, topics, vocab, analysis
   Models always come from Settings.
═══════════════════════════════════════════ */
const Groq = (() => {
  const BASE = 'https://api.groq.com/openai/v1';

  /* ── low level ── */
  function needKey(allowTrial = false, inclusive = false) {
    if (Settings.groqKey) return false; // false = use user's own key
    const ok = inclusive
      ? Settings.trialUsed <= Settings.trialLimit
      : Settings.trialUsed < Settings.trialLimit;
    if (allowTrial && ok) return true; // true = use /api/groq trial proxy
    const msg = Settings.trialUsed >= Settings.trialLimit
      ? `You've used all ${Settings.trialLimit} free trial topics. Add your free Groq API key (at console.groq.com) to continue.`
      : 'Add your free Groq API key (at console.groq.com) to unlock feedback, polish, and TTS.';
    const err = new Error(msg);
    err.needKey = true;
    throw err;
  }
  function mimeToExt(m) {
    if (!m) return 'webm';
    if (m.includes('mp4')) return 'm4a';
    if (m.includes('ogg')) return 'ogg';
    return 'webm';
  }
  async function post(path, init, ms = 60000, extSignal = null, useTrial = false) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms);
    const onAbort = () => ctrl.abort();
    if (extSignal) {
      if (extSignal.aborted) ctrl.abort();
      else extSignal.addEventListener('abort', onAbort, { once: true });
    }
    const url = useTrial ? `/api/groq?path=${encodeURIComponent(path)}` : (BASE + path);
    const reqInit = { ...init, signal: ctrl.signal };
    if (useTrial && reqInit.headers) {
      const h = { ...reqInit.headers };
      delete h.Authorization;
      reqInit.headers = h;
    }
    try {
      return await fetch(url, reqInit);
    } catch (err) {
      if (extSignal && extSignal.aborted) throw err;
      if (err.name === 'AbortError') throw new Error('Request timed out');
      throw new Error('Network error. Check your internet');
    } finally {
      clearTimeout(timer);
      if (extSignal) extSignal.removeEventListener('abort', onAbort);
    }
  }
  async function failMsg(r, model) {
    const txt = await r.text().catch(() => '');
    if (r.status === 401) return 'Groq key was rejected. Check it in Settings';
    if (r.status === 429) return 'Groq rate limit reached. Wait a minute and try again';
    if (/terms/i.test(txt) && (r.status === 400 || r.status === 403))
      return `Accept the terms for "${model}" at console.groq.com first`;
    if (/model/i.test(txt) && (r.status === 400 || r.status === 404))
      return `Model "${model}" is not available. Pick another in Settings`;
    return `Groq ${r.status}: ${txt.slice(0, 160)}`;
  }
    function parseJSON(txt) {
    const clean = String(txt || '').replace(/```json|```/g, '')
      .replace(/\s*\n\s*/g, ' ').trim();   // line breaks inside strings break JSON
    try { return JSON.parse(clean); } catch (_) {}
    const m = clean.match(/\{[\s\S]*\}/);
    if (m) { try { return JSON.parse(m[0]); } catch (_) {} }
    throw new Error('The AI reply was not readable. Try again');
  }

  /* ── chat ── */
  async function chat(messages, { json = false, temperature = 0.7, max = 1500, trial = false, trialInclusive = false } = {}) {
    const useTrial = needKey(trial, trialInclusive);
    const model = Settings.llmModel;
    const body = { model, messages, temperature, max_tokens: max };
    const noJson = new Set(JSON.parse(localStorage.getItem('vd_nojson') || '[]'));
    if (json && !noJson.has(model)) body.response_format = { type: 'json_object' };
    const send = () => post('/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${Settings.groqKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }, 60000, null, useTrial);
    let r = await send();
    if (!r.ok && json && r.status === 400 && body.response_format) {   // some models lack JSON mode
      delete body.response_format;
      r = await send();
      if (r.ok) {
        noJson.add(model);
        localStorage.setItem('vd_nojson', JSON.stringify([...noJson]));
      }
    }
    if (!r.ok) throw new Error(await failMsg(r, model));
    const d = await r.json();
    let out = (d.choices?.[0]?.message?.content || '').trim();
    out = out.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
    if (!json) return out;
    try { return parseJSON(out); } catch (_) { return { _raw: out }; }
  }

  /* ── transcription ── */
  async function transcribe(blob, mimeType) {
    const useTrial = needKey(true, true);
    const model = Settings.sttModel;
    const build = fmt => {
      const fd = new FormData();
      fd.append('file', blob, `recording.${mimeToExt(mimeType)}`);
      fd.append('model', model);
      fd.append('response_format', fmt);
      fd.append('language', 'en');
      fd.append('temperature', '0');
      // this prompt nudges Whisper to keep fillers instead of deleting them
      fd.append('prompt', 'Umm, so, uh, like, you know, actually, I mean, well, uh... okay.');
      return { method: 'POST', headers: { Authorization: `Bearer ${Settings.groqKey}` }, body: fd };
    };
    let r = await post('/audio/transcriptions', build('verbose_json'), 90000, null, useTrial);
    if (!r.ok && r.status === 400) r = await post('/audio/transcriptions', build('json'), 90000, null, useTrial);
    if (!r.ok) throw new Error(await failMsg(r, model));
    const d = await r.json();
    return { text: (d.text || '').trim(), segments: d.segments || [] };
  }

  /* ── topics ── */
  const STOP = new Set('the a an of to in on for and or is are was were be do does why how what when who people their they it that this with as at by from your you i we can should would could more most than then about into out over'.split(' '));
  const words = s => new Set(String(s).toLowerCase().replace(/[^a-z\s]/g, ' ')
    .split(/\s+/).filter(w => w.length > 2 && !STOP.has(w)));
  function tooSimilar(a, list) {
    const A = words(a);
    if (!A.size) return false;
    return list.some(t => {
      const B = words(t);
      let hit = 0;
      A.forEach(w => B.has(w) && hit++);
      return hit / (A.size + B.size - hit || 1) > 0.5;
    });
  }

  async function generateTopic() {
    const topics = await DB.allTopics();
    const used = topics.map(t => t.text);
    const domains = Settings.topicPrefs.length ? Settings.topicPrefs : Settings.defaultTopics;
    const recentDomains = topics.slice(-8).map(t => t.domain).filter(Boolean);
    const hasBusiness = domains.some(d => d.toLowerCase() === 'business');
    const noBusiness = hasBusiness && topics.slice(-5).some(t => t.domain === 'business');
    const history = used.slice(-200).map(t => '- ' + t.slice(0, 110)).join('\n') || '(none yet)';
    let hint = '';

    for (let i = 0; i < 3; i++) {
      const res = await chat([
        {
          role: 'system',
          content:
            'You create speaking-practice topics for an English learner who talks for 3-4 minutes per topic. ' +
            'Rules: the topic must have enough depth for 3-4 minutes and encourage opinions and independent thinking. ' +
            'Never repeat or closely relate to any previous topic or concept. ' +
            'Pick a domain or keyword from: ' + domains.join(', ') + '. Use a different one from the recent ones when possible. ' +
            (noBusiness ? 'Do NOT use business this time. ' : '') +
            'No college-related topics and no questions about the speaker\'s future or career. ' +
                        'Write the topic as a question or a situation the speaker must react to, never as a bare title. ' +
            'Example style: "Would you rather have a job you love with low pay or a boring job with high pay? Why?" ' +
            'Use simple, clear wording, one or two sentences, under 30 words. '  +
            'Reply with JSON only: {"topic":"...","domain":"..."}',
        },
        {
          role: 'user',
          content: `Recent domains: ${recentDomains.join(', ') || 'none'}\n\nPrevious topics:\n${history}\n${hint}\nGive one new topic.`,
        },
      ], { json: true, temperature: 1, max: 200, trial: true });

    const rawMatch = (res._raw || '').match(/"topic"\s*:\s*"([\s\S]*?)"\s*(?:,|\})/);
    const rawTopic = rawMatch ? rawMatch[1] : (res._raw || '');
    const text = String(res.topic || rawTopic.replace(/\s+/g, ' ')
        .replace(/^["'\s]*(topic\s*:)?\s*/i, '').replace(/["'\s{}]+$/, '')).trim();

      if (text && !tooSimilar(text, used)) {
        if (!Settings.groqKey) Settings.trialUsed = Settings.trialUsed + 1;
        return { text, domain: String(res.domain || '').toLowerCase() };
      }
      hint = `\nYour last attempt ("${text}") was too close to an old topic. Choose a completely different idea.`;
    }
    throw new Error('Could not find a fresh topic. Try again');
  }

  /* ── fun mode story starter ── */
  const recentStories = [];

  async function generateStory() {
    const avoid = recentStories.slice(-6).map(s => '- ' + s).join('\n') || '(none)';
    const out = await chat([
      {
        role: 'system',
        content:
          'Write the opening 20-30% of an engaging, realistic short story (2-3 sentences, 30-45 words). ' +
          'Use clear, everyday intermediate English (B1-B2 level) — natural and easy to follow, with no fancy or difficult words. ' +
          'Invent any fresh setting or situation (travel, work, neighborhood, mystery, technology, friendship, etc.) — never use pets, talking animals, cats, monkeys, coffee shops, or grocery-store clichés. ' +
          'End right at a surprising decision, question, or turning point so the speaker can easily continue the story out loud. ' +
          'Return ONLY the story opening text, no title or quotes.',
      },
      {
        role: 'user',
        content: `Recent openings to avoid repeating:\n${avoid}\n\nInvent one completely new and different story opening.`,
      },
    ], { temperature: 0.95, max: 140 });
    recentStories.push(out);
    if (recentStories.length > 10) recentStories.shift();
    return out;
  }

  /* ── vocabulary ── */
  async function generateVocab() {
    const used = await DB.allVocabWords();
    const usedSet = new Set(used.map(w => String(w).toLowerCase()));
    let got = [];
    for (let i = 0; i < 3 && got.length < 5; i++) {
      const res = await chat([
        {
          role: 'system',
          content:
            'Give 5 English words slightly above everyday vocabulary, useful in spoken conversation. ' +
            'Single words only, no phrases. Never use a word from the used list. ' +
            'For each word include a short 4-8 word meaning and a short 6-12 word spoken example. ' +
            'Reply with JSON only: {"words":[{"word":"...","meaning":"...","example":"..."}]}',
        },
        { role: 'user', content: 'Used words: ' + (used.join(', ') || 'none') },
      ], { json: true, temperature: 0.9, max: 350 });
      (res.words || []).forEach(item => {
        const w = String(typeof item === 'string' ? item : (item && item.word) || '').toLowerCase().trim();
        if (/^[a-z-]+$/.test(w) && !usedSet.has(w) && !got.some(g => g.word === w)) {
          got.push({
            word: w,
            meaning: String((item && item.meaning) || '').trim(),
            example: String((item && item.example) || '').trim(),
          });
        }
      });
    }
    if (got.length < 5) throw new Error('Could not get 5 new words. Try again');
    return got.slice(0, 5);
  }

  async function defineVocab(words) {
    const list = words.map(w => typeof w === 'string' ? w : (w && w.word) || '').filter(Boolean);
    if (!list.length) return [];
    const res = await chat([
      {
        role: 'system',
        content:
          'For each given English word, provide a short 4-8 word meaning and a short 6-12 word spoken example sentence. ' +
          'Reply with JSON only: {"words":[{"word":"...","meaning":"...","example":"..."}]}',
      },
      { role: 'user', content: 'Words: ' + list.join(', ') },
    ], { json: true, temperature: 0.4, max: 400 });
    const map = new Map((res.words || []).map(x => [String(x.word || '').toLowerCase().trim(), x]));
    return list.map(w => {
      const m = map.get(w.toLowerCase());
      return {
        word: w,
        meaning: String((m && m.meaning) || '').trim(),
        example: String((m && m.example) || '').trim(),
      };
    });
  }

  /* ── fillers & stats (local, no AI) ── */
  function findFillers(text) {
    const out = [];
    const rules = [
      /\b(?:u+m+|u+h+|e+r+m*|h+m+)\b/gi,
      /\byou know\b/gi,
      /\bi mean\b/gi,
      /\b(?:actually|basically)\b/gi,
      /(?:^|[.!?,]\s*)(so)\b/gi,             // "so" at the start of a sentence or clause
      /,\s*(like)\s*,|(?:^|[.!?]\s*)(like),/gi // "like" used as a filler
    ];
    rules.forEach(re => {
      let m;
      while ((m = re.exec(text))) {
        const g = m[1] || m[2] || m[0];
        const start = m.index + m[0].toLowerCase().indexOf(g.toLowerCase());
        out.push([start, start + g.length]);
        if (m[0].length === 0) re.lastIndex++;
      }
    });
    out.sort((a, b) => a[0] - b[0]);
    return out.filter((r, i) => !i || r[0] >= out[i - 1][1]);
  }

  function stats(text, duration, segments) {
    const n = (text.match(/\b[\w']+\b/g) || []).length;
    const mins = Math.max(duration / 60, 0.1);
    let longPauses = 0;
    (segments || []).forEach((s, i, a) => {
      if (i && s.start - a[i - 1].end > 2.5) longPauses++;
    });
    return {
      words: n,
      wpm: Math.round(n / mins),
      fillers: findFillers(text).length,
      longPauses,
    };
  }

  /* ── mistake tracking ── */
  async function addMistakeCounts(mistakes) {
    const c = await DB.getMeta('mistakeCounts', {});
    mistakes.forEach(m => {
      const k = m.type || 'grammar';
      c[k] = c[k] || { count: 0, example: '' };
      c[k].count++;
      c[k].example = `${m.phrase} → ${m.correction}`;
    });
    await DB.setMeta('mistakeCounts', c);
  }
  async function topRecurring(n = 5) {
    const c = await DB.getMeta('mistakeCounts', {});
    return Object.entries(c).sort((a, b) => b[1].count - a[1].count).slice(0, n)
      .map(([type, v]) => ({ type, count: v.count, example: v.example }));
  }

  /* ── analysis (red mistakes) ── */
  const TYPES = 'grammar, tense, subject-verb agreement, article, preposition, sentence construction, word choice, connector, repetition, incomplete sentence';

  async function analyze(transcript, topic) {
    const recurring = await topRecurring(5);
    const focus = recurring.length
      ? 'This speaker often makes these mistakes, so check them carefully: ' +
        recurring.map(r => `${r.type} (e.g. ${r.example})`).join('; ') + '. '
      : '';
    const res = await chat([
      {
        role: 'system',
        content:
          'You are an honest English speaking coach. The text is an auto-transcript of someone speaking, so ignore capital letters and punctuation. ' +
          'Find real grammar and sentence-construction mistakes, wrong word choices, weak connectors, and incomplete sentences. ' +
          'Do not flag fillers. Do not rewrite the speaker\'s style or upgrade simple words into fancy ones. ' +
          focus +
          'For each mistake give: "phrase" = the exact shortest span copied from the transcript (2 to 6 words), ' +
          '"correction" = the fixed version of that span, "reason" = a plain explanation under 20 words, ' +
          '"type" = one of: ' + TYPES + '. ' +
          'Also list up to 3 "repeated_words" the speaker overuses. ' +
          'Reply with JSON only: {"mistakes":[{"phrase":"","correction":"","reason":"","type":""}],"repeated_words":[]}',
      },
      { role: 'user', content: `Topic: ${topic}\n\nTranscript:\n${transcript}` },
    ], { json: true, temperature: 0.2, max: 1800, trial: true, trialInclusive: true });

    if (res._raw !== undefined) throw new Error('The AI reply was not readable. Try another text model in Settings');

    const low = transcript.toLowerCase();
    const seen = new Set();
    const mistakes = (res.mistakes || []).filter(m => {
      const p = String(m.phrase || '').trim().toLowerCase();
      if (!p || !m.correction || seen.has(p) || !low.includes(p)) return false;
      seen.add(p);
      return true;
    }).map(m => ({
      phrase: String(m.phrase).trim(),
      correction: String(m.correction).trim(),
      reason: String(m.reason || '').trim(),
      type: String(m.type || 'grammar').toLowerCase(),
    }));
    return { mistakes, repeated: (res.repeated_words || []).slice(0, 3) };
  }

  /* ── polish ── */
  function polish(transcript) {
    return chat([
      {
        role: 'system',
        content:
          'You edit a spoken transcript. Fix grammar and punctuation, remove filler words (um, uh, like, you know, so, actually) and false starts. ' +
          'Keep the speaker\'s own ideas, order, tone and simple wording. Do not add new content and do not make the vocabulary fancier. ' +
          'Return ONLY the edited text.',
      },
      { role: 'user', content: transcript },
    ], { temperature: 0.3, max: 1800 });
  }

  /* ── whole-day feedback ── */
    async function dayFeedback(items) {
    const recurring = await topRecurring(6);
    const brief = items.map((t, i) =>
      `Topic ${i + 1}: ${t.text}\n` +
      `Stats: ${t.stats.wpm} wpm, ${t.stats.fillers} fillers, ${t.stats.longPauses} long pauses\n` +
      'Mistakes: ' + (t.mistakes.length
        ? t.mistakes.map(m => `[${m.type}] "${m.phrase}" → "${m.correction}"`).join('; ')
        : 'none found')).join('\n\n');
    const fb = await chat([
      {
        role: 'system',
        content:
          'You are an honest, constructive English speaking coach. No unnecessary praise. ' +
          'Look at the day\'s results and the speaker\'s all-time recurring mistakes. Explain WHY the mistakes happen so they stop repeating. ' +
          'Use simple language. Reply with JSON only: ' +
          '{"summary":"3-4 sentences, honest overall assessment",' +
          '"improve":[{"area":"","why":"","fix":""}],' +
          '"exercise":"one concrete 5-minute exercise for tomorrow"} ' +
          'Give at most 3 items in "improve", ordered by importance.',
      },
      {
        role: 'user',
        content: `Today:\n${brief}\n\nAll-time recurring mistakes:\n` +
          (recurring.map(r => `${r.type}: ${r.count} times (e.g. ${r.example})`).join('\n') || 'none yet'),
      },
    ], { json: true, temperature: 0.4, max: 1200 });
    if (fb._raw !== undefined) throw new Error('The AI reply was not readable. Try another text model in Settings');
    return fb;
  }

  /* ── text-to-speech (Orpheus, <=200 chars/request) ── */
  function chunkTTS(text, maxLen = 200) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) return [];
    const sentences = (clean.match(/[^.!?]+(?:[.!?]+["'”’)]*|$)/g) || [clean])
      .map(s => s.trim()).filter(Boolean);

    const pushWords = (out, str) => {
      let cur = '';
      for (const w of str.split(/\s+/)) {
        if (!w) continue;
        if (w.length > maxLen) {
          if (cur) { out.push(cur); cur = ''; }
          for (let i = 0; i < w.length; i += maxLen) out.push(w.slice(i, i + maxLen));
        } else if (!cur) {
          cur = w;
        } else if (cur.length + 1 + w.length <= maxLen) {
          cur += ' ' + w;
        } else {
          out.push(cur);
          cur = w;
        }
      }
      if (cur) out.push(cur);
    };

    const splitLong = s => {
      const parts = [];
      let cur = '';
      const clauses = s.split(/(?<=[,;:\u2014–])\s+/);
      for (const c of clauses) {
        if (c.length > maxLen) {
          if (cur) { parts.push(cur); cur = ''; }
          pushWords(parts, c);
        } else if (!cur) {
          cur = c;
        } else if (cur.length + 1 + c.length <= maxLen) {
          cur += ' ' + c;
        } else {
          parts.push(cur);
          cur = c;
        }
      }
      if (cur) parts.push(cur);
      return parts;
    };

    const chunks = [];
    let buf = '';
    for (const s of sentences) {
      if (s.length > maxLen) {
        if (buf) { chunks.push(buf); buf = ''; }
        chunks.push(...splitLong(s));
      } else if (!buf) {
        buf = s;
      } else if (buf.length + 1 + s.length <= maxLen) {
        buf += ' ' + s;
      } else {
        chunks.push(buf);
        buf = s;
      }
    }
    if (buf) chunks.push(buf);
    return chunks;
  }

  async function tts(text, { voice = 'autumn', signal = null } = {}) {
    needKey();
    const model = Settings.ttsModel;
    const r = await post('/audio/speech', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${Settings.groqKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        input: String(text || '').slice(0, 200),
        voice,
        response_format: 'wav',
      }),
    }, 60000, signal);
    if (!r.ok) throw new Error(await failMsg(r, model));
    return await r.blob();
  }

  return {
    chat, transcribe, generateTopic, generateStory, generateVocab, defineVocab,
    findFillers, stats, analyze, polish, dayFeedback,
    addMistakeCounts, topRecurring, chunkTTS, tts,
  };
})();


// if (!r.ok && j