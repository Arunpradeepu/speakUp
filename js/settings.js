'use strict';
/* ═══════════════════════════════════════════
   SETTINGS — localStorage (small values only)
   Models are always chosen by you, never hardcoded.
   The defaults below are only a first suggestion.
═══════════════════════════════════════════ */
const Settings = (() => {
  const DEFAULT_STT = 'whisper-large-v3-turbo';
  const DEFAULT_LLM = 'qwen/qwen3.8-27b';
  const DEFAULT_TTS = 'canopylabs/orpheus-v1-english';
  const TRIAL_LIMIT = 5;
  const DEFAULT_TOPICS = [
    'everyday life', 'psychology', 'technology', 'business', 'society',
    'human behaviour', 'decision-making', 'creativity', 'health and habits', 'money',
    'culture', 'science', 'relationships', 'real-world situations',
    'travel', 'communication', 'philosophy', 'books and films', 'environment', 'food and lifestyle',
  ];

  const read  = (k, d = '') => localStorage.getItem(k) || d;
  const write = (k, v)      => localStorage.setItem(k, v);
  const readJSON = (k, d) => {
    try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (_) { return d; }
  };

  return {
    get pin()        { return read('vd_pin'); },
    set pin(v)       { write('vd_pin', v); },

    get groqKey()    { return read('vd_groq'); },
    set groqKey(v)   { write('vd_groq', v); },

    get sttModel()   { return DEFAULT_STT; },
    get llmModel()   { return DEFAULT_LLM; },
    get ttsModel()   { return DEFAULT_TTS; },

    get defaultTopics() { return DEFAULT_TOPICS; },
    get topicPrefs()    { return readJSON('vd_topic_prefs', DEFAULT_TOPICS.slice(0, 14)); },
    set topicPrefs(v)   { write('vd_topic_prefs', JSON.stringify(v)); },

    get customTopics()  { return readJSON('vd_custom_topics', []); },
    set customTopics(v) { write('vd_custom_topics', JSON.stringify(v)); },

    get theme()         { return read('vd_theme', 'dark'); },
    set theme(v)        { write('vd_theme', v); },

    get streakGoal()    { return parseInt(read('vd_streak_goal', '60'), 10) || 60; },
    set streakGoal(v)   { write('vd_streak_goal', String(Math.max(1, parseInt(v, 10) || 60))); },

    get lbName()        { return read('vd_lb_name'); },
    set lbName(v)       { write('vd_lb_name', v); },

    get lbAvatar()      { return read('vd_lb_avatar', 'avatars/avatar_01.png'); },
    set lbAvatar(v)     { write('vd_lb_avatar', v); },

    get trialLimit()    { return TRIAL_LIMIT; },
    get trialUsed()     { return parseInt(read('vd_trial_used', '0'), 10) || 0; },
    set trialUsed(v)    { write('vd_trial_used', String(Math.max(0, parseInt(v, 10) || 0))); },

    /* used by backup (chunk 8). The API key is never exported. */
    exportable() {
      return {
        pin: this.pin, sttModel: this.sttModel, llmModel: this.llmModel,
        ttsModel: this.ttsModel, topicPrefs: this.topicPrefs, customTopics: this.customTopics,
        theme: this.theme, streakGoal: this.streakGoal, lbName: this.lbName, lbAvatar: this.lbAvatar,
      };
    },
    importFrom(o) {
      if (!o) return;
      if (o.pin)      this.pin = o.pin;
      if (Array.isArray(o.topicPrefs))   this.topicPrefs = o.topicPrefs;
      if (Array.isArray(o.customTopics)) this.customTopics = o.customTopics;
      if (o.theme)      this.theme = o.theme;
      if (o.streakGoal) this.streakGoal = o.streakGoal;
      if (o.lbName)     this.lbName = o.lbName;
      if (o.lbAvatar)   this.lbAvatar = o.lbAvatar;
    },
  };
})();