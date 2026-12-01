/**
 * AnesFlow — Audio & Voice Feedback Engine
 * 入力なし・出力特化：手術室のモニター音と混同しない穏やかな効果音 + Web Speech API 日本語読み上げ
 */

window.ANES_AUDIO = (() => {
  let ctx = null;
  let mode = 'voice'; // 'voice' | 'tone' | 'vibrate'
  let speechRate = 1.2;
  let autoReadNext = true;
  let jaVoice = null;

  function ensureContext() {
    if (!ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) ctx = new AudioCtx();
    }
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function loadVoices() {
    if (!('speechSynthesis' in window)) return;
    const voices = window.speechSynthesis.getVoices();
    if (!voices || !voices.length) return;
    // Prefer natural Japanese voices
    jaVoice =
      voices.find((v) => v.lang === 'ja-JP' && /Google|Kyoko|O-Ren|Nanami|Haruka/i.test(v.name)) ||
      voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('ja')) ||
      null;
  }

  if ('speechSynthesis' in window) {
    loadVoices();
    window.speechSynthesis.onvoiceschanged = loadVoices;
  }

  function vibrate(pattern) {
    if (navigator.vibrate) {
      try {
        navigator.vibrate(pattern);
      } catch (_) {}
    }
  }

  function playNote(freq, startOffset, duration, gainPeak = 0.08, type = 'sine') {
    const audioCtx = ensureContext();
    if (!audioCtx) return;
    const now = audioCtx.currentTime + startOffset;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  function tone(kind) {
    if (mode === 'vibrate') {
      if (kind === 'check') vibrate(18);
      else if (kind === 'complete') vibrate([24, 40, 24]);
      else if (kind === 'remind' || kind === 'alert') vibrate([45, 60, 45]);
      return;
    }

    // Soft marimba-like tones intentionally distinct from OR monitor beeps
    if (kind === 'check') {
      playNote(523.25, 0, 0.09, 0.06, 'triangle'); // C5
      playNote(659.25, 0.045, 0.13, 0.055, 'sine'); // E5
      vibrate(12);
    } else if (kind === 'uncheck') {
      playNote(440, 0, 0.08, 0.04, 'sine');
      playNote(370, 0.04, 0.1, 0.035, 'sine');
    } else if (kind === 'complete') {
      playNote(523.25, 0, 0.14, 0.065, 'sine');
      playNote(659.25, 0.08, 0.16, 0.065, 'sine');
      playNote(783.99, 0.16, 0.26, 0.07, 'sine');
      vibrate([18, 35, 22]);
    } else if (kind === 'remind') {
      playNote(493.88, 0, 0.2, 0.075, 'triangle'); // B4
      playNote(587.33, 0.14, 0.28, 0.075, 'sine'); // D5
      vibrate([35, 50, 35]);
    } else if (kind === 'alert') {
      playNote(587.33, 0, 0.16, 0.085, 'triangle');
      playNote(493.88, 0.14, 0.16, 0.08, 'triangle');
      playNote(659.25, 0.28, 0.3, 0.085, 'sine');
      vibrate([45, 55, 45, 55, 45]);
    } else if (kind === 'tap') {
      playNote(420, 0, 0.045, 0.03, 'sine');
    }
  }

  function speak(text, { interrupt = true } = {}) {
    if (mode !== 'voice' || !text) return;
    if (!('speechSynthesis' in window)) return;
    try {
      if (interrupt) window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = 'ja-JP';
      if (jaVoice) utter.voice = jaVoice;
      utter.rate = speechRate;
      utter.pitch = 1.0;
      utter.volume = 0.92;
      window.speechSynthesis.speak(utter);
    } catch (_) {}
  }

  function unlock() {
    ensureContext();
    loadVoices();
  }

  return {
    unlock,
    tone,
    speak,
    getMode: () => mode,
    setMode: (m) => {
      mode = m;
      if (m !== 'voice' && 'speechSynthesis' in window) {
        try { window.speechSynthesis.cancel(); } catch (_) {}
      }
    },
    cycleMode: () => {
      const order = ['voice', 'tone', 'vibrate'];
      mode = order[(order.indexOf(mode) + 1) % order.length];
      if (mode !== 'voice' && 'speechSynthesis' in window) {
        try { window.speechSynthesis.cancel(); } catch (_) {}
      }
      return mode;
    },
    getRate: () => speechRate,
    setRate: (r) => { speechRate = r; },
    getAutoReadNext: () => autoReadNext,
    setAutoReadNext: (v) => { autoReadNext = !!v; }
  };
})();
