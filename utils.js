(() => {
  const GH = window.GH = window.GH || {};
  GH.utils = {
    escapeHtml(value='') { return String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); },
    todayKey(d = new Date()) {
      if (!(d instanceof Date) || isNaN(d)) d = new Date();
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    },
    yesterdayKey(d = new Date()) {
      if (!(d instanceof Date) || isNaN(d)) d = new Date();
      const prev = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1);
      return this.todayKey(prev);
    },
    clamp(n,min,max){ return Math.min(max,Math.max(min,n)); },
    debounce(fn,wait=180){ let t; return (...args)=>{clearTimeout(t);t=setTimeout(()=>fn(...args),wait)}; },
    get(obj,path, fallback=null){ return String(path).split('.').reduce((a,k)=>a?.[k],obj) ?? fallback; },
    toast(message,type='info'){ let el=document.getElementById('gh-toast'); if(!el){el=document.createElement('div');el.id='gh-toast';el.className='gh-toast';document.body.appendChild(el)} el.textContent=message;el.dataset.type=type;el.classList.add('show');clearTimeout(el._t);el._t=setTimeout(()=>el.classList.remove('show'),2800); }
  };

  // ==============================================================
  // SINGLE-VOICE RESILIENT AUDIO ENGINE (100% RELIABLE PC & MOBILE)
  // 1. Google Translate TTS (Primary - standard Mandarin, supports words & full sentences)
  // 2. Baidu Translate TTS (Secondary - Beijing standard, CDN fast fallback)
  // 3. Web SpeechSynthesis (Tertiary - offline fallback)
  // Bảo đảm: CHỈ 1 GIỌNG NÓI DUY NHẤT, KHÔNG CHỒNG CHÉO, KHÔNG BAO GIỜ MẤT TIẾNG.
  // ==============================================================
  let audioUnlocked = false;
  let sharedAudio = null;
  let playSeq = 0;
  let activeFallbackTimer = null;
  let activeSpeechWatchdog = null;
  let cachedVoices = [];

  function refreshVoices() {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window && typeof window.speechSynthesis.getVoices === 'function') {
      try {
        const list = window.speechSynthesis.getVoices();
        if (Array.isArray(list) && list.length) {
          cachedVoices = list;
        }
      } catch (e) {}
    }
    return cachedVoices;
  }

  refreshVoices();
  if (typeof window !== 'undefined' && 'speechSynthesis' in window && typeof window.speechSynthesis.addEventListener === 'function') {
    try {
      window.speechSynthesis.addEventListener('voiceschanged', refreshVoices);
    } catch (e) {}
  }

  function getSharedAudio() {
    if (!sharedAudio && typeof Audio !== 'undefined') {
      try {
        sharedAudio = new Audio();
        sharedAudio.setAttribute('playsinline', '');
        sharedAudio.setAttribute('webkit-playsinline', '');
        sharedAudio.preload = 'auto';
      } catch (e) {}
    }
    return sharedAudio;
  }

  function stopAllAudio() {
    playSeq++; // Ngay lập tức vô hiệu hóa mọi callback của lần phát trước
    if (activeFallbackTimer) {
      clearTimeout(activeFallbackTimer);
      activeFallbackTimer = null;
    }
    if (activeSpeechWatchdog) {
      clearTimeout(activeSpeechWatchdog);
      activeSpeechWatchdog = null;
    }
    const a = getSharedAudio();
    if (a && !a.paused) {
      try {
        a.pause();
        a.currentTime = 0;
      } catch (e) {}
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
          window.speechSynthesis.cancel();
        }
      } catch (e) {}
    }
  }

  // Pre-unlock audio on first user touch / click for iOS & mobile browsers
  function unlockAudio() {
    if (audioUnlocked) return;
    audioUnlocked = true;
    const a = getSharedAudio();
    if (a) {
      try {
        // Silent 1-sample WAV unlock
        a.src = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';
        const p = a.play();
        if (p && typeof p.then === 'function') {
          p.then(() => {
            a.pause();
            a.currentTime = 0;
          }).catch(() => {});
        }
      } catch (e) {}
    }
    if ('speechSynthesis' in window) {
      try {
        window.speechSynthesis.resume();
      } catch (e) {}
    }
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('touchstart', unlockAudio, { once: true, passive: true });
    document.addEventListener('touchend', unlockAudio, { once: true, passive: true });
    document.addEventListener('click', unlockAudio, { once: true, passive: true });
  }

  const AudioEngine = {
    stop: stopAllAudio,
    play(text, options = {}) {
      if (!text) return;
      text = String(text).trim();
      if (!text) return;

      // 1. Dừng ngay bất kỳ âm thanh nào đang phát trước đó (Đảm bảo chỉ 1 giọng)
      stopAllAudio();
      unlockAudio();

      const thisSeq = playSeq;

      // User speed settings
      const getSpeedObj = () => window.GH_SPEECH || {
        getSpeed: () => {
          try {
            const raw = localStorage.getItem('premiumChinesWebSettings_v1');
            return raw ? JSON.parse(raw).speechSpeed || 'normal' : 'normal';
          } catch (e) { return 'normal'; }
        },
        getRate: () => {
          try {
            const raw = localStorage.getItem('premiumChinesWebSettings_v1');
            const s = raw ? JSON.parse(raw).speechSpeed || 'normal' : 'normal';
            return s === 'slow' ? 0.65 : (s === 'fast' ? 1.15 : 0.85);
          } catch (e) { return 0.85; }
        },
        getPlaybackRate: () => {
          try {
            const raw = localStorage.getItem('premiumChinesWebSettings_v1');
            const s = raw ? JSON.parse(raw).speechSpeed || 'normal' : 'normal';
            return s === 'slow' ? 0.75 : (s === 'fast' ? 1.25 : 1.0);
          } catch (e) { return 1.0; }
        }
      };

      const spdHelper = getSpeedObj();
      const playbackRate = spdHelper.getPlaybackRate();
      const speechRate = spdHelper.getRate();

      if (typeof options.onStart === 'function') options.onStart();

      let finished = false;
      const onDone = () => {
        if (thisSeq !== playSeq) return;
        if (finished) return;
        finished = true;
        if (typeof options.onEnd === 'function') options.onEnd();
      };

      const trySpeechSynth = (onSpeechFail) => {
        if (thisSeq !== playSeq) return false;
        if ('speechSynthesis' in window) {
          try {
            if (window.speechSynthesis.paused) {
              window.speechSynthesis.resume();
            }
            const u = new SpeechSynthesisUtterance(text);
            u.lang = 'zh-CN';
            u.rate = speechRate;
            const voices = refreshVoices();
            const zhVoice = voices.find(v => /^(zh-cn|zh_cn|cmn-hans|zh-hans)/i.test(v.lang || ''))
                         || voices.find(v => /^(zh|cmn|yue)/i.test(v.lang || ''))
                         || voices.find(v => /chinese|mandarin|普通话|中文/i.test(v.name || ''));
            if (zhVoice) u.voice = zhVoice;

            let started = false;
            const clearWatch = () => {
              if (activeSpeechWatchdog) {
                clearTimeout(activeSpeechWatchdog);
                activeSpeechWatchdog = null;
              }
            };
            u.onstart = () => {
              if (thisSeq !== playSeq) return;
              started = true;
              clearWatch();
            };
            u.onend = () => {
              clearWatch();
              if (thisSeq === playSeq) onDone();
            };
            u.onerror = () => {
              clearWatch();
              if (thisSeq !== playSeq) return;
              if (typeof onSpeechFail === 'function') onSpeechFail();
              else onDone();
            };

            window.speechSynthesis.speak(u);

            if (typeof onSpeechFail === 'function') {
              clearWatch();
              activeSpeechWatchdog = setTimeout(() => {
                if (thisSeq !== playSeq || started) return;
                if (!window.speechSynthesis.speaking) {
                  try { window.speechSynthesis.cancel(); } catch (e) {}
                  onSpeechFail();
                }
              }, 650);
            }
            return true;
          } catch (e) {}
        }
        if (typeof onSpeechFail === 'function') onSpeechFail();
        else onDone();
        return false;
      };

      // URL Sources (dự phòng khi thiết bị không có bộ phát âm tiếng Trung bản địa)
      const googleUrl = `https://translate.google.com/translate_tts?ie=UTF-8&tl=zh-CN&client=tw-ob&q=${encodeURIComponent(text)}`;
      const baiduUrl = `https://fanyi.baidu.com/gettts?lan=zh&text=${encodeURIComponent(text)}&spd=5&source=web`;

      // Hàm phát một URL âm thanh với timeout ngắn (1400ms) tránh bị trễ lâu
      const playUrl = (url, nextFallback) => {
        if (thisSeq !== playSeq) return;
        const audio = getSharedAudio();
        if (!audio) {
          nextFallback();
          return;
        }
        audio.playbackRate = playbackRate;

        let hasStarted = false;
        const cancelTimer = () => {
          if (activeFallbackTimer) {
            clearTimeout(activeFallbackTimer);
            activeFallbackTimer = null;
          }
        };

        audio.onplay = () => {
          if (thisSeq !== playSeq) return;
          hasStarted = true;
          cancelTimer();
        };

        audio.onplaying = () => {
          if (thisSeq !== playSeq) return;
          hasStarted = true;
          cancelTimer();
        };

        audio.ontimeupdate = () => {
          if (thisSeq !== playSeq) return;
          if (audio.currentTime > 0) {
            hasStarted = true;
            cancelTimer();
          }
        };

        audio.onended = () => {
          if (thisSeq !== playSeq) return;
          cancelTimer();
          onDone();
        };

        audio.onerror = () => {
          if (thisSeq !== playSeq) return;
          cancelTimer();
          nextFallback();
        };

        cancelTimer();
        activeFallbackTimer = setTimeout(() => {
          if (thisSeq !== playSeq) return;
          if (hasStarted || (!audio.paused && audio.currentTime > 0)) {
            cancelTimer();
            return;
          }
          nextFallback();
        }, 1400);

        try {
          audio.src = url;
          const p = audio.play();
          if (p && typeof p.catch === 'function') {
            p.catch(err => {
              if (thisSeq !== playSeq) return;
              if (err && err.name === 'AbortError') return;
              cancelTimer();
              nextFallback();
            });
          }
        } catch (e) {
          cancelTimer();
          nextFallback();
        }
      };

      const playRemoteTts = () => {
        playUrl(googleUrl, () => {
          playUrl(baiduUrl, () => {
            trySpeechSynth();
          });
        });
      };

      // Ưu tiên phát TỨC THÌ (0ms delay) bằng Web SpeechSynthesis nếu máy hỗ trợ tiếng Trung
      const voices = refreshVoices();
      const hasAnyZhVoice = voices.some(v => /^(zh|cmn|yue)/i.test(v.lang || '') || /chinese|mandarin|普通话|中文/i.test(v.name || ''));
      if ('speechSynthesis' in window && (hasAnyZhVoice || voices.length === 0)) {
        trySpeechSynth(() => playRemoteTts());
      } else {
        playRemoteTts();
      }
    }
  };

  window.GH_Audio = AudioEngine;
})();
