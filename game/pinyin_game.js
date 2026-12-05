/**
 * pinyin_game.js - Game Gõ Pinyin Phi Tiêu (Pinyin Dart Panda) - Bản 2.0
 * Tốc độ rơi thư thái, dễ gõ trên cả máy tính lẫn điện thoại.
 * Hỗ trợ chọn tốc độ (Chậm / Vừa / Nhanh), gõ thông minh không dấu / có dấu / có số tone.
 * Gấu trúc ninja thật ném phi tiêu nổ tung chữ khi gõ đúng!
 */
(() => {
  const GH = window.GH = window.GH || {};

  const SPEED_PRESETS = {
    slow: { base: 0.38, label: '🐢 Chậm' },
    medium: { base: 0.58, label: '🚶 Vừa' },
    fast: { base: 0.85, label: '🏃 Nhanh' }
  };

  const STATE = {
    active: false,
    level: '1',
    speedMode: 'slow',
    score: 0,
    combo: 0,
    maxCombo: 0,
    lives: 3,
    wordsCleared: 0,
    currentWord: null,
    targetY: 0,
    fallSpeed: 0.38, // Pixels per frame (slower, relaxed pace!)
    animFrameId: null,
    wordPool: [],
    missedWords: [],
    isProcessingMatch: false,
    lastCompletedPinyin: '',
    lastCompletedWord: ''
  };

  /**
   * Super-clean Pinyin Normalizer
   * Handles: tone marks, spaces, hyphens, tone numbers, uppercase
   * e.g. "píngguǒ" -> "pingguo", "nǐ hǎo" -> "nihao", "ni3 hao3" -> "nihao"
   */
  const POS_PAREN_RE = /^(?:动词|名词|形容词|副词|代词|量词|介词|连词|助词|叹词|拟声词|数词|后缀|前缀|词组|dongci|mingci|xingrongci|fuci|daici|liangci|jieci|lianci|zhuci|tanci|nishengci|shuci)$/;

  function cleanPinyin(str) {
    return String(str || '')
      .toLowerCase()
      .replace(/[üǖǘǚǜ]/g, 'v')
      .replace(/u:/g, 'v')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '') // remove tone diacritics
      .replace(/[0-9]/g, '')           // remove tone numbers
      .replace(/[\s\-_'’".,!?()（）]/g, '') // remove spaces, hyphens, apostrophes
      .replace(/[^a-z]/g, '');
  }

  function addPinyinPieces(rawPiece, wordHint, outSet) {
    const piece = String(rawPiece || '').trim();
    if (!piece) return;
    const cleanV = cleanPinyin(piece);
    if (!cleanV) return;
    outSet.add(cleanV);

    const candidates = [cleanV];
    if (/[üǖǘǚǜ]|u:/i.test(piece)) {
      const cleanU = cleanPinyin(piece.replace(/[üǖǘǚǜ]/gi, 'u').replace(/u:/gi, 'u'));
      if (cleanU) {
        outSet.add(cleanU);
        candidates.push(cleanU);
      }
    }

    const baseHanzi = String(wordHint || '').replace(/[\(（].*?[\)）]/g, '').trim();
    const isNonErhuaErWord = /^(?:女儿|婴儿|孤儿|胎儿|少儿|幼儿|小儿)$/.test(baseHanzi);
    const isStandaloneEr = /^(?:er|[ēéěè]r)$/i.test(piece);
    const hasErhuaSuffix = /(?:^|[^'’\s])(?:[a-zāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]\s*r)$/i.test(piece) && !isStandaloneEr;
    const endsWithErHanzi = /儿(?:[\)）]|\s*$)/.test(String(wordHint || '').trim());

    if (hasErhuaSuffix || (endsWithErHanzi && !isNonErhuaErWord && !isStandaloneEr && cleanV.endsWith('r') && !cleanV.endsWith('er'))) {
      candidates.forEach(c => {
        if (c.endsWith('r') && c.length >= 2) {
          outSet.add(c.slice(0, -1) + 'er');
        }
      });
    }
    if (endsWithErHanzi && !isNonErhuaErWord && !isStandaloneEr && /(?:\s|'|’)(?:er|[ēéěè]r)$/i.test(piece)) {
      candidates.forEach(c => {
        if (c.endsWith('er') && c.length > 2) {
          outSet.add(c.slice(0, -2) + 'r');
        }
      });
    }
  }

  function getWordVariants(word, pinyin) {
    const hanziList = new Set();
    const pinyinList = new Set();
    const w = String(word || '').trim();

    if (w) {
      const parenMatch = w.match(/^([^\(（]+?)\s*[\(（]([^\)）]+)[\)）]\s*$/);
      if (parenMatch) {
        const head = parenMatch[1].trim();
        const inside = parenMatch[2].trim();
        const insideClean = cleanPinyin(inside);
        if (POS_PAREN_RE.test(inside) || POS_PAREN_RE.test(insideClean)) {
          if (head) hanziList.add(head);
          hanziList.add(w);
        } else {
          if (inside) hanziList.add(inside); // "哪儿"
          if (head) hanziList.add(head);     // "哪"
          hanziList.add(w);
          const stripped = w.replace(/[\(（\)）\s]/g, '').trim();
          if (stripped) hanziList.add(stripped);
        }
      } else {
        hanziList.add(w);
      }
      w.split(/[/、,;]+/).map(s => s.trim()).filter(Boolean).forEach(part => {
        const pNoPos = part.replace(/[\(（]([^\)）]+)[\)）]/g, (_, inner) => {
          const ic = cleanPinyin(inner);
          return (POS_PAREN_RE.test(inner.trim()) || POS_PAREN_RE.test(ic)) ? '' : inner;
        }).trim();
        if (pNoPos && pNoPos !== part) hanziList.add(pNoPos);
        hanziList.add(part);
      });
    }

    if (pinyin) {
      const pStr = String(pinyin).trim();
      const parenMatch = pStr.match(/^([^\(（]+?)\s*[\(（]([^\)）]+)[\)）]\s*$/);
      if (parenMatch) {
        const pHead = parenMatch[1].trim();
        const pInside = parenMatch[2].trim();
        const pInsideClean = cleanPinyin(pInside);
        if (POS_PAREN_RE.test(pInside.replace(/\s+/g, '')) || POS_PAREN_RE.test(pInsideClean)) {
          pHead.split(/[/,;]+/).filter(Boolean).forEach(part => addPinyinPieces(part, w, pinyinList));
        } else {
          pInside.split(/[/,;]+/).filter(Boolean).forEach(part => addPinyinPieces(part, w, pinyinList));
          pHead.split(/[/,;]+/).filter(Boolean).forEach(part => addPinyinPieces(part, w, pinyinList));
          const cleanFull = cleanPinyin(pStr);
          if (cleanFull) pinyinList.add(cleanFull);
        }
      } else {
        pStr.split(/[/,;]+/).filter(Boolean).forEach(part => {
          addPinyinPieces(part, w, pinyinList);
        });
        const strippedParens = pStr.replace(/[\(（\)）]/g, ' ').trim();
        if (strippedParens !== pStr) {
          addPinyinPieces(strippedParens, w, pinyinList);
        }
      }
    }

    return {
      hanzi: Array.from(hanziList),
      pinyin: Array.from(pinyinList)
    };
  }

  function pickDisplayHanzi(variants, fallbackWord) {
    const clean = (variants.hanzi || []).find(h => !/[（()）]/.test(h));
    return clean || (variants.hanzi || [])[0] || String(fallbackWord || '').trim();
  }

  // Get words for selected HSK level
  function getLevelWords(lvl) {
    const list = window.hskData?.[lvl] || [];
    if (Array.isArray(list) && list.length) {
      return [...list].sort(() => Math.random() - 0.5);
    }
    return [
      { word: '你好', pinyin: 'nǐ hǎo', meaning: 'xin chào' },
      { word: '谢谢', pinyin: 'xièxie', meaning: 'cảm ơn' },
      { word: '再见', pinyin: 'zàijiàn', meaning: 'tạm biệt' },
      { word: '苹果', pinyin: 'píngguǒ', meaning: 'quả táo' },
      { word: '吃', pinyin: 'chī', meaning: 'ăn' },
      { word: '喝', pinyin: 'hē', meaning: 'uống' },
      { word: '茶', pinyin: 'chá', meaning: 'trà' },
      { word: '水', pinyin: 'shuǐ', meaning: 'nước' },
      { word: '学校', pinyin: 'xuéxiào', meaning: 'trường học' },
      { word: '老师', pinyin: 'lǎoshī', meaning: 'thầy cô' }
    ];
  }

  function initPinyinGame(container, hskLevel = '1', speedMode = 'slow') {
    STATE.level = String(hskLevel || '1');
    STATE.speedMode = speedMode in SPEED_PRESETS ? speedMode : 'slow';
    STATE.score = 0;
    STATE.combo = 0;
    STATE.maxCombo = 0;
    STATE.lives = 3;
    STATE.wordsCleared = 0;
    STATE.missedWords = [];
    STATE.isProcessingMatch = false;
    STATE.lastCompletedPinyin = '';
    STATE.lastCompletedWord = '';

    // Apply base speed (slower by default per user request)
    const base = SPEED_PRESETS[STATE.speedMode].base;
    STATE.fallSpeed = base;
    STATE.wordPool = getLevelWords(STATE.level);

    renderGameUi(container);
    bindEvents();
    spawnNextWord();
    startGameLoop();
  }

  function renderGameUi(container) {
    container.innerHTML = `
      <div class="panda-game-wrap" id="pinyin-game-arena">
        <!-- Top HUD -->
        <div class="panda-game-hud">
          <div class="hud-left">
            <button type="button" class="game-btn-icon" id="pg-btn-back" title="Về sảnh trò chơi">◀ Sảnh</button>
            <div class="hud-pill hud-level" title="Chọn cấp độ HSK">
              <span class="hud-label">HSK:</span>
              <select id="pg-level-select" class="hud-select">
                <option value="1" ${STATE.level === '1' ? 'selected' : ''}>HSK 1</option>
                <option value="2" ${STATE.level === '2' ? 'selected' : ''}>HSK 2</option>
                <option value="3" ${STATE.level === '3' ? 'selected' : ''}>HSK 3</option>
                <option value="4" ${STATE.level === '4' ? 'selected' : ''}>HSK 4</option>
                <option value="5" ${STATE.level === '5' ? 'selected' : ''}>HSK 5</option>
                <option value="6" ${STATE.level === '6' ? 'selected' : ''}>HSK 6</option>
              </select>
            </div>
            <!-- Speed Control -->
            <div class="hud-pill hud-speed" title="Tốc độ rơi chữ">
              <span class="hud-label">Tốc độ:</span>
              <select id="pg-speed-select" class="hud-select">
                <option value="slow" ${STATE.speedMode === 'slow' ? 'selected' : ''}>🐢 Chậm</option>
                <option value="medium" ${STATE.speedMode === 'medium' ? 'selected' : ''}>🚶 Vừa</option>
                <option value="fast" ${STATE.speedMode === 'fast' ? 'selected' : ''}>🏃 Nhanh</option>
              </select>
            </div>
            <div class="hud-pill hud-lives" id="pg-lives" title="Số mạng còn lại">
              ❤️❤️❤️
            </div>
          </div>

          <div class="hud-center">
            <div class="hud-score-board">
              <span class="hud-score-label">ĐIỂM</span>
              <span class="hud-score-val" id="pg-score">0</span>
            </div>
            <div class="hud-combo-badge" id="pg-combo" style="display:none;">
              Combo x<span id="pg-combo-val">1</span>! 🔥
            </div>
          </div>

          <div class="hud-right">
            <button type="button" class="game-btn-icon" id="pg-btn-mute" title="Bật/Tắt âm thanh">🔊</button>
            <button type="button" class="game-btn-icon" id="pg-btn-restart" title="Chơi lại từ đầu">🔄</button>
          </div>
        </div>

        <!-- Main Falling Arena -->
        <div class="panda-falling-stage" id="pg-stage">
          <!-- Sky / Background elements -->
          <div class="stage-scenery">
            <div class="bamboo-stalk bamboo-left"></div>
            <div class="bamboo-stalk bamboo-right"></div>
            <div class="floating-clouds"></div>
          </div>

          <!-- Falling Word Target -->
          <div class="falling-target-card" id="pg-target-card" style="display:none;">
            <div class="target-lantern-hanger">🏮</div>
            <div class="target-hanzi" id="pg-target-hanzi">--</div>
            <div class="target-pinyin-guide" id="pg-target-pinyin">
              <span class="typed-part" id="pg-typed-part"></span><span class="untyped-part" id="pg-untyped-part">--</span>
            </div>
            <div class="target-meaning" id="pg-target-meaning">--</div>
          </div>

          <!-- Ground Baseline Barrier (Nếu chữ rơi chạm đây sẽ mất mạng) -->
          <div class="stage-ground-barrier">
            <div class="barrier-warning-line"></div>
            <div class="ground-bamboo-fence"></div>
          </div>

          <!-- Panda Ninja Character Standing on Ground -->
          <div class="ninja-panda-character" id="pg-panda-char">
            ${GH.PandaArt?.getPandaSvg('idle') || '<div class="panda-fallback">🐼</div>'}
          </div>
        </div>

        <!-- Player Input Dock (Bottom) -->
        <div class="panda-input-dock">
          <!-- Hanzi Candidate Selector -->
          <div class="candidate-bar" id="pg-candidate-bar" style="display:none;">
            <span class="candidate-prompt">Chọn chữ Hán:</span>
            <button type="button" class="hanzi-candidate-btn" id="pg-candidate-btn">1. --</button>
          </div>

          <div class="input-wrapper">
            <input type="text" id="pg-user-input" class="pinyin-typing-input" 
              placeholder="Gõ pinyin chọn chữ Hán (vd: 送, 你好)..." 
              autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" />
            <button type="button" class="input-clear-btn" id="pg-btn-clear" title="Xóa gõ lại">✕</button>
          </div>
          <div class="input-hint">
            💡 <b>Mẹo:</b> Dùng bàn phím tiếng Trung gõ Pinyin rồi chọn đúng chữ Hán (hoặc bấm phím cách) để hiện chữ Hán, Gấu Trúc sẽ bắn phi tiêu nổ chữ!
          </div>
        </div>
      </div>
    `;
  }

  function bindEvents() {
    const input = document.getElementById('pg-user-input');
    const candidateBtn = document.getElementById('pg-candidate-btn');

    if (candidateBtn) {
      candidateBtn.addEventListener('click', () => {
        const variants = getWordVariants(STATE.currentWord?.word, STATE.currentWord?.pinyin);
        const targetWord = pickDisplayHanzi(variants, STATE.currentWord?.word);
        commitHanziMatch(targetWord);
      });
    }

    if (input) {
      let isComposing = false;
      input.focus();
      input.addEventListener('compositionstart', () => {
        isComposing = true;
      });
      input.addEventListener('input', (e) => {
        if (isComposing || e.isComposing) {
          updateTypingPreview(input.value || '');
          return;
        }
        handleUserInput(e);
      });
      input.addEventListener('compositionend', () => {
        isComposing = false;
        setTimeout(() => handleUserInput({ target: input }), 0);
      });

      // Bấm phím cách (Space) hoặc Enter để chọn chữ Hán khi đã gõ đúng Pinyin
      input.addEventListener('keydown', (e) => {
        if (isComposing || e.isComposing) return;
        if (e.key === ' ' || e.code === 'Space' || e.keyCode === 32 || e.key === 'Enter') {
          const val = input.value || '';
          const variants = getWordVariants(STATE.currentWord?.word, STATE.currentWord?.pinyin);
          const cleanUser = cleanPinyin(val);
          const targetWord = pickDisplayHanzi(variants, STATE.currentWord?.word);

          const sortedHanzi = variants.hanzi.slice().sort((a, b) => b.length - a.length);
          const matchedHanzi = sortedHanzi.find(h => val.trim() === h || val.trim().endsWith(h));
          if (matchedHanzi) {
            e.preventDefault();
            commitHanziMatch(matchedHanzi);
          } else if (variants.pinyin.some(p => cleanUser === p && p.length > 0)) {
            e.preventDefault();
            commitHanziMatch(targetWord);
          }
        }
      });

      // Ngăn chặn layout nhảy dựng che mất sân khấu khi mở bàn phím trên điện thoại
      input.addEventListener('focus', () => {
        const container = document.getElementById('pg-container');
        if (container) {
          try {
            window.scrollTo({ top: Math.max(0, container.offsetTop - 8), behavior: 'smooth' });
          } catch (e) {}
        }
      });

      // Auto focus input when clicking stage on mobile / tablet
      document.getElementById('pg-stage')?.addEventListener('click', () => {
        try {
          input.focus({ preventScroll: true });
        } catch (e) {
          input.focus();
        }
      });
    }

    document.getElementById('pg-btn-clear')?.addEventListener('click', () => {
      if (input) {
        forceWipeInput(input);
        setTimeout(() => {
          if (input) {
            input.value = '';
            input.focus();
          }
        }, 30);
      }
    });

    document.getElementById('pg-level-select')?.addEventListener('change', (e) => {
      stopGameLoop();
      initPinyinGame(document.getElementById('game-mode'), e.target.value, STATE.speedMode);
    });

    document.getElementById('pg-speed-select')?.addEventListener('change', (e) => {
      STATE.speedMode = e.target.value;
      const base = SPEED_PRESETS[STATE.speedMode].base;
      STATE.fallSpeed = base;
    });

    document.getElementById('pg-btn-restart')?.addEventListener('click', () => {
      stopGameLoop();
      initPinyinGame(document.getElementById('game-mode'), STATE.level, STATE.speedMode);
    });

    document.getElementById('pg-btn-mute')?.addEventListener('click', (e) => {
      const isMuted = !GH.PandaSFX?.isMuted();
      GH.PandaSFX?.setMuted(isMuted);
      e.currentTarget.textContent = isMuted ? '🔇' : '🔊';
    });

    document.getElementById('pg-btn-back')?.addEventListener('click', () => {
      stopGameLoop();
      if (window.GH_GameHub?.renderHub) {
        window.GH_GameHub.renderHub(document.getElementById('game-mode'));
      }
    });
  }

  function spawnNextWord() {
    if (!STATE.active && STATE.lives <= 0) return;

    if (!STATE.wordPool.length) {
      STATE.wordPool = getLevelWords(STATE.level);
    }
    const item = STATE.wordPool.pop();
    STATE.currentWord = item;
    STATE.isProcessingMatch = false;

    const card = document.getElementById('pg-target-card');
    const hanziEl = document.getElementById('pg-target-hanzi');
    const meaningEl = document.getElementById('pg-target-meaning');
    const input = document.getElementById('pg-user-input');
    const candidateBar = document.getElementById('pg-candidate-bar');

    if (candidateBar) candidateBar.style.display = 'none';

    if (!card || !hanziEl || !item) return;

    hanziEl.textContent = item.word || '';
    meaningEl.textContent = item.meaning || '';
    updateTypingPreview('');

    // Reset input completely - pristine blank slate for new word
    if (input) {
      forceWipeInput(input);
      setTimeout(() => {
        if (input && STATE.active) {
          input.value = '';
          input.defaultValue = '';
          input.classList.remove('has-error');
          try {
            input.focus({ preventScroll: true });
          } catch (e) {
            input.focus();
          }
        }
      }, 40);
    }

    // Set starting position at top with random horizontal offset
    const stage = document.getElementById('pg-stage');
    const stageWidth = stage ? stage.clientWidth : 400;
    const cardWidth = card.offsetWidth || 150;
    const minX = 14;
    const maxX = Math.max(minX, stageWidth - cardWidth - 14);
    const randomX = minX + Math.random() * (maxX - minX);

    STATE.targetY = 10;
    card.style.left = `${randomX}px`;
    card.style.top = `${STATE.targetY}px`;
    card.style.display = 'flex';
    card.classList.remove('target-exploding', 'target-danger');

    // Reset Panda to Idle state
    setPandaState('idle');
  }

  function updateTypingPreview(userVal) {
    if (!STATE.currentWord) return;
    const cleanUser = cleanPinyin(userVal);
    const variants = getWordVariants(STATE.currentWord?.word, STATE.currentWord?.pinyin);
    const rawTarget = STATE.currentWord?.pinyin || '';
    const input = document.getElementById('pg-user-input');

    const typedPart = document.getElementById('pg-typed-part');
    const untypedPart = document.getElementById('pg-untyped-part');

    if (!typedPart || !untypedPart) return;

    const matchedPinyinPrefix = variants.pinyin.find(p => p.startsWith(cleanUser));
    if (matchedPinyinPrefix && cleanUser.length > 0) {
      typedPart.textContent = rawTarget.slice(0, cleanUser.length);
      untypedPart.textContent = rawTarget.slice(cleanUser.length);
      typedPart.style.color = '#10b981'; // Green matched
      if (input) input.classList.remove('has-error');
    } else if (cleanUser.length > 0 && !matchedPinyinPrefix) {
      typedPart.textContent = '';
      untypedPart.textContent = rawTarget;
      typedPart.style.color = '';
      if (input) input.classList.add('has-error');
    } else {
      typedPart.textContent = '';
      untypedPart.textContent = rawTarget;
      typedPart.style.color = '';
      if (input) input.classList.remove('has-error');
    }
  }

  function forceWipeInput(input) {
    if (!input) return;
    input.value = '';
    input.defaultValue = '';
    try { input.setSelectionRange(0, 0); } catch (e) {}
    setTimeout(() => { if (input) { input.value = ''; input.defaultValue = ''; } }, 0);
    setTimeout(() => { if (input) { input.value = ''; input.defaultValue = ''; } }, 30);
    setTimeout(() => { if (input) { input.value = ''; input.defaultValue = ''; } }, 80);
  }

  function commitHanziMatch(targetWord) {
    if (!STATE.active || !STATE.currentWord || STATE.isProcessingMatch) return;
    STATE.isProcessingMatch = true;

    const input = document.getElementById('pg-user-input');
    const candidateBar = document.getElementById('pg-candidate-bar');
    if (candidateBar) candidateBar.style.display = 'none';

    // 1. HIỆN HẲN CHỮ HÁN RA RÕ RÀNG TRONG Ô NHẬP!
    if (input) {
      input.value = targetWord;
      input.defaultValue = targetWord;
      updateTypingPreview(targetWord);
    }

    // 2. KHI PHÁT HIỆN ĐÚNG CHỮ HÁN THÌ MỚI BẮN PHI TIÊU LÊN!
    // Trễ 120ms để người dùng nhìn thấy rõ chữ Hán đã xuất hiện
    setTimeout(() => {
      onWordTypedSuccess();
    }, 120);
  }

  function handleUserInput(e) {
    if (!STATE.active || !STATE.currentWord) return;

    const input = e.target;

    // Trong lúc phi tiêu đang bay thì lập tức xóa sạch input
    if (STATE.isProcessingMatch) {
      forceWipeInput(input);
      return;
    }

    let val = input.value || '';

    // Nếu người dùng bấm phím cách khi ô trống hoặc chỉ có dấu cách -> xóa sạch ngay lập tức
    if (!val.trim()) {
      input.value = '';
      updateTypingPreview('');
      const bar = document.getElementById('pg-candidate-bar');
      if (bar) bar.style.display = 'none';
      return;
    }

    const variants = getWordVariants(STATE.currentWord.word, STATE.currentWord.pinyin);
    const targetWord = pickDisplayHanzi(variants, STATE.currentWord.word);
    const candidateBar = document.getElementById('pg-candidate-bar');
    const candidateBtn = document.getElementById('pg-candidate-btn');

    // KIỂM TRA CHỮ HÁN ĐỌNG LẠI (như trong ảnh lỗi: "游泳隐形心"):
    // Nếu trong ô nhập có ký tự chữ Hán mà không khớp với bất kỳ biến thể nào của từ mục tiêu:
    // Đây 100% là chữ đọng lại của các từ trước -> XÓA SẠCH NGAY LẬP TỨC!
    const matchesAnyTarget = variants.hanzi.some(h => val.includes(h) || h.startsWith(val.trim()) || val.trim().startsWith(h));
    if (/[\u4e00-\u9fa5]/.test(val) && !matchesAnyTarget) {
      forceWipeInput(input);
      updateTypingPreview('');
      if (candidateBar) candidateBar.style.display = 'none';
      return;
    }

    // NẾU Ô NHẬP ĐÃ CHỨA ĐÚNG CHỮ HÁN (ưu tiên biến thể dài hơn như "哪儿" trước "哪"):
    const sortedHanzi = variants.hanzi.slice().sort((a, b) => b.length - a.length);
    const matchedHanzi = sortedHanzi.find(h => val.trim() === h || val.trim().endsWith(h));
    if (matchedHanzi) {
      commitHanziMatch(matchedHanzi);
      return;
    }

    // NẾU ĐANG GÕ PINYIN (chữ cái Latin):
    let cleanUser = cleanPinyin(val);
    updateTypingPreview(val);

    // Khi gõ đúng bất kỳ Pinyin nào của từ mục tiêu:
    const isPinyinMatched = variants.pinyin.some(p => cleanUser === p && p.length > 0);
    if (isPinyinMatched) {
      // Nếu người dùng gõ thêm dấu cách (trên bàn phím ảo điện thoại hoặc phím cứng):
      if (val.endsWith(' ') || val.endsWith('　')) {
        commitHanziMatch(targetWord);
        return;
      }

      // Hiển thị thanh gợi ý chữ Hán để bấm chọn chữ Hán!
      if (candidateBar && candidateBtn) {
        candidateBar.style.display = 'flex';
        candidateBtn.textContent = '1. ' + targetWord;
      }
    } else {
      if (candidateBar) candidateBar.style.display = 'none';
    }
  }

  function onWordTypedSuccess() {
    const card = document.getElementById('pg-target-card');
    const panda = document.getElementById('pg-panda-char');
    const input = document.getElementById('pg-user-input');
    const candidateBar = document.getElementById('pg-candidate-bar');
    if (candidateBar) candidateBar.style.display = 'none';

    if (!card || !panda) return;

    // Lưu lại cả Hán tự và Pinyin của từ vừa hoàn thành để chống dính cho cả 2 loại bàn phím
    STATE.lastCompletedPinyin = cleanPinyin(STATE.currentWord?.pinyin || '');
    STATE.lastCompletedWord = (STATE.currentWord?.word || '').trim();

    // 1. Panda throws dart
    setPandaState('throw');

    // 2. Tự động xóa sạch chữ triệt để và hủy phiên gõ của dấu cách/IME
    forceWipeInput(input);
    updateTypingPreview('');

    // 3. Launch flying Shuriken projectile
    GH.PandaArt?.throwShuriken(panda, card, () => {
      // Shuriken arrived at target!
      card.classList.add('target-exploding');

      // Pronounce Chinese word with single-voice engine
      if (STATE.currentWord?.word) {
        window.GH_Audio?.play?.(STATE.currentWord.word);
      }

      // Increment Combo and Score
      STATE.combo++;
      if (STATE.combo > STATE.maxCombo) STATE.maxCombo = STATE.combo;
      const pts = 100 * STATE.combo;
      STATE.score += pts;
      STATE.wordsCleared++;

      // Sound chime
      GH.PandaSFX?.playChime?.(STATE.combo);

      // Update HUD
      updateHud();

      // Show Celebrate Panda if combo >= 3
      if (STATE.combo >= 3) {
        setPandaState('celebrate');
      }

      // Hide card and spawn next word after short impact pause
      setTimeout(() => {
        card.style.display = 'none';
        // Gentle, bounded speed scaling so it never gets too fast
        const base = SPEED_PRESETS[STATE.speedMode].base;
        STATE.fallSpeed = Math.min(base * 1.35, STATE.fallSpeed + 0.008);
        spawnNextWord();
      }, 260);
    });
  }

  function onWordMissed() {
    STATE.lives--;
    STATE.combo = 0;
    if (STATE.currentWord) {
      STATE.missedWords.push(STATE.currentWord);
    }

    GH.PandaSFX?.playMiss?.();
    updateHud();

    const card = document.getElementById('pg-target-card');
    if (card) {
      card.classList.add('target-exploding');
      setTimeout(() => {
        card.style.display = 'none';
        if (STATE.lives <= 0) {
          triggerGameOver();
        } else {
          spawnNextWord();
        }
      }, 350);
    } else if (STATE.lives <= 0) {
      triggerGameOver();
    }
  }

  function setPandaState(state) {
    const panda = document.getElementById('pg-panda-char');
    if (!panda) return;
    panda.innerHTML = GH.PandaArt?.getPandaSvg(state) || '<div class="panda-fallback">🐼</div>';
  }

  function updateHud() {
    const scoreEl = document.getElementById('pg-score');
    const comboWrap = document.getElementById('pg-combo');
    const comboVal = document.getElementById('pg-combo-val');
    const livesEl = document.getElementById('pg-lives');

    if (scoreEl) scoreEl.textContent = STATE.score;

    if (comboWrap && comboVal) {
      if (STATE.combo >= 2) {
        comboWrap.style.display = 'inline-flex';
        comboVal.textContent = STATE.combo;
        comboWrap.classList.add('combo-bump');
        setTimeout(() => comboWrap.classList.remove('combo-bump'), 300);
      } else {
        comboWrap.style.display = 'none';
      }
    }

    if (livesEl) {
      livesEl.textContent = '❤️'.repeat(Math.max(0, STATE.lives)) + '🖤'.repeat(Math.max(0, 3 - STATE.lives));
    }
  }

  function startGameLoop() {
    STATE.active = true;
    let lastTime = performance.now();

    function loop(now) {
      if (!STATE.active) return;
      const dt = Math.min(32, now - lastTime) / 16.66; // Normalize to 60fps
      lastTime = now;

      const card = document.getElementById('pg-target-card');
      const stage = document.getElementById('pg-stage');

      if (card && stage && card.style.display !== 'none' && !card.classList.contains('target-exploding')) {
        STATE.targetY += STATE.fallSpeed * dt;
        card.style.top = `${STATE.targetY}px`;

        const barrierY = stage.clientHeight - 95; // Barrier line height
        if (STATE.targetY > barrierY - 60) {
          card.classList.add('target-danger');
        }

        if (STATE.targetY >= barrierY) {
          // Hit the baseline barrier!
          onWordMissed();
        }
      }

      STATE.animFrameId = requestAnimationFrame(loop);
    }

    STATE.animFrameId = requestAnimationFrame(loop);
  }

  function stopGameLoop() {
    STATE.active = false;
    if (STATE.animFrameId) {
      cancelAnimationFrame(STATE.animFrameId);
      STATE.animFrameId = null;
    }
  }

  function triggerGameOver() {
    stopGameLoop();
    GH.PandaSFX?.playGameOver?.();

    // Reward XP to player profile
    const earnedXp = STATE.score > 0 ? Math.max(5, Math.floor(STATE.score / 15)) : 0;
    if (earnedXp > 0) {
      if (GH.progress?.addXp) GH.progress.addXp(earnedXp, 'Chơi game Phi Tiêu Pinyin');
      else if (GH.progress?.addXP) GH.progress.addXP(earnedXp, 'Chơi game Phi Tiêu Pinyin');
    }

    const modal = document.createElement('div');
    modal.className = 'panda-game-modal';
    modal.innerHTML = `
      <div class="modal-card">
        <div class="modal-emoji">🐼💥</div>
        <h2>Hết Mạng Rồi!</h2>
        <p>Gấu Trúc Ninja đã chiến đấu rất dũng cảm!</p>

        <div class="game-results-box">
          <div class="res-stat">
            <small>ĐIỂM SỐ</small>
            <b>${STATE.score}</b>
          </div>
          <div class="res-stat">
            <small>TỪ ĐÃ NỔ</small>
            <b>${STATE.wordsCleared} từ</b>
          </div>
          <div class="res-stat">
            <small>MAX COMBO</small>
            <b>x${STATE.maxCombo}</b>
          </div>
          <div class="res-stat">
            <small>XP NHẬN ĐƯỢC</small>
            <b style="color:#059669;">+${earnedXp} XP</b>
          </div>
        </div>

        ${STATE.missedWords.length ? `
          <div class="missed-words-box">
            <span>Từ cần ghi nhớ lại:</span>
            <div class="missed-tags">
              ${STATE.missedWords.slice(0, 5).map(w => `<span class="tag">${w.word} (${w.pinyin})</span>`).join('')}
            </div>
          </div>
        ` : ''}

        <div class="modal-actions">
          <button type="button" class="game-btn primary" id="pg-modal-retry">🔄 Chơi lại</button>
          <button type="button" class="game-btn secondary" id="pg-modal-hub">🏠 Về Sảnh Game</button>
        </div>
      </div>
    `;

    document.body.appendChild(modal);

    modal.querySelector('#pg-modal-retry')?.addEventListener('click', () => {
      modal.remove();
      initPinyinGame(document.getElementById('game-mode'), STATE.level, STATE.speedMode);
    });

    modal.querySelector('#pg-modal-hub')?.addEventListener('click', () => {
      modal.remove();
      if (window.GH_GameHub?.renderHub) {
        window.GH_GameHub.renderHub(document.getElementById('game-mode'));
      }
    });
  }

  GH.PinyinGame = {
    start: initPinyinGame,
    stop: stopGameLoop
  };
})();
