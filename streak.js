(() => {
  const GH = window.GH = window.GH || {};
  const KEY = 'gh_streak_unified_v2';
  const LEGACY_V2 = 'gh_streak_v2';
  const LEGACY_V1 = 'premiumChinesStreakV1';

  function getTodayKey() {
    if (GH.utils?.todayKey) return GH.utils.todayKey();
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function getYesterdayKey() {
    if (GH.utils?.yesterdayKey) return GH.utils.yesterdayKey();
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function migrateLegacy() {
    let data = null;
    try {
      const existing = localStorage.getItem(KEY);
      if (existing) return JSON.parse(existing);

      const v2Raw = localStorage.getItem(LEGACY_V2);
      const v1Raw = localStorage.getItem(LEGACY_V1);
      const v2 = v2Raw ? JSON.parse(v2Raw) : null;
      const v1 = v1Raw ? JSON.parse(v1Raw) : null;

      if (v2 || v1) {
        const current = Math.max(Number(v2?.current || 0), Number(v1?.streak || 0));
        const best = Math.max(Number(v2?.best || 0), current);
        const lastDate = v2?.last || v1?.lastDate || null;
        data = { current, best, lastDate };
        localStorage.setItem(KEY, JSON.stringify(data));
      }
    } catch (e) {
      console.warn('Streak migration notice:', e);
    }
    return data;
  }

  function calc() {
    let s = { current: 0, best: 0, lastDate: null, completedToday: false };
    try {
      const stored = migrateLegacy() || JSON.parse(localStorage.getItem(KEY) || '{}');
      s = { ...s, ...stored };
      s.current = Math.max(0, Number(s.current || 0));
      s.best = Math.max(s.current, Number(s.best || 0));
    } catch (e) {
      console.warn('Streak calc error:', e);
    }

    const today = getTodayKey();
    const yesterday = getYesterdayKey();

    if (s.lastDate === today) {
      s.completedToday = true;
    } else if (s.lastDate === yesterday) {
      // Streak is active from yesterday, awaiting today's study activity
      s.completedToday = false;
    } else if (s.lastDate) {
      // User missed more than 1 day: streak reset to 0
      s.current = 0;
      s.completedToday = false;
    } else {
      s.current = 0;
      s.completedToday = false;
    }

    return s;
  }

  function save(s) {
    if (!s || typeof s !== 'object') return;
    try {
      const lastDate = s.lastDate || null;
      localStorage.setItem(KEY, JSON.stringify({
        current: Number(s.current) || 0,
        best: Number(s.best) || 0,
        lastDate
      }));
      localStorage.setItem(LEGACY_V2, JSON.stringify({
        current: Number(s.current) || 0,
        best: Number(s.best) || 0,
        last: lastDate
      }));
      localStorage.setItem(LEGACY_V1, JSON.stringify({
        streak: Number(s.current) || 0,
        lastDate
      }));
    } catch (e) {}
  }

  function activity() {
    // Merge the latest known cloud streak first so this device never writes a stale value.
    try {
      const user = window.ghAuth?.getUser?.();
      const cloud = user ? window.ghAuth?.getProgress?.()?.streak : null;
      const owner = localStorage.getItem('gh_streak_owner_uid');
      if (user && owner && owner !== user.uid) {
        save({ current: 0, best: 0, lastDate: null });
      }
      if (user) localStorage.setItem('gh_streak_owner_uid', user.uid);
      if (cloud && typeof cloud === 'object') {
        save(mergeStreaks(JSON.parse(localStorage.getItem(KEY) || '{}'), cloud));
      }
    } catch (e) {}
    let s = calc();
    const today = getTodayKey();
    const yesterday = getYesterdayKey();

    // In the same day: already recorded, do not increment again.
    if (s.lastDate === today) {
      render(s);
      return s;
    }

    const previousStreak = s.current;
    if (s.lastDate === yesterday) {
      s.current = (s.current || 0) + 1;
    } else {
      s.current = 1;
    }

    s.best = Math.max(s.best, s.current);
    s.lastDate = today;
    s.completedToday = true;

    save(s);

    render(s);

    // Trigger celebration toast if streak increased or reached milestone
    if (s.current > previousStreak || [3, 7, 14, 30, 60, 100].includes(s.current)) {
      showCelebration(s.current);
    }

    // Sync online via Firebase
    if (window.ghAuth?.saveProgress) {
      window.ghAuth.saveProgress({ streak: { current: s.current, best: s.best, lastDate: s.lastDate } }).catch(() => {});
    }

    window.dispatchEvent(new CustomEvent('gh-streak-updated', { detail: s }));
    return s;
  }

  function render(s) {
    if (!s) s = calc();

    // 1. Header streak widget count
    const countEl = document.getElementById('streak-count');
    if (countEl) countEl.textContent = String(s.current);

    // 2. Home dashboard streak count & stat card
    const ghStreakEl = document.getElementById('gh-streak');
    if (ghStreakEl) ghStreakEl.textContent = `${s.current} ngày`;
    const ghStreakStatEl = document.getElementById('gh-streak-stat');
    if (ghStreakStatEl) ghStreakStatEl.textContent = String(s.current);

    // 3. Widget container
    const widget = document.getElementById('streak-widget');
    if (widget) {
      widget.classList.toggle('streak-hot', s.current > 0);
      widget.classList.toggle('streak-active', s.current > 0);
      widget.classList.toggle('streak-done', !!s.completedToday);

      const statusNote = s.completedToday
        ? ' • Hôm nay đã học xong! 🔥'
        : ' • Làm bài tập hôm nay để tăng chuỗi!';
      widget.title = `Chuỗi học tập: ${s.current} ngày • Kỷ lục: ${s.best} ngày${statusNote}`;
      widget.setAttribute('aria-label', `Chuỗi học tập: ${s.current} ngày`);
    }
  }

  function showCelebration(days) {
    let toast = document.getElementById('streak-celebration');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'streak-celebration';
      toast.className = 'streak-celebration';
      document.body.appendChild(toast);
    }

    const title = days > 1 ? `Chuỗi học tập ${days} ngày!` : `Khởi động chuỗi học tập!`;
    const sub = days > 1
      ? `Tuyệt vời! Bạn đang duy trì phong độ rất tốt 🎉`
      : `Hôm nay bạn đã hoàn thành bài học đầu tiên! Cố gắng tiếp tục vào ngày mai nhé! 🚀`;

    toast.innerHTML = `
      <div class="streak-celebration-badge">🔥</div>
      <div class="streak-celebration-text">
        <strong>${title}</strong>
        <span>${sub}</span>
      </div>
    `;

    toast.classList.remove('show');
    void toast.offsetWidth; // Force reflow
    toast.classList.add('show');

    clearTimeout(window.__streakCelebrationTimer);
    window.__streakCelebrationTimer = setTimeout(() => {
      toast.classList.remove('show');
    }, 4500);
  }

  // Unified global API
  GH.streak = {
    get: calc,
    activity,
    tick: activity,
    hydrate,
    render,
    showCelebration
  };

  // Backwards compatibility for script.js and external callers
  window.markStudyStreakActivity = activity;
  window.renderStudyStreak = (data) => render(data || calc());
  window.initStudyStreak = () => render();
  window.showStreakCelebration = showCelebration;

  const OWNER_KEY = 'gh_streak_owner_uid';

  function normalize(s) {
    return {
      current: Math.max(0, Number(s?.current) || 0),
      best: Math.max(0, Number(s?.best) || 0),
      lastDate: s?.lastDate || null
    };
  }

  // Current streak value that is still alive today (0 if a day was missed).
  function alive(s) {
    const today = getTodayKey();
    const yesterday = getYesterdayKey();
    return (s.lastDate === today || s.lastDate === yesterday) ? s.current : 0;
  }

  // Merge two streak records (this device + cloud) into one consistent record.
  function mergeStreaks(aRaw, bRaw) {
    const a = normalize(aRaw), b = normalize(bRaw);
    const today = getTodayKey();
    const yesterday = getYesterdayKey();
    const best = Math.max(a.best, b.best, a.current, b.current);
    if (!a.lastDate && !b.lastDate) return { current: 0, best, lastDate: null };
    const newer = (a.lastDate || '') >= (b.lastDate || '') ? a : b;
    const older = newer === a ? b : a;
    let current;
    if (newer.lastDate === older.lastDate) {
      current = Math.max(newer.current, older.current);
    } else if (newer.lastDate === today && older.lastDate === yesterday) {
      // Studied yesterday on one device and today on another: chain continues.
      current = Math.max(newer.current, older.current + 1);
    } else {
      current = newer.current;
    }
    if (alive({ current, lastDate: newer.lastDate }) === 0) current = 0;
    return { current, best: Math.max(best, current), lastDate: newer.lastDate };
  }

  function sameStreak(x, y) {
    const a = normalize(x), b = normalize(y);
    return a.current === b.current && a.best === b.best && a.lastDate === b.lastDate;
  }

  function hydrate(remoteOverride) {
    try {
      const user = window.ghAuth?.getUser?.();
      if (!user) return;
      const p = window.ghAuth?.getProgress?.() || {};
      const cloud = (remoteOverride && typeof remoteOverride === 'object') ? remoteOverride
        : (p.streak && typeof p.streak === 'object' ? p.streak : null);

      // Local data that belongs to a different account must not leak into this one.
      let owner = null;
      try { owner = localStorage.getItem(OWNER_KEY); } catch (e) {}
      const localBelongsToUser = !owner || owner === user.uid;
      const stored = normalize(JSON.parse(localStorage.getItem(KEY) || '{}'));
      const local = localBelongsToUser ? stored : { current: 0, best: 0, lastDate: null };

      const merged = cloud ? mergeStreaks(local, cloud) : local;
      save(merged);
      try { localStorage.setItem(OWNER_KEY, user.uid); } catch (e) {}
      render();

      // Push the merged result back so every device converges to the same value.
      if (!cloud || !sameStreak(merged, cloud)) {
        window.ghAuth?.saveProgress?.({ streak: merged })?.catch?.(() => {});
      }
      window.dispatchEvent(new CustomEvent('gh-streak-updated', { detail: calc() }));
    } catch (e) {
      console.warn('Streak hydrate error:', e);
    }
  }

  // Render on initial load without falsely advancing streak
  window.addEventListener('DOMContentLoaded', () => render());
  window.addEventListener('gh-auth-ready', () => hydrate());
  window.addEventListener('gh-progress-loaded', () => hydrate());
  window.addEventListener('gh-streak-remote', (e) => hydrate(e.detail?.streak));
  // Re-check when the app comes back to the foreground (e.g. phone left open overnight).
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') render();
  });
})();