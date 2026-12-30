'use strict';
/* ═══════════════════════════════════════════
   PROGRESS — short-term & long-term stats
   7-day strip, editable streak goal,
   13-week dot heatmap, monthly calendar
═══════════════════════════════════════════ */
const Progress = (() => {
  const MONTHS = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];
  const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  const now = new Date();
  let viewY = now.getFullYear();
  let viewM = now.getMonth(); // 0-indexed

  const FLAME_WEEK_SVG = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none"><path class="flame-outer" d="M12 2c.5 3.6-1.9 5.5-3.5 7.2C7 10.8 6 12.2 6 14.3A6 6 0 0 0 12 20.3a6 6 0 0 0 6-6c0-2.8-1.5-5.1-3.3-6.9-.2 1.5-1 2.5-2.1 3.1.5-2.2.2-5.2-.6-8.5z" fill="#FF8000"/><path class="flame-core" d="M12 9.5c.3 1.7-.9 2.7-1.7 3.6-.8.8-1.3 1.6-1.3 2.7a3 3 0 0 0 6 0c0-1.4-.8-2.6-1.7-3.5-.1.8-.5 1.3-1.1 1.6.2-1.1.1-2.6-.2-4.4z" fill="#FFE066"/></svg>`;
  const FLAME_BIG = `<svg width="34" height="34" viewBox="0 0 24 24" fill="none"><path class="flame-outer" d="M12 2c.5 3.6-1.9 5.5-3.5 7.2C7 10.8 6 12.2 6 14.3A6 6 0 0 0 12 20.3a6 6 0 0 0 6-6c0-2.8-1.5-5.1-3.3-6.9-.2 1.5-1 2.5-2.1 3.1.5-2.2.2-5.2-.6-8.5z" fill="#FF8000"/><path class="flame-core" d="M12 9.5c.3 1.7-.9 2.7-1.7 3.6-.8.8-1.3 1.6-1.3 2.7a3 3 0 0 0 6 0c0-1.4-.8-2.6-1.7-3.5-.1.8-.5 1.3-1.1 1.6.2-1.1.1-2.6-.2-4.4z" fill="#FFE066"/></svg>`;

  function calcLongest(daySet) {
    if (!daySet.size) return 0;
    const sorted = [...daySet].sort();
    let best = 1, cur = 1;
    for (let i = 1; i < sorted.length; i++) {
      const prev = new Date(sorted[i - 1] + 'T00:00:00').getTime();
      const next = new Date(sorted[i] + 'T00:00:00').getTime();
      if (Math.round((next - prev) / 864e5) === 1) {
        cur++;
        if (cur > best) best = cur;
      } else {
        cur = 1;
      }
    }
    return best;
  }

  function streakInfo(byDay) {
    const set = new Set(Object.keys(byDay));
    let t = Date.now();
    if (!set.has(DB.dayKey(t))) t -= 864e5;
    let count = 0, secs = 0;
    while (set.has(DB.dayKey(t))) {
      const key = DB.dayKey(t);
      count++;
      secs += (byDay[key] || []).reduce((a, x) => a + (x.duration || 0), 0);
      t -= 864e5;
    }
    return { count, secs, set };
  }

  function fmtDuration(secs) {
    const mins = Math.round(secs / 60);
    if (mins < 60) return `${mins} Minute${mins === 1 ? '' : 's'}`;
    const hrs = Math.round(mins / 60);
    return `${hrs} Hour${hrs === 1 ? '' : 's'}`;
  }

  function buildWeekStrip(daySet) {
    const today = DB.dayKey();
    const cols = [];
    for (let i = 6; i >= 0; i--) {
      const ts = Date.now() - i * 864e5;
      const d = new Date(ts);
      const key = DB.dayKey(ts);
      const lbl = d.toLocaleDateString('en-US', { weekday: 'short' });
      const dd = String(d.getDate()).padStart(2, '0');
      const done = daySet.has(key);
      const isToday = key === today;
      cols.push(`<div class="week-col">
        <span class="week-lbl">${lbl}</span>
        <div class="week-dot${done ? ' done' : ''}${isToday ? ' today' : ''}">${done ? FLAME_WEEK_SVG : dd}</div>
      </div>`);
    }
    return `<div class="week-strip">${cols.join('')}</div>`;
  }

  function buildHeatmap(byDay) {
    const cells = [];
    for (let i = 90; i >= 0; i--) {
      const key = DB.dayKey(Date.now() - i * 864e5);
      const ts = byDay[key] || [];
      const mins = ts.reduce((a, t) => a + (t.duration || 0), 0) / 60;
      let cls = '';
      if (ts.length >= 3 || mins >= 8) cls = ' l3';
      else if (ts.length === 2 || mins >= 4) cls = ' l2';
      else if (ts.length >= 1) cls = ' l1';
      cells.push(`<div class="hm-cell${cls}" title="${key}: ${ts.length} topic${ts.length === 1 ? '' : 's'}"></div>`);
    }
    return `<div class="heatmap-grid">${cells.join('')}</div>`;
  }

  function buildCalendar(byDay) {
    const prevM = (viewM + 11) % 12;
    const nextM = (viewM + 1) % 12;
    const first = new Date(viewY, viewM, 1);
    const daysInMonth = new Date(viewY, viewM + 1, 0).getDate();
    const startPad = (first.getDay() + 6) % 7; // Monday = 0
    const todayKey = DB.dayKey();

    const monthKeys = new Set();
    let activeDays = 0, elapsedDays = 0;
    const cells = DOW.map(d => `<div class="cal-dow">${d}</div>`);
    for (let i = 0; i < startPad; i++) cells.push('<div class="cal-day empty"></div>');

    for (let day = 1; day <= daysInMonth; day++) {
      const key = `${viewY}-${String(viewM + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const done = Boolean(byDay[key] && byDay[key].length);
      if (key <= todayKey) elapsedDays++;
      if (done) { activeDays++; monthKeys.add(key); }
      const isToday = key === todayKey;
      cells.push(`<div class="cal-day${done ? ' done' : ''}${isToday ? ' today' : ''}">${done ? FLAME_WEEK_SVG : String(day).padStart(2, '0')}</div>`);
    }

    const monthLongest = calcLongest(monthKeys);
    const noActivity = Math.max(0, elapsedDays - activeDays);

    return `
      <div class="prog-card cal-card">
        <div class="cal-nav">
          <button class="cal-side" id="calPrev">${MONTHS[prevM]}</button>
          <span class="cal-cur">${MONTHS[viewM]} ${viewY}</span>
          <button class="cal-side" id="calNext">${MONTHS[nextM]}</button>
        </div>
        <div class="cal-grid">${cells.join('')}</div>
        <div class="cal-stats">
          <div><div class="cal-stat-lbl">Active Days</div><div class="cal-stat-val">${String(activeDays).padStart(2, '0')}</div></div>
          <div><div class="cal-stat-lbl">Longest Streak</div><div class="cal-stat-val">${String(monthLongest).padStart(2, '0')} <span>Days</span></div></div>
          <div><div class="cal-stat-lbl">No Activity</div><div class="cal-stat-val">${String(noActivity).padStart(2, '0')} <span>Days</span></div></div>
        </div>
      </div>`;
  }

  async function load() {
    const body = $('progressBody');
    const topics = (await DB.allTopics()).filter(t => !t.skipped && (t.duration > 0 || t.transcript));
    const byDay = {};
    topics.forEach(t => (byDay[t.day] = byDay[t.day] || []).push(t));

    const { count: activeStreak, secs: streakSecs, set: daySet } = streakInfo(byDay);
    const goal = Settings.streakGoal;
    const totalActiveDays = daySet.size;
    const pct = Math.min(100, Math.round((activeStreak / goal) * 100));
    const nextMilestone = activeStreak < 7 ? 7 : activeStreak < 30 ? 30 : goal;
    const toGo = Math.max(0, nextMilestone - activeStreak);
    const subMsg = activeStreak === 0
      ? 'Record 1 topic today to start your streak.'
      : toGo > 0
        ? `Great job! Just ${toGo} more day${toGo === 1 ? '' : 's'} to hit your ${nextMilestone}-day milestone.`
        : `Awesome! You reached your ${goal}-day streak goal!`;

    body.innerHTML = `
      <div class="prog-hero">
        <div class="prog-flame">${FLAME_BIG}</div>
        <div class="prog-streak-num">${activeStreak} Day${activeStreak === 1 ? '' : 's'} Streak</div>
        <div class="prog-sub">${subMsg}</div>
      </div>

      <div class="prog-card">
        ${buildWeekStrip(daySet)}
        <div class="goal-box">
          <div class="goal-grid">
            <div class="goal-col">
              <div class="goal-big">${goal} <span>Days</span></div>
              <div class="muted">Streak Goal <button class="goal-edit-btn" id="editGoalBtn">Edit</button></div>
            </div>
            <div class="goal-div"></div>
            <div class="goal-col">
              <div class="goal-big accent">${totalActiveDays} <span>Days</span></div>
              <div class="muted">Total Active (${pct}% of goal)</div>
            </div>
          </div>
          <div class="goal-bar"><div class="goal-fill" style="width:${pct}%"></div></div>
        </div>
        <div class="prog-time-row">
          <span class="mint">⏱</span>
          <span>${fmtDuration(streakSecs)} Well Spent On This Streak</span>
        </div>
        ${buildHeatmap(byDay)}
      </div>

      ${buildCalendar(byDay)}
    `;

    $('calPrev').addEventListener('click', () => {
      if (viewM === 0) { viewM = 11; viewY--; } else viewM--;
      load();
    });
    $('calNext').addEventListener('click', () => {
      if (viewM === 11) { viewM = 0; viewY++; } else viewM++;
      load();
    });
    $('editGoalBtn').addEventListener('click', () => {
      const val = prompt('Set your streak goal (days):', String(Settings.streakGoal));
      if (val === null) return;
      const num = parseInt(val, 10);
      if (!num || num < 1) return toast('Enter a valid number of days');
      Settings.streakGoal = num;
      load();
    });
  }

  return { load };
})();
