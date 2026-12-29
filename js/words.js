'use strict';
/* ═══════════════════════════════════════════
   WORDS — daily vocabulary, tap to reveal
═══════════════════════════════════════════ */
const Words = (() => {
  const open = new Set();

  const wordStr = w => typeof w === 'string' ? w : (w && w.word) || '';
  function wordRegex(w) {
    const s = String(w || '').toLowerCase().trim();
    if (!s) return null;
    const escRe = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (s.endsWith('e')) return new RegExp('\\b' + escRe(s.slice(0, -1)) + '(?:e|es|ed|ing|d|ly)?\\b', 'i');
    if (s.endsWith('y')) return new RegExp('\\b' + escRe(s.slice(0, -1)) + '(?:y|ies|ied|ying|ily)?\\b', 'i');
    return new RegExp('\\b' + escRe(s) + '(?:s|es|ed|ing|d|ly|ally)?\\b', 'i');
  }

  async function load() {
    const list = $('wordsList');
    const days = await DB.allVocabDays();
    const topics = (await DB.allTopics()).filter(t => !t.skipped && (t.duration > 0 || t.transcript));
    const today = DB.dayKey();
    list.innerHTML = '';

    if (!days.some(d => d.day === today)) {
      const c = document.createElement('div');
      c.className = 'word-day';
      c.innerHTML = `<div class="day-title">Today</div>
        <div class="muted" style="margin:6px 0 12px;line-height:1.6">Today's words appear when you generate your first topic. You can also get them now.</div>
        <button class="btn-mint small" id="getWordsBtn">Get today's words</button>
        <div class="r-msg" id="wordsMsg"></div>`;
      list.appendChild(c);
      $('getWordsBtn').addEventListener('click', getToday);
    }

    if (!days.length && days.every(d => d.day !== today)) {
      list.insertAdjacentHTML('beforeend', '<div class="empty">No words yet.</div>');
    }

    days.forEach(d => {
      const text = topics.filter(t => t.day === d.day)
        .map(t => (t.transcript || '').toLowerCase()).join(' ');
      const used = d.words.filter(w => {
        const re = wordRegex(wordStr(w));
        return re && re.test(text);
      }).length;
      const shown = open.has(d.day);
      const card = document.createElement('div');
      card.className = 'word-day';
      card.style.cursor = 'pointer';
      card.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center">
          <div>
            <div class="day-title">${esc(fmtDay(d.day))}</div>
            <div class="muted">${text.trim() ? `You used ${used} of ${d.words.length}` : `${d.words.length} words`}</div>
          </div>
          <span class="muted">${shown ? 'Hide' : 'Tap to reveal'}</span>
        </div>
        ${shown ? `<div class="word-chips">${d.words.map(w => {
          const s = wordStr(w);
          const m = typeof w === 'object' && w ? (w.meaning || '') : '';
          const re = wordRegex(s);
          const ok = re && re.test(text);
          return `<span class="word-chip" title="${esc(m)}">${esc(s)}${ok ? ' <span class="mint">✓</span>' : ''}</span>`;
        }).join('')}</div>
        ${d.words.some(w => typeof w === 'object' && w && w.meaning) ? `<div class="word-defs">${d.words.map(w => {
          const s = wordStr(w);
          const m = (w && w.meaning) || '';
          const ex = (w && w.example) || '';
          return m ? `<div class="word-def-row"><b>${esc(s)}</b>: ${esc(m)}${ex ? ` <span class="muted">— "${esc(ex)}"</span>` : ''}</div>` : '';
        }).join('')}</div>` : ''}` : ''}`;
      card.addEventListener('click', e => {
        if (e.target.closest('.word-defs')) return;
        open.has(d.day) ? open.delete(d.day) : open.add(d.day);
        load();
      });
      list.appendChild(card);
    });
  }

  async function getToday() {
    const btn = $('getWordsBtn'), msg = $('wordsMsg');
    btn.disabled = true;
    msg.style.color = 'var(--mint)';
    msg.textContent = 'Getting words…';
    try {
      const words = await Groq.generateVocab();
      await DB.put('vocab', { day: DB.dayKey(), words });
      open.add(DB.dayKey());
      load();
    } catch (err) {
      btn.disabled = false;
      msg.style.color = '';
      msg.textContent = err.message;
    }
  }

  return { load };
})();