/**
 * AnesFlow — Main Application Controller
 * 折りたたみ対応チェックリスト / 5分・30分維持デュアルサイクル / 一時接続薬剤トラッカー / こっそり薬剤検算
 */

(() => {
  'use strict';

  const STORAGE_KEY = 'anesflow_state_v1';
  const DATA = window.ANES_DATA;
  const AUDIO = window.ANES_AUDIO;

  // =========================================================================
  // Default State & Persistence
  // =========================================================================
  function createDefaultState() {
    return {
      caseStartAt: Date.now(),
      appMode: 'normal', // 'normal' | 'handover'
      currentPhase: 'intubation',
      checked: {},
      handoverChecked: {},
      handoverFilter: 'all',
      tubeDepth: '',
      customItems: {}, // { [phaseId]: [{ id, text, sub, speech }] }
      removedIds: [],
      editMode: false,

      // Maintenance 5m & 30m independent timers
      maint5: { running: false, durationSec: 5 * 60, remainSec: 5 * 60, lastTick: null, alerted: false, cycles: 0 },
      maint30: { running: false, durationSec: 30 * 60, remainSec: 30 * 60, lastTick: null, alerted: false, cycles: 0 },

      // NMBA count-up timer (60s / 90s alerts)
      nmba: { running: false, startedAt: null, elapsedSec: 0, alerted60: false, alerted90: false },

      // Temporary connected lines / medications
      activeLines: [],

      // Quiet timeline log
      logs: [{ time: formatClock(new Date()), text: '症例スタート' }],

      // Stealth Rx settings
      rx: {
        weight: 60,
        height: 165,
        sex: 'M',
        pedsAge: 5,
        remiConc: 0.1, // mg/mL (2mg/20mL)
        tab: 'induction'
      },

      // UI Preferences
      prefs: {
        audioMode: 'voice',
        speechRate: 1.2,
        autoReadNext: true,
        sinkDone: true,
        theme: 'dark',
        flexStand: false
      }
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return createDefaultState();
      const parsed = JSON.parse(raw);
      const base = createDefaultState();
      return {
        ...base,
        ...parsed,
        maint5: { ...base.maint5, ...(parsed.maint5 || {}) },
        maint30: { ...base.maint30, ...(parsed.maint30 || {}) },
        nmba: { ...base.nmba, ...(parsed.nmba || {}) },
        rx: { ...base.rx, ...(parsed.rx || {}) },
        prefs: { ...base.prefs, ...(parsed.prefs || {}) }
      };
    } catch (_) {
      return createDefaultState();
    }
  }

  let state = loadState();
  let desktopPresetsExpanded = false;
  let openDrawerId = null;

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_) {}
  }

  // =========================================================================
  // Formatting & Helpers
  // =========================================================================
  function formatClock(date) {
    const h = String(date.getHours()).padStart(2, '0');
    const m = String(date.getMinutes()).padStart(2, '0');
    return `${h}:${m}`;
  }

  function formatMMSS(totalSec) {
    const neg = totalSec < 0;
    const abs = Math.abs(Math.floor(totalSec));
    const h = Math.floor(abs / 3600);
    const m = Math.floor((abs % 3600) / 60);
    const s = abs % 60;
    const prefix = neg ? '-' : '';
    if (h > 0) {
      return `${prefix}${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }
    return `${prefix}${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function uid(prefix = 'id') {
    return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function addLog(text) {
    state.logs.unshift({ time: formatClock(new Date()), text });
    if (state.logs.length > 60) state.logs.length = 60;
    renderTimeline();
  }

  function showToast(message, variant = '') {
    const stack = document.getElementById('toast-stack');
    if (!stack) return;
    const el = document.createElement('div');
    el.className = `toast ${variant ? 'is-' + variant : ''}`;
    el.innerHTML = `<span>${escapeHtml(message)}</span>`;
    stack.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(-8px)';
      el.style.transition = 'opacity 0.2s, transform 0.2s';
      setTimeout(() => el.remove(), 220);
    }, 3400);
  }

  // =========================================================================
  // Phase Items Resolution
  // =========================================================================
  function getPhaseById(phaseId) {
    return DATA.phases.find((p) => p.id === phaseId) || DATA.phases[0];
  }

  function getItemsForList(phaseId, baseItems, customKey = phaseId) {
    const removed = new Set(state.removedIds || []);
    const merged = [
      ...baseItems.filter((it) => !removed.has(it.id)),
      ...((state.customItems && state.customItems[customKey]) || [])
    ];
    return merged;
  }

  function getPhaseProgress(phase) {
    if (phase.isMaintenance) {
      const sItems = getItemsForList(phase.id, phase.shortItems, 'maint_short');
      const lItems = getItemsForList(phase.id, phase.longItems, 'maint_long');
      const all = [...sItems, ...lItems];
      const done = all.filter((it) => state.checked[it.id]).length;
      return { done, total: all.length };
    }
    const items = getItemsForList(phase.id, phase.items);
    const done = items.filter((it) => state.checked[it.id]).length;
    return { done, total: items.length };
  }

  // =========================================================================
  // Active Lines (Temporary Connected Meds) Engine
  // =========================================================================
  function addLineFromPreset(presetId) {
    const preset = DATA.linePresets.find((p) => p.id === presetId);
    if (!preset) return;

    // Prevent duplicate remi_pause state
    if (preset.id === 'remi_pause') {
      const existing = state.activeLines.find((l) => l.presetId === 'remi_pause');
      if (existing) {
        showToast('「レミ一時OFF中」はすでに追跡中です', 'warn');
        return;
      }
    }

    const now = Date.now();
    const line = {
      id: uid('line'),
      presetId: preset.id,
      name: preset.name,
      category: preset.category,
      mode: preset.mode,
      startedAt: now,
      doseCount: 1,
      stage: preset.mode === 'abx_two_stage' ? 'infusing' : 'active',
      targetAt:
        preset.mode === 'countup'
          ? now + (preset.warnMin || 12) * 60000
          : now + (preset.infuseMin || 15) * 60000,
      redoseTargetAt:
        preset.mode === 'abx_two_stage' ? now + (preset.redoseMin || 180) * 60000 : null,
      infuseMin: preset.infuseMin || 15,
      redoseMin: preset.redoseMin || 180,
      warnMin: preset.warnMin || 12,
      alerted: false
    };

    state.activeLines.unshift(line);
    addLog(`開始: ${line.name}`);
    AUDIO.tone('tap');
    showToast(`${line.name} をトラッカーに追加`);
    saveState();
    renderAllLivePanels();
    renderPhaseContent();
  }

  function addCustomLine(name, minutes) {
    const clean = name.trim();
    const mins = Math.max(1, Math.min(360, Number(minutes) || 20));
    if (!clean) return;
    const now = Date.now();
    state.activeLines.unshift({
      id: uid('line'),
      presetId: 'custom',
      name: clean,
      category: 'drip',
      mode: 'countdown',
      startedAt: now,
      doseCount: 1,
      stage: 'active',
      targetAt: now + mins * 60000,
      infuseMin: mins,
      alerted: false
    });
    addLog(`開始: ${clean}（${mins}分）`);
    AUDIO.tone('tap');
    showToast(`${clean}（${mins}分）を追加`);
    saveState();
    renderAllLivePanels();
    renderPhaseContent();
  }

  function advanceAbxLine(lineId) {
    const line = state.activeLines.find((l) => l.id === lineId);
    if (!line || line.mode !== 'abx_two_stage') return;
    const now = Date.now();

    if (line.stage === 'infusing') {
      line.stage = 'waiting_redose';
      line.alerted = false;
      line.targetAt = line.redoseTargetAt || now + line.redoseMin * 60000;
      addLog(`投与終了/フラッシュ済: ${line.name}（${line.doseCount}回目）`);
      AUDIO.tone('check');
      AUDIO.speak(`${line.name}、終了確認。次回再投与までカウントします`);
      showToast(`${line.name}: 次回再投与タイマーへ切替`);
    } else {
      line.doseCount = (line.doseCount || 1) + 1;
      line.stage = 'infusing';
      line.startedAt = now;
      line.targetAt = now + line.infuseMin * 60000;
      line.redoseTargetAt = now + line.redoseMin * 60000;
      line.alerted = false;
      addLog(`再投与開始: ${line.name}（${line.doseCount}回目）`);
      AUDIO.tone('check');
      AUDIO.speak(`${line.name}、${line.doseCount}回目を開始`);
      showToast(`${line.name} ${line.doseCount}回目 開始`);
    }
    saveState();
    renderAllLivePanels();
    renderPhaseContent();
  }

  function resetCountdownLine(lineId) {
    const line = state.activeLines.find((l) => l.id === lineId);
    if (!line) return;
    const now = Date.now();
    line.startedAt = now;
    line.targetAt = now + (line.infuseMin || 30) * 60000;
    line.alerted = false;
    addLog(`確認・継続: ${line.name}`);
    AUDIO.tone('check');
    saveState();
    renderAllLivePanels();
  }

  function removeLine(lineId, reason = '終了/抜去') {
    const idx = state.activeLines.findIndex((l) => l.id === lineId);
    if (idx === -1) return;
    const [removed] = state.activeLines.splice(idx, 1);
    addLog(`${reason}: ${removed.name}`);
    AUDIO.tone('check');
    saveState();
    renderAllLivePanels();
    renderPhaseContent();
  }

  function getLineComputed(line, now) {
    if (line.mode === 'countup') {
      const elapsedSec = Math.max(0, Math.floor((now - line.startedAt) / 1000));
      const warnSec = (line.warnMin || 12) * 60;
      const pct = Math.min(100, (elapsedSec / warnSec) * 100);
      return {
        label: '執刀前に再開確認',
        timeText: `+${formatMMSS(elapsedSec)}`,
        pct,
        status: elapsedSec >= warnSec ? 'overdue' : 'warn',
        isDue: elapsedSec >= warnSec
      };
    }

    const remainSec = Math.ceil((line.targetAt - now) / 1000);
    const totalSec =
      line.stage === 'waiting_redose'
        ? (line.redoseMin || 180) * 60
        : (line.infuseMin || 15) * 60;
    const pct = Math.max(0, Math.min(100, ((totalSec - Math.max(0, remainSec)) / totalSec) * 100));

    let label = '投与中・終了確認まで';
    if (line.mode === 'abx_two_stage') {
      label =
        line.stage === 'infusing'
          ? `${line.doseCount}回目 投与中（空・フラッシュ確認）`
          : `次回再投与まで（${line.doseCount}回目済）`;
    } else if (line.presetId === 'vaso') {
      label = '接続中（残量・継続確認）';
    } else if (line.presetId === 'rbc') {
      label = '輸血中（速度・副反応確認）';
    }

    const isDue = remainSec <= 0;
    const isWarn = !isDue && remainSec <= 120;
    return {
      label,
      timeText: isDue ? `超過 ${formatMMSS(Math.abs(remainSec))}` : formatMMSS(remainSec),
      pct,
      status: isDue ? 'overdue' : isWarn ? 'warn' : 'ok',
      isDue
    };
  }

  // =========================================================================
  // Checklist Interactions & Workflow Linkages
  // =========================================================================
  function toggleItem(item, listItems, phaseTitle) {
    AUDIO.unlock();
    const nextVal = !state.checked[item.id];
    state.checked[item.id] = nextVal;

    if (nextVal) {
      addLog(`✓ ${item.text}`);

      // Special clinical workflow linkages
      if (item.action === 'start_nmba') {
        startNmbaTimer();
      } else if (item.action === 'add_remi_pause') {
        if (!state.activeLines.some((l) => l.presetId === 'remi_pause')) {
          addLineFromPreset('remi_pause');
        }
      } else if (item.action === 'resume_remi') {
        const remiLine = state.activeLines.find((l) => l.presetId === 'remi_pause');
        if (remiLine) {
          removeLine(remiLine.id, '再開完了');
          showToast('レミフェンタニル再開を確認しました');
        }
      }

      // Check remaining in current list for voice feedback
      const remaining = listItems.filter((it) => !state.checked[it.id]);
      if (remaining.length === 0) {
        AUDIO.tone('complete');
        AUDIO.speak(`${phaseTitle}、完了`);
      } else {
        AUDIO.tone('check');
        if (state.prefs.autoReadNext) {
          const nextItem = remaining[0];
          AUDIO.speak(`次、${nextItem.speech || nextItem.text}`);
        }
      }
    } else {
      AUDIO.tone('uncheck');
    }

    saveState();
    renderPhaseNav();
    renderPhaseContent();
    renderFooter();
    renderAllLivePanels();
  }

  function startNmbaTimer() {
    state.nmba = {
      running: true,
      startedAt: Date.now(),
      elapsedSec: 0,
      alerted60: false,
      alerted90: false
    };
    addLog('筋弛緩タイマー開始（60s / 90s通知）');
    showToast('筋弛緩タイマー開始（60秒・90秒で合図）');
    saveState();
    renderTimers();
    renderMobileStrip();
  }

  function toggleNmbaTimer() {
    AUDIO.unlock();
    if (state.nmba.running) {
      state.nmba.running = false;
      state.nmba.startedAt = null;
    } else {
      startNmbaTimer();
      return;
    }
    saveState();
    renderTimers();
    renderMobileStrip();
  }

  function toggleMaintTimer(key) {
    AUDIO.unlock();
    const t = state[key];
    if (t.running) {
      t.running = false;
      t.lastTick = null;
    } else {
      if (t.remainSec <= 0) {
        t.remainSec = t.durationSec;
        t.alerted = false;
      }
      t.running = true;
      t.lastTick = Date.now();
      AUDIO.tone('tap');
    }
    saveState();
    renderPhaseContent();
    renderTimers();
    renderMobileStrip();
  }

  function completeMaintCycle(kind) {
    AUDIO.unlock();
    const isShort = kind === 'short';
    const phase = getPhaseById('maintenance');
    const items = isShort
      ? getItemsForList('maintenance', phase.shortItems, 'maint_short')
      : getItemsForList('maintenance', phase.longItems, 'maint_long');
    items.forEach((it) => {
      state.checked[it.id] = false;
    });

    const t = isShort ? state.maint5 : state.maint30;
    t.cycles = (t.cycles || 0) + 1;
    t.remainSec = t.durationSec;
    t.alerted = false;
    t.running = true;
    t.lastTick = Date.now();

    const label = isShort ? '5分スキャン' : '30分メンテナンス';
    addLog(`✓ ${label}完了（${t.cycles}回目）→ 再カウント`);
    AUDIO.tone('complete');
    AUDIO.speak(`${label}完了、タイマーを再スタートしました`);
    showToast(`${label}完了・タイマー再開始`);

    saveState();
    renderPhaseNav();
    renderPhaseContent();
    renderFooter();
    renderTimers();
    renderMobileStrip();
  }

  // =========================================================================
  // 1-Second Live Tick Engine (Non-destructive DOM patching)
  // =========================================================================
  function tick() {
    const now = Date.now();
    let needsStructuralRender = false;

    // 1. Case elapsed clock
    const clockEl = document.getElementById('case-clock');
    if (clockEl) {
      const sec = Math.max(0, Math.floor((now - state.caseStartAt) / 1000));
      clockEl.textContent = formatMMSS(sec);
    }

    // 2. NMBA count-up timer
    if (state.nmba.running && state.nmba.startedAt) {
      const elapsed = Math.floor((now - state.nmba.startedAt) / 1000);
      state.nmba.elapsedSec = elapsed;
      if (elapsed >= 60 && !state.nmba.alerted60) {
        state.nmba.alerted60 = true;
        AUDIO.tone('remind');
        AUDIO.speak('筋弛緩、60秒経過');
        showToast('筋弛緩 60秒経過', 'warn');
        saveState();
      }
      if (elapsed >= 90 && !state.nmba.alerted90) {
        state.nmba.alerted90 = true;
        AUDIO.tone('remind');
        AUDIO.speak('筋弛緩、90秒経過');
        showToast('筋弛緩 90秒経過 — 挿管至適', 'warn');
        saveState();
      }
      if (elapsed >= 240) {
        // Auto-stop after 4 min to stay tidy
        state.nmba.running = false;
        needsStructuralRender = true;
      }
    }

    // 3. Maintenance 5m & 30m countdowns
    [
      { key: 'maint5', name: '5分チェック' },
      { key: 'maint30', name: '30分メンテナンス' }
    ].forEach(({ key, name }) => {
      const t = state[key];
      if (t.running && t.lastTick) {
        const delta = Math.floor((now - t.lastTick) / 1000);
        if (delta >= 1) {
          t.remainSec -= delta;
          t.lastTick += delta * 1000;
          if (t.remainSec <= 0 && !t.alerted) {
            t.alerted = true;
            AUDIO.tone('remind');
            AUDIO.speak(`${name}の時間です`);
            showToast(`${name}の時間です`, 'alert');
            needsStructuralRender = true;
            saveState();
          }
        }
      }
    });

    // 4. Active lines alerts
    state.activeLines.forEach((line) => {
      const c = getLineComputed(line, now);
      if (c.isDue && !line.alerted) {
        line.alerted = true;
        needsStructuralRender = true;
        saveState();
        AUDIO.tone('alert');
        if (line.presetId === 'remi_pause') {
          AUDIO.speak('レミフェンタニル一時オフ中です。執刀前の再開を確認してください');
          showToast('レミ一時OFF中：執刀前に再開を！', 'warn');
        } else if (line.mode === 'abx_two_stage' && line.stage === 'waiting_redose') {
          AUDIO.speak(`${line.name}、再投与の時間です`);
          showToast(`${line.name} 再投与の時間です`, 'alert');
        } else {
          AUDIO.speak(`${line.name}、終了とライン確認の時間です`);
          showToast(`${line.name} 終了・確認の時間`, 'alert');
        }
      }
    });

    if (needsStructuralRender) {
      renderAllLivePanels();
      if (state.currentPhase === 'maintenance') renderPhaseContent();
      return;
    }

    // Lightweight text/bar patching without recreating inputs
    patchLiveElements(now);
  }

  function patchLiveElements(now) {
    // Patch NMBA displays
    document.querySelectorAll('[data-live-nmba]').forEach((el) => {
      el.textContent = state.nmba.running || state.nmba.elapsedSec > 0 ? formatMMSS(state.nmba.elapsedSec) : '00:00';
    });

    // Patch 5m & 30m displays
    [
      { key: 'maint5', attr: 'data-live-m5', barAttr: 'data-bar-m5' },
      { key: 'maint30', attr: 'data-live-m30', barAttr: 'data-bar-m30' }
    ].forEach(({ key, attr, barAttr }) => {
      const t = state[key];
      const txt = t.remainSec <= 0 ? `超過 ${formatMMSS(Math.abs(t.remainSec))}` : formatMMSS(t.remainSec);
      const pct = Math.max(0, Math.min(100, ((t.durationSec - Math.max(0, t.remainSec)) / t.durationSec) * 100));
      document.querySelectorAll(`[${attr}]`).forEach((el) => {
        el.textContent = txt;
      });
      document.querySelectorAll(`[${barAttr}]`).forEach((el) => {
        el.style.width = `${pct}%`;
      });
    });

    // Patch active line timers
    state.activeLines.forEach((line) => {
      const c = getLineComputed(line, now);
      document.querySelectorAll(`[data-line-time="${line.id}"]`).forEach((el) => {
        el.textContent = c.timeText;
      });
      document.querySelectorAll(`[data-line-bar="${line.id}"]`).forEach((el) => {
        el.style.width = `${c.pct}%`;
      });
    });
  }

  // =========================================================================
  // Handover Mode Helpers
  // =========================================================================
  function getAllHandoverItems() {
    return (DATA.handoverSections || []).flatMap((sec) => sec.items);
  }

  function getHandoverProgress() {
    const all = getAllHandoverItems();
    const done = all.filter((it) => state.handoverChecked && state.handoverChecked[it.id]).length;
    return { done, total: all.length };
  }

  function renderMenuModeState() {
    const isHo = state.appMode === 'handover';
    document.getElementById('btn-mode-normal')?.classList.toggle('is-active', !isHo);
    document.getElementById('btn-mode-handover')?.classList.toggle('is-active', isHo);
    const badge = document.getElementById('menu-handover-badge');
    if (badge) {
      const pr = getHandoverProgress();
      badge.textContent = `${pr.done} / ${pr.total}`;
    }
  }

  function setAppMode(mode) {
    AUDIO.unlock();
    state.appMode = mode === 'handover' ? 'handover' : 'normal';
    state.editMode = false;
    AUDIO.tone('tap');
    saveState();
    closeAllDrawers();
    renderMenuModeState();
    renderPhaseNav();
    renderPhaseContent();
    renderFooter();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    showToast(state.appMode === 'handover' ? '申し送り（交代時 handover）モード' : '通常チェックモードに戻りました');
  }

  function toggleHandoverItem(item, visibleItems) {
    AUDIO.unlock();
    if (!state.handoverChecked) state.handoverChecked = {};
    const nextVal = !state.handoverChecked[item.id];
    state.handoverChecked[item.id] = nextVal;

    if (nextVal) {
      const allProg = getHandoverProgress();
      const remaining = visibleItems.filter((it) => !state.handoverChecked[it.id]);
      if (allProg.done === allProg.total && allProg.total > 0) {
        addLog('✓ 麻酔科医交代時 handover チェック完了');
        AUDIO.tone('complete');
        AUDIO.speak('交代時の申し送りチェック、すべて完了しました');
        showToast('申し送りチェック完了！');
      } else if (remaining.length === 0) {
        AUDIO.tone('complete');
        AUDIO.speak('このカテゴリは完了しました');
      } else {
        AUDIO.tone('check');
        if (state.prefs.autoReadNext) {
          const nextItem = remaining[0];
          AUDIO.speak(`次、${nextItem.speech || nextItem.text}`);
        }
      }
    } else {
      AUDIO.tone('uncheck');
    }

    saveState();
    renderMenuModeState();
    renderPhaseNav();
    renderPhaseContent();
    renderFooter();
  }

  function resetHandoverChecklist() {
    state.handoverChecked = {};
    state.handoverFilter = 'all';
    addLog('申し送りチェックをリセット');
    saveState();
    renderMenuModeState();
    renderPhaseNav();
    renderPhaseContent();
    renderFooter();
    AUDIO.tone('tap');
    showToast('申し送りチェックをリセットしました');
  }

  // =========================================================================
  // Renderers
  // =========================================================================
  function renderPhaseNav() {
    const nav = document.getElementById('phase-nav');
    if (!nav) return;

    if (state.appMode === 'handover') {
      nav.className = 'handover-nav';
      const sections = DATA.handoverSections || [];
      const pills = [
        `<button class="handover-pill ${state.handoverFilter === 'all' ? 'is-active' : ''}" data-ho-filter="all" type="button">すべて</button>`,
        ...sections.map((sec) => {
          const done = sec.items.filter((i) => state.handoverChecked?.[i.id]).length;
          const allDone = done === sec.items.length;
          const cls = [
            'handover-pill',
            state.handoverFilter === sec.id ? 'is-active' : '',
            sec.isVisual && !allDone ? 'is-visual' : '',
            allDone ? 'is-done-cat' : ''
          ]
            .filter(Boolean)
            .join(' ');
          return `<button class="${cls}" data-ho-filter="${sec.id}" type="button">${escapeHtml(sec.shortLabel)} <span class="mono" style="font-size:11px;opacity:0.8;">${done}/${sec.items.length}</span></button>`;
        })
      ].join('');

      nav.innerHTML = `
        <div class="handover-top-row">
          <button id="btn-back-normal" class="back-mode-btn" type="button">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>
            通常チェックへ戻る
          </button>
          <span class="tag tag-amber">HANDOVER MODE</span>
        </div>
        <div class="handover-pills">${pills}</div>
      `;

      document.getElementById('btn-back-normal')?.addEventListener('click', () => setAppMode('normal'));
      nav.querySelectorAll('[data-ho-filter]').forEach((btn) => {
        btn.addEventListener('click', () => {
          AUDIO.unlock();
          AUDIO.tone('tap');
          state.handoverFilter = btn.dataset.hoFilter;
          saveState();
          renderPhaseNav();
          renderPhaseContent();
        });
      });
      return;
    }

    nav.className = 'phase-nav';
    nav.innerHTML = DATA.phases
      .map((p, idx) => {
        const prog = getPhaseProgress(p);
        const pct = prog.total ? Math.round((prog.done / prog.total) * 100) : 0;
        const active = p.id === state.currentPhase;
        return `
          <button class="phase-tab ${active ? 'is-active' : ''}" data-phase="${p.id}" type="button">
            <span class="phase-tab-num">${idx + 1}</span>
            <span class="phase-tab-label">${escapeHtml(p.shortLabel)}</span>
            <span class="phase-tab-bar"><span class="phase-tab-fill" style="width:${pct}%"></span></span>
          </button>
        `;
      })
      .join('');

    nav.querySelectorAll('[data-phase]').forEach((btn) => {
      btn.addEventListener('click', () => {
        AUDIO.unlock();
        AUDIO.tone('tap');
        state.currentPhase = btn.dataset.phase;
        // Auto-start maintenance timers gently if entering maintenance for the first time
        if (state.currentPhase === 'maintenance' && !state.maint5.running && state.maint5.cycles === 0 && state.maint5.remainSec === state.maint5.durationSec) {
          state.maint5.running = true;
          state.maint5.lastTick = Date.now();
          state.maint30.running = true;
          state.maint30.lastTick = Date.now();
          showToast('維持5分・30分タイマーを自動開始しました');
        }
        saveState();
        renderPhaseNav();
        renderPhaseContent();
        renderFooter();
        renderTimers();
        renderMobileStrip();
      });
    });
  }

  function renderCheckItemHtml(item, checkedMap = state.checked) {
    const done = !!(checkedMap && checkedMap[item.id]);
    const emphasisClass =
      item.emphasis === 'critical'
        ? 'is-critical'
        : item.emphasis === 'attention'
        ? 'is-attention'
        : '';

    let badgeHtml = '';
    if (item.badge) {
      const cls =
        item.emphasis === 'critical'
          ? 'tag-coral'
          : item.emphasis === 'attention'
          ? 'tag-amber'
          : 'tag-teal';
      badgeHtml = `<span class="tag ${cls}">${escapeHtml(item.badge)}</span>`;
    }

    // Active lines reminder tags inline for relevant checklist items
    let activeLinesInline = '';
    if (item.checkActiveLines && state.activeLines.length > 0) {
      const pills = state.activeLines
        .map((l) => `<span class="tag tag-amber">${escapeHtml(l.name)}</span>`)
        .join('');
      activeLinesInline = `<div class="check-extra">${pills}</div>`;
    }

    // Recorded tube depth auto-reference in handover mode
    let tubeDepthInline = '';
    if (item.showTubeDepth && state.tubeDepth) {
      tubeDepthInline = `<div class="check-extra"><span class="tag tag-teal mono">記録済: 門歯 ${escapeHtml(state.tubeDepth)} cm</span></div>`;
    }

    // Inline tube depth input
    let extraHtml = '';
    if (item.inlineInput === 'tubeDepth') {
      extraHtml = `
        <div class="check-extra">
          <label class="inline-depth" data-stop-toggle>
            門歯
            <input id="input-tube-depth" type="number" step="0.5" min="10" max="28" placeholder="22" value="${escapeHtml(state.tubeDepth || '')}" />
            cm
          </label>
        </div>
      `;
    } else if (item.quickAdd === 'abx') {
      extraHtml = `
        <div class="check-extra" data-stop-toggle>
          <button class="quick-chip-btn" data-quick-preset="cez" type="button">+ CEZ 3h</button>
          <button class="quick-chip-btn" data-quick-preset="cmz" type="button">+ CMZ 3h</button>
          <button class="quick-chip-btn" data-quick-preset="sbt_abpc" type="button">+ SBT/ABPC 2h</button>
        </div>
      `;
    } else if (item.quickAdd === 'acetaminophen') {
      extraHtml = `
        <div class="check-extra" data-stop-toggle>
          <button class="quick-chip-btn" data-quick-preset="acetaminophen" type="button">+ アセリオ15分を監視</button>
        </div>
      `;
    }

    const deleteBtn =
      state.appMode === 'normal' && state.editMode
        ? `<button class="item-delete-btn" data-delete-item="${item.id}" type="button" title="この項目を削除" aria-label="削除">✕</button>`
        : '';

    return `
      <div class="check-item ${emphasisClass} ${done ? 'is-done' : ''}" data-item-id="${item.id}" role="checkbox" aria-checked="${done}" tabindex="0">
        <div class="check-circle" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="20 6 9 17 4 12"/>
          </svg>
        </div>
        <div class="check-body">
          <div class="check-top-row">
            <span class="check-text">${escapeHtml(item.text)}</span>
            ${badgeHtml}
          </div>
          ${item.sub ? `<div class="check-sub">${escapeHtml(item.sub)}</div>` : ''}
          ${extraHtml}
          ${tubeDepthInline}
          ${activeLinesInline}
        </div>
        ${deleteBtn}
      </div>
    `;
  }

  function bindChecklistEvents(container, items, phaseTitle, customKey) {
    container.querySelectorAll('[data-stop-toggle]').forEach((el) => {
      el.addEventListener('click', (e) => e.stopPropagation());
    });

    const depthInput = container.querySelector('#input-tube-depth');
    if (depthInput) {
      depthInput.addEventListener('input', (e) => {
        state.tubeDepth = e.target.value;
        saveState();
      });
    }

    container.querySelectorAll('[data-quick-preset]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        AUDIO.unlock();
        addLineFromPreset(btn.dataset.quickPreset);
      });
    });

    container.querySelectorAll('[data-delete-item]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.dataset.deleteItem;
        if (state.customItems[customKey]) {
          state.customItems[customKey] = state.customItems[customKey].filter((x) => x.id !== id);
        }
        if (!state.removedIds.includes(id)) state.removedIds.push(id);
        saveState();
        renderPhaseNav();
        renderPhaseContent();
        renderFooter();
      });
    });

    container.querySelectorAll('[data-item-id]').forEach((row) => {
      const handler = () => {
        if (state.editMode) return;
        const item = items.find((i) => i.id === row.dataset.itemId);
        if (item) toggleItem(item, items, phaseTitle);
      };
      row.addEventListener('click', handler);
      row.addEventListener('keydown', (e) => {
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          handler();
        }
      });
    });
  }

  function renderPhaseContent() {
    const container = document.getElementById('phase-content');
    const bannerSlot = document.getElementById('context-banner-slot');
    const editBtn = document.getElementById('btn-edit-mode');

    // Handover Mode (麻酔科医交代時のhandover)
    if (state.appMode === 'handover') {
      document.getElementById('phase-title').textContent = '麻酔科医交代時の handover';
      document.getElementById('phase-subtitle').textContent = '術前評価・麻酔関連・体液・術後管理・目で見て確認';

      if (editBtn) {
        editBtn.classList.remove('is-active');
        editBtn.textContent = 'リセット';
        editBtn.title = '申し送りチェックをリセット（次の交代用）';
      }

      const remiPaused = state.activeLines.find((l) => l.presetId === 'remi_pause');
      if (remiPaused) {
        const mins = Math.floor((Date.now() - remiPaused.startedAt) / 60000);
        bannerSlot.innerHTML = `
          <div class="context-banner">
            <span>注意：現在レミフェンタニル一時OFF中（${mins}分経過）— 交代先へ必ず伝達！</span>
          </div>
        `;
      } else {
        bannerSlot.innerHTML = '';
      }

      const sections = (DATA.handoverSections || []).filter(
        (s) => state.handoverFilter === 'all' || s.id === state.handoverFilter
      );
      const visibleItems = sections.flatMap((s) => s.items);
      const hoChecked = state.handoverChecked || {};

      let html = '';
      sections.forEach((sec) => {
        const doneCount = sec.items.filter((i) => hoChecked[i.id]).length;
        const ordered = state.prefs.sinkDone
          ? [...sec.items.filter((i) => !hoChecked[i.id]), ...sec.items.filter((i) => hoChecked[i.id])]
          : sec.items;

        html += `
          <div class="section-divider ${sec.isVisual ? 'is-visual' : ''}">
            <span>${escapeHtml(sec.title)}</span>
            <span class="section-divider-count">${doneCount}/${sec.items.length}</span>
          </div>
          <div class="checklist">
            ${ordered.map((it) => renderCheckItemHtml(it, hoChecked)).join('')}
          </div>
        `;
      });

      container.innerHTML = html;
      container.querySelectorAll('[data-item-id]').forEach((row) => {
        const handler = () => {
          const item = visibleItems.find((i) => i.id === row.dataset.itemId);
          if (item) toggleHandoverItem(item, visibleItems);
        };
        row.addEventListener('click', handler);
        row.addEventListener('keydown', (e) => {
          if (e.key === ' ' || e.key === 'Enter') {
            e.preventDefault();
            handler();
          }
        });
      });
      return;
    }

    const phase = getPhaseById(state.currentPhase);
    document.getElementById('phase-title').textContent = phase.title;
    document.getElementById('phase-subtitle').textContent = phase.subtitle;

    if (editBtn) {
      editBtn.classList.toggle('is-active', state.editMode);
      editBtn.textContent = state.editMode ? '編集終了' : '編集';
      editBtn.title = '項目の追加・削除';
    }

    // Contextual Banner: Remi paused reminder when in post_intubation or maintenance
    const remiPaused = state.activeLines.find((l) => l.presetId === 'remi_pause');
    if (remiPaused && (phase.id === 'post_intubation' || phase.id === 'maintenance')) {
      const mins = Math.floor((Date.now() - remiPaused.startedAt) / 60000);
      bannerSlot.innerHTML = `
        <div class="context-banner">
          <span>レミフェンタニル一時OFF中（${mins}分経過）— 執刀前に再開を！</span>
          <button id="btn-banner-resume-remi" class="context-banner-action" type="button">再開済にする</button>
        </div>
      `;
      document.getElementById('btn-banner-resume-remi').addEventListener('click', () => {
        AUDIO.unlock();
        state.checked['post-remi-resume'] = true;
        removeLine(remiPaused.id, '執刀前再開');
        AUDIO.speak('レミフェンタニル再開を確認しました');
        showToast('レミフェンタニル再開を確認');
        renderPhaseNav();
        renderFooter();
      });
    } else {
      bannerSlot.innerHTML = '';
    }

    // Special Dual-Cycle Layout for Maintenance Phase (5 min vs 30 min)
    if (phase.isMaintenance) {
      const shortItems = getItemsForList(phase.id, phase.shortItems, 'maint_short');
      const longItems = getItemsForList(phase.id, phase.longItems, 'maint_long');
      const m5 = state.maint5;
      const m30 = state.maint30;
      const m5Due = m5.remainSec <= 0;
      const m30Due = m30.remainSec <= 0;
      const m5Pct = Math.max(0, Math.min(100, ((m5.durationSec - Math.max(0, m5.remainSec)) / m5.durationSec) * 100));
      const m30Pct = Math.max(0, Math.min(100, ((m30.durationSec - Math.max(0, m30.remainSec)) / m30.durationSec) * 100));

      const sortList = (arr) =>
        state.prefs.sinkDone && !state.editMode
          ? [...arr.filter((i) => !state.checked[i.id]), ...arr.filter((i) => state.checked[i.id])]
          : arr;

      container.innerHTML = `
        <div class="dual-cycle-grid">
          <!-- 5-Minute Short Scan -->
          <div class="cycle-panel" id="panel-maint-5">
            <div class="cycle-header">
              <div class="cycle-meta">
                <div class="cycle-kicker">EVERY 5 MIN · QUICK SCAN</div>
                <h3 class="cycle-name">5分ショートチェック</h3>
              </div>
              <div class="cycle-timer-box">
                <div class="cycle-time ${m5Due ? 'is-due' : ''}" data-live-m5>${m5Due ? '超過 ' + formatMMSS(Math.abs(m5.remainSec)) : formatMMSS(m5.remainSec)}</div>
                <div class="mono" style="font-size:11px;color:var(--text-muted);margin-top:3px;">実施 ${m5.cycles || 0}回</div>
              </div>
            </div>
            <div class="cycle-progress">
              <div class="cycle-progress-fill ${m5Due ? 'is-due' : ''}" data-bar-m5 style="width:${m5Pct}%"></div>
            </div>
            <div class="cycle-actions">
              <button id="btn-m5-toggle" type="button">${m5.running ? '一時停止' : 'タイマー開始'}</button>
              <button id="btn-m5-complete" class="is-complete-cycle" type="button">確認済・5分リセット</button>
            </div>
            <div class="checklist" id="list-maint-short">
              ${sortList(shortItems).map((it) => renderCheckItemHtml(it)).join('')}
            </div>
            ${
              state.editMode
                ? `<form class="add-custom-form" data-add-form="maint_short">
                    <input class="text-input" type="text" placeholder="5分項目を追加..." required />
                    <button class="primary-btn" type="submit">追加</button>
                   </form>`
                : ''
            }
          </div>

          <!-- 30-Minute Long Maintenance -->
          <div class="cycle-panel" id="panel-maint-30">
            <div class="cycle-header">
              <div class="cycle-meta">
                <div class="cycle-kicker is-long">EVERY 30 MIN · MAINTENANCE</div>
                <h3 class="cycle-name">30分ロングチェック</h3>
              </div>
              <div class="cycle-timer-box">
                <div class="cycle-time ${m30Due ? 'is-due' : ''}" data-live-m30>${m30Due ? '超過 ' + formatMMSS(Math.abs(m30.remainSec)) : formatMMSS(m30.remainSec)}</div>
                <div class="mono" style="font-size:11px;color:var(--text-muted);margin-top:3px;">実施 ${m30.cycles || 0}回</div>
              </div>
            </div>
            <div class="cycle-progress">
              <div class="cycle-progress-fill is-long ${m30Due ? 'is-due' : ''}" data-bar-m30 style="width:${m30Pct}%"></div>
            </div>
            <div class="cycle-actions">
              <button id="btn-m30-toggle" type="button">${m30.running ? '一時停止' : 'タイマー開始'}</button>
              <button id="btn-m30-complete" class="is-complete-cycle is-long" type="button">確認済・30分リセット</button>
            </div>
            <div class="checklist" id="list-maint-long">
              ${sortList(longItems).map((it) => renderCheckItemHtml(it)).join('')}
            </div>
            ${
              state.editMode
                ? `<form class="add-custom-form" data-add-form="maint_long">
                    <input class="text-input" type="text" placeholder="30分項目を追加..." required />
                    <button class="primary-btn" type="submit">追加</button>
                   </form>`
                : ''
            }
          </div>
        </div>
      `;

      document.getElementById('btn-m5-toggle').addEventListener('click', () => toggleMaintTimer('maint5'));
      document.getElementById('btn-m5-complete').addEventListener('click', () => completeMaintCycle('short'));
      document.getElementById('btn-m30-toggle').addEventListener('click', () => toggleMaintTimer('maint30'));
      document.getElementById('btn-m30-complete').addEventListener('click', () => completeMaintCycle('long'));

      bindChecklistEvents(document.getElementById('list-maint-short'), shortItems, '5分チェック', 'maint_short');
      bindChecklistEvents(document.getElementById('list-maint-long'), longItems, '30分メンテナンス', 'maint_long');
      bindAddForms(container);
      return;
    }

    // Standard Phase List (Respecting section headers cleanly)
    const items = getItemsForList(phase.id, phase.items);
    let html = '';

    // Group by section so "手術開始直前（執刀前）" stays visually distinct
    const groups = [];
    let currentGroup = { section: null, items: [] };
    items.forEach((it) => {
      if (it.section) {
        if (currentGroup.items.length) groups.push(currentGroup);
        currentGroup = { section: it.section, items: [it] };
      } else {
        currentGroup.items.push(it);
      }
    });
    if (currentGroup.items.length) groups.push(currentGroup);

    groups.forEach((g) => {
      if (g.section) {
        html += `<div class="section-divider">${escapeHtml(g.section)}</div>`;
      }
      const ordered =
        state.prefs.sinkDone && !state.editMode
          ? [...g.items.filter((i) => !state.checked[i.id]), ...g.items.filter((i) => state.checked[i.id])]
          : g.items;
      html += `<div class="checklist">${ordered.map((it) => renderCheckItemHtml(it)).join('')}</div>`;
    });

    if (state.editMode) {
      html += `
        <form class="add-custom-form" data-add-form="${phase.id}">
          <input class="text-input" type="text" placeholder="このフェーズに自分用項目を追加..." required />
          <button class="primary-btn" type="submit">追加</button>
        </form>
      `;
    }

    container.innerHTML = html;
    bindChecklistEvents(container, items, phase.title, phase.id);
    bindAddForms(container);
  }

  function bindAddForms(scope) {
    scope.querySelectorAll('[data-add-form]').forEach((form) => {
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const key = form.dataset.addForm;
        const input = form.querySelector('input');
        const val = input.value.trim();
        if (!val) return;
        if (!state.customItems[key]) state.customItems[key] = [];
        state.customItems[key].push({
          id: uid('custom'),
          text: val,
          sub: 'カスタム項目',
          speech: val
        });
        input.value = '';
        saveState();
        renderPhaseNav();
        renderPhaseContent();
        renderFooter();
      });
    });
  }

  function renderFooter() {
    const nextBtn = document.getElementById('btn-next-phase');
    const nextLabel = document.getElementById('next-phase-label');

    if (state.appMode === 'handover') {
      const prog = getHandoverProgress();
      const pct = prog.total ? Math.round((prog.done / prog.total) * 100) : 0;
      document.getElementById('footer-progress-text').textContent = `${prog.done} / ${prog.total} 完了`;
      document.getElementById('footer-bar-fill').style.width = `${pct}%`;
      const allDone = prog.done === prog.total && prog.total > 0;
      nextLabel.textContent = allDone ? '申し送り完了・通常へ' : '通常チェックへ戻る';
      nextBtn.classList.toggle('is-ready', allDone);
      return;
    }

    const phase = getPhaseById(state.currentPhase);
    const prog = getPhaseProgress(phase);
    const pct = prog.total ? Math.round((prog.done / prog.total) * 100) : 0;

    document.getElementById('footer-progress-text').textContent = `${prog.done} / ${prog.total} 完了`;
    document.getElementById('footer-bar-fill').style.width = `${pct}%`;

    const idx = DATA.phases.findIndex((p) => p.id === state.currentPhase);
    const nextPhase = DATA.phases[idx + 1];

    if (nextPhase) {
      nextLabel.textContent = `次：${nextPhase.shortLabel}`;
      nextBtn.classList.toggle('is-ready', prog.done === prog.total && prog.total > 0);
    } else {
      nextLabel.textContent = '新しい症例へ';
      nextBtn.classList.toggle('is-ready', prog.done === prog.total && prog.total > 0);
    }
  }

  // =========================================================================
  // Active Lines, Mobile Strip, Timers & Timeline Renderers
  // =========================================================================
  function renderActiveLinesInto(container) {
    if (!container) return;
    const now = Date.now();
    if (state.activeLines.length === 0) {
      container.innerHTML = `<div class="empty-state">一時接続中の薬剤はありません（下のチップから1タップ追加）</div>`;
      return;
    }

    container.innerHTML = state.activeLines
      .map((line) => {
        const c = getLineComputed(line, now);
        const cardCls = c.status === 'overdue' ? 'is-overdue' : c.status === 'warn' ? 'is-warn' : '';

        let actionBtns = '';
        if (line.mode === 'abx_two_stage') {
          if (line.stage === 'infusing') {
            actionBtns = `<button class="line-btn is-primary" data-abx-advance="${line.id}" type="button">投与終了（フラッシュ済）</button>`;
          } else {
            actionBtns = `<button class="line-btn is-primary" data-abx-advance="${line.id}" type="button">再投与を開始</button>`;
          }
        } else if (line.presetId === 'remi_pause') {
          actionBtns = `<button class="line-btn is-primary" data-line-resume-remi="${line.id}" type="button">執刀前 再開済</button>`;
        } else if (line.presetId === 'vaso' || line.presetId === 'rbc') {
          actionBtns = `<button class="line-btn is-primary" data-line-reset="${line.id}" type="button">確認済・継続</button>`;
        }

        return `
          <div class="line-card ${cardCls}">
            <div class="line-card-top">
              <div>
                <div class="line-name">${escapeHtml(line.name)}</div>
                <div class="line-stage">${escapeHtml(c.label)}</div>
              </div>
              <div class="line-timer ${cardCls}" data-line-time="${line.id}">${escapeHtml(c.timeText)}</div>
            </div>
            <div class="line-bar">
              <div class="line-bar-fill ${cardCls}" data-line-bar="${line.id}" style="width:${c.pct}%"></div>
            </div>
            <div class="line-actions">
              ${actionBtns}
              <button class="line-btn is-danger" data-line-remove="${line.id}" type="button">外した / 完了</button>
            </div>
          </div>
        `;
      })
      .join('');

    container.querySelectorAll('[data-abx-advance]').forEach((btn) => {
      btn.addEventListener('click', () => {
        AUDIO.unlock();
        advanceAbxLine(btn.dataset.abxAdvance);
      });
    });

    container.querySelectorAll('[data-line-resume-remi]').forEach((btn) => {
      btn.addEventListener('click', () => {
        AUDIO.unlock();
        state.checked['post-remi-resume'] = true;
        removeLine(btn.dataset.lineResumeRemi, 'レミ再開');
        renderPhaseNav();
        renderFooter();
      });
    });

    container.querySelectorAll('[data-line-reset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        AUDIO.unlock();
        resetCountdownLine(btn.dataset.lineReset);
      });
    });

    container.querySelectorAll('[data-line-remove]').forEach((btn) => {
      btn.addEventListener('click', () => {
        AUDIO.unlock();
        removeLine(btn.dataset.lineRemove);
      });
    });
  }

  function renderPresetChipsInto(container) {
    if (!container) return;
    container.innerHTML = DATA.linePresets
      .map(
        (p) =>
          `<button class="preset-chip" data-add-preset="${p.id}" type="button" title="${escapeHtml(p.note)}">+ ${escapeHtml(p.name)}</button>`
      )
      .join('');
    container.querySelectorAll('[data-add-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        AUDIO.unlock();
        addLineFromPreset(btn.dataset.addPreset);
      });
    });
  }

  function renderMobileStrip() {
    const strip = document.getElementById('mobile-strip');
    if (!strip) return;
    const now = Date.now();
    const pills = [];

    // Add trigger pill
    pills.push(
      `<button class="strip-pill is-add" id="btn-strip-open-lines" type="button">+ 一時薬剤 (${state.activeLines.length})</button>`
    );

    // Active lines summary pills
    state.activeLines.forEach((line) => {
      const c = getLineComputed(line, now);
      const cls = c.status === 'overdue' ? 'is-overdue' : c.status === 'warn' ? 'is-warn' : 'is-teal';
      pills.push(`
        <button class="strip-pill ${cls}" data-open-lines type="button">
          <span class="status-dot"></span>
          <span>${escapeHtml(line.name)}</span>
          <span class="mono" data-line-time="${line.id}">${escapeHtml(c.timeText)}</span>
        </button>
      `);
    });

    // Running NMBA or Maintenance timer pills
    if (state.nmba.running) {
      pills.push(`
        <button class="strip-pill is-teal" data-open-lines type="button">
          <span>筋弛緩</span>
          <span class="mono" data-live-nmba>${formatMMSS(state.nmba.elapsedSec)}</span>
        </button>
      `);
    }
    if (state.maint5.running) {
      const due = state.maint5.remainSec <= 0;
      pills.push(`
        <button class="strip-pill ${due ? 'is-overdue' : ''}" data-jump-maint type="button">
          <span>5分</span>
          <span class="mono" data-live-m5>${due ? '超過' : formatMMSS(state.maint5.remainSec)}</span>
        </button>
      `);
    }
    if (state.maint30.running) {
      const due = state.maint30.remainSec <= 0;
      pills.push(`
        <button class="strip-pill ${due ? 'is-overdue' : ''}" data-jump-maint type="button">
          <span>30分</span>
          <span class="mono" data-live-m30>${due ? '超過' : formatMMSS(state.maint30.remainSec)}</span>
        </button>
      `);
    }

    strip.innerHTML = pills.join('');

    const openBtn = document.getElementById('btn-strip-open-lines');
    if (openBtn) openBtn.addEventListener('click', () => openDrawer('drawer-lines'));
    strip.querySelectorAll('[data-open-lines]').forEach((b) =>
      b.addEventListener('click', () => openDrawer('drawer-lines'))
    );
    strip.querySelectorAll('[data-jump-maint]').forEach((b) =>
      b.addEventListener('click', () => {
        state.currentPhase = 'maintenance';
        saveState();
        renderPhaseNav();
        renderPhaseContent();
        renderFooter();
      })
    );
  }

  function renderTimers() {
    const html = `
      <button class="mini-timer ${state.nmba.running ? 'is-running' : ''}" data-timer-act="nmba" type="button">
        <span class="mini-timer-label">筋弛緩 (60/90s)</span>
        <span class="mini-timer-val" data-live-nmba>${formatMMSS(state.nmba.elapsedSec)}</span>
      </button>
      <button class="mini-timer ${state.maint5.remainSec <= 0 ? 'is-due' : state.maint5.running ? 'is-running' : ''}" data-timer-act="maint5" type="button">
        <span class="mini-timer-label">維持 5分</span>
        <span class="mini-timer-val" data-live-m5>${state.maint5.remainSec <= 0 ? '超過' : formatMMSS(state.maint5.remainSec)}</span>
      </button>
      <button class="mini-timer ${state.maint30.remainSec <= 0 ? 'is-due' : state.maint30.running ? 'is-running' : ''}" data-timer-act="maint30" type="button">
        <span class="mini-timer-label">維持 30分</span>
        <span class="mini-timer-val" data-live-m30>${state.maint30.remainSec <= 0 ? '超過' : formatMMSS(state.maint30.remainSec)}</span>
      </button>
    `;

    ['desktop-timers', 'mobile-timers'].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.innerHTML = html;
      el.querySelectorAll('[data-timer-act]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const act = btn.dataset.timerAct;
          if (act === 'nmba') toggleNmbaTimer();
          else toggleMaintTimer(act);
        });
      });
    });
  }

  function renderTimeline() {
    const html = state.logs
      .map(
        (row) => `
        <div class="timeline-row">
          <span class="timeline-time">${escapeHtml(row.time)}</span>
          <span>${escapeHtml(row.text)}</span>
        </div>
      `
      )
      .join('');

    ['desktop-timeline', 'mobile-timeline'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.innerHTML = html || '<div class="empty-state">記録なし</div>';
    });
  }

  function renderAllLivePanels() {
    renderActiveLinesInto(document.getElementById('desktop-active-lines'));
    renderActiveLinesInto(document.getElementById('mobile-active-lines'));

    const badge = document.getElementById('lines-count-badge');
    if (badge) {
      const now = Date.now();
      const hasDue = state.activeLines.some((l) => getLineComputed(l, now).isDue);
      badge.textContent = String(state.activeLines.length);
      badge.classList.toggle('has-alert', hasDue);
    }

    renderMobileStrip();
    renderTimers();
    renderTimeline();
  }

  // =========================================================================
  // Stealth Drug Calculator (Rx Drawer)
  // =========================================================================
  function calcIBW(heightCm, sex) {
    if (heightCm < 130) return null;
    const base = sex === 'F' ? 45.5 : 50.0;
    const ibw = base + 0.91 * (heightCm - 152.4);
    return Math.max(20, Math.round(ibw * 10) / 10);
  }

  function r1(n) {
    return Math.round(n * 10) / 10;
  }

  function r0(n) {
    return Math.round(n);
  }

  function renderRxDrawer() {
    const { weight: w, height: h, sex, pedsAge, remiConc, tab } = state.rx;
    const ibw = calcIBW(h, sex);
    const ibwRef = ibw || w;

    document.getElementById('rx-weight-val').textContent = String(w);
    document.getElementById('rx-weight-slider').value = String(w);
    document.getElementById('rx-height').value = String(h);
    document.getElementById('rx-sex').value = sex;
    document.getElementById('rx-ibw-text').textContent = ibw ? `IBW ${ibw} kg` : 'IBW —（成人式）';

    document.querySelectorAll('[data-rx-tab]').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.rxTab === tab);
    });

    const content = document.getElementById('rx-content');

    if (tab === 'induction') {
      content.innerHTML = [
        {
          name: 'プロポフォール（導入）',
          rule: '1.5 – 2.0 mg/kg（高齢者は減量）',
          dose: `${r0(w * 1.5)} – ${r0(w * 2.0)} mg`,
          sub: `1%: ${r1((w * 1.5) / 10)} – ${r1((w * 2.0) / 10)} mL`
        },
        {
          name: 'ロクロニウム（通常 / RSI）',
          rule: '0.6 / 0.9 mg/kg（IBW目安も併記）',
          dose: `${r0(w * 0.6)} mg / ${r0(w * 0.9)} mg`,
          sub: ibw ? `IBW基準: ${r0(ibwRef * 0.6)} / ${r0(ibwRef * 0.9)} mg` : '実測体重基準'
        },
        {
          name: 'フェンタニル（導入）',
          rule: '1 – 2 µg/kg（50 µg/mL）',
          dose: `${r0(w * 1)} – ${r0(w * 2)} µg`,
          sub: `${r1((w * 1) / 50)} – ${r1((w * 2) / 50)} mL`
        },
        {
          name: 'レミマゾラム（導入）',
          rule: '6 または 12 mg/kg/h（1 mg/mL 希釈時）',
          dose: `${r0(w * 6)} / ${r0(w * 12)} mL/h`,
          sub: `維持 1 mg/kg/h: ${r0(w)} mL/h`
        }
      ]
        .map(drugRowHtml)
        .join('');
    } else if (tab === 'gamma') {
      const gammas = [0.05, 0.1, 0.15, 0.2, 0.3, 0.5];
      const rows = gammas
        .map((g) => {
          const mlh = (g * w * 60) / (remiConc * 1000);
          const mlhIbw = (g * ibwRef * 60) / (remiConc * 1000);
          return `
            <tr>
              <td class="mono">${g.toFixed(2)} γ</td>
              <td class="mono" style="color:var(--teal-text);font-weight:700;">${r1(mlh)} mL/h</td>
              <td class="mono" style="color:var(--text-muted);">${ibw ? r1(mlhIbw) + ' mL/h' : '—'}</td>
            </tr>
          `;
        })
        .join('');

      const dexLoad = (4 * w) / 4;
      const dexMaintLow = (0.2 * w) / 4;
      const dexMaintHigh = (0.7 * w) / 4;

      content.innerHTML = `
        <div class="drug-row" style="flex-direction:column;gap:10px;">
          <div style="display:flex;justify-content:space-between;align-items:center;width:100%;">
            <div class="drug-name">レミフェンタニル（γ → mL/h）</div>
            <div style="display:flex;gap:4px;">
              <button class="subtle-btn ${remiConc === 0.1 ? 'is-active' : ''}" data-remi-conc="0.1" type="button">0.1 mg/mL</button>
              <button class="subtle-btn ${remiConc === 0.05 ? 'is-active' : ''}" data-remi-conc="0.05" type="button">0.05</button>
            </div>
          </div>
          <table class="gamma-table">
            <thead><tr><th>投与量</th><th>実測 (${w}kg)</th><th>${ibw ? 'IBW (' + ibw + 'kg)' : 'IBW'}</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
        ${drugRowHtml({
          name: 'ノルアドレナリン（0.05 mg/mL = 3mg/60mL）',
          rule: '0.05 – 0.1 γ 目安',
          dose: `${r1((0.05 * w * 60) / 50)} – ${r1((0.1 * w * 60) / 50)} mL/h`,
          sub: '0.1mg/mL希釈時は半分'
        })}
        ${drugRowHtml({
          name: 'デクスメデトミジン（4 µg/mL）',
          rule: '維持 0.2 – 0.7 µg/kg/h',
          dose: `${r1(dexMaintLow)} – ${r1(dexMaintHigh)} mL/h`,
          sub: `初期負荷(6µg/kg/h 10分): ${r1((6 * w) / 4)} mL/h（4µg/kg/h: ${r1(dexLoad)}）`
        })}
      `;

      content.querySelectorAll('[data-remi-conc]').forEach((b) => {
        b.addEventListener('click', () => {
          state.rx.remiConc = Number(b.dataset.remiConc);
          saveState();
          renderRxDrawer();
        });
      });
    } else if (tab === 'reversal') {
      content.innerHTML = [
        {
          name: 'スガマデクス（浅い遮断：TOF ≥ 2）',
          rule: '2 mg/kg（100 mg/mL）',
          dose: `${r0(w * 2)} mg`,
          sub: `${r1((w * 2) / 100)} mL`
        },
        {
          name: 'スガマデクス（深い遮断：PTC 1–2）',
          rule: '4 mg/kg',
          dose: `${r0(w * 4)} mg`,
          sub: `${r1((w * 4) / 100)} mL`
        },
        {
          name: 'スガマデクス（緊急直後リバース）',
          rule: '16 mg/kg',
          dose: `${r0(w * 16)} mg`,
          sub: `${r1((w * 16) / 100)} mL（200mgバイアル × ${Math.ceil((w * 16) / 200)}本）`
        },
        {
          name: 'エフェドリン / フェニレフリン単回',
          rule: '成人目安（循環反応を見ながら滴定）',
          dose: '4–8 mg / 50–100 µg',
          sub: '希釈: エフェドリン 4mg/mL・フェニレフリン 50–100µg/mL'
        },
        {
          name: 'アトロピン（徐脈）',
          rule: '0.01 – 0.02 mg/kg（成人 0.5 mg）',
          dose: `${Math.min(0.5, r1(w * 0.01))} – 0.5 mg`,
          sub: '小児最小 0.1 mg'
        }
      ]
        .map(drugRowHtml)
        .join('');
    } else if (tab === 'analgesia') {
      const acet = w >= 50 ? 1000 : r0(w * 15);
      const acetNote = w < 50 ? '50kg未満：15 mg/kg（1日最大 60 mg/kg）' : '50kg以上：1回 1000 mg（15分点滴）';
      content.innerHTML = [
        {
          name: 'アセトアミノフェン（静注）',
          rule: acetNote,
          dose: `${acet} mg`,
          sub: `10mg/mL製剤: ${acet / 10} mL`
        },
        {
          name: 'オンダンセトロン / デキサメタゾン',
          rule: 'PONV予防（成人標準）',
          dose: '4 mg / 3.3–6.6 mg',
          sub: '小児オンダン: 0.1 mg/kg (最大4mg)'
        },
        {
          name: 'リドカイン極量（単味 / アドレナリン入）',
          rule: '4.5 mg/kg / 7 mg/kg',
          dose: `${r0(w * 4.5)} / ${r0(w * 7)} mg`,
          sub: `1%製剤: ${r1((w * 4.5) / 10)} / ${r1((w * 7) / 10)} mL`
        },
        {
          name: 'ロピバカイン / レボブピバカイン極量',
          rule: '3 mg/kg（最大目安 200–225 mg / 150 mg）',
          dose: `${Math.min(225, r0(w * 3))} mg`,
          sub: `0.25%レボブピ: ${r1(Math.min(150, w * 3) / 2.5)} mL目安`
        }
      ]
        .map(drugRowHtml)
        .join('');
    } else if (tab === 'peds') {
      const age = pedsAge;
      const cuffed = r1(age / 4 + 3.5);
      const uncuffed = r1(age / 4 + 4.0);
      const depth = r1(age / 2 + 12);
      const fluid421 = w <= 10 ? w * 4 : w <= 20 ? 40 + (w - 10) * 2 : 60 + (w - 20) * 1;
      content.innerHTML = `
        <div class="drug-row" style="align-items:center;">
          <div class="drug-name">小児 年齢（チューブ計算用）</div>
          <div style="display:flex;align-items:center;gap:6px;">
            <input id="rx-peds-age" class="text-input mono" type="number" min="1" max="15" value="${age}" style="width:66px;height:32px;text-align:center;" />
            <span style="font-size:12px;color:var(--text-secondary);">歳</span>
          </div>
        </div>
        ${drugRowHtml({
          name: '気管チューブ内径（Khine / Cole）',
          rule: 'カフ付き: 年齢/4 + 3.5 ・ カフなし: 年齢/4 + 4',
          dose: `${cuffed} / ${uncuffed} mm`,
          sub: `経口固定長目安: ${depth} cm（内径×3 = ${r1(cuffed * 3)} cm）`
        })}
        ${drugRowHtml({
          name: '維持輸液（4-2-1 ルール）',
          rule: `体重 ${w} kg 基準`,
          dose: `${r0(fluid421)} mL/h`,
          sub: `ボーラス目安 (10 mL/kg): ${r0(w * 10)} mL`
        })}
        ${drugRowHtml({
          name: '緊急アドレナリン（静注）',
          rule: '0.01 mg/kg（10 µg/kg）',
          dose: `${r1(w * 10)} µg`,
          sub: `10倍希釈(0.1mg/mL): ${r1(w * 0.1)} mL`
        })}
        ${drugRowHtml({
          name: 'アトロピン（小児）',
          rule: '0.02 mg/kg（最小 0.1 mg / 最大 0.5 mg）',
          dose: `${Math.max(0.1, Math.min(0.5, r1(w * 0.02)))} mg`,
          sub: '0.5mg/mL製剤使用時注意'
        })}
      `;
      const ageEl = document.getElementById('rx-peds-age');
      if (ageEl) {
        ageEl.addEventListener('input', (e) => {
          state.rx.pedsAge = Math.max(1, Math.min(15, Number(e.target.value) || 1));
          saveState();
          renderRxDrawer();
        });
      }
    }
  }

  function drugRowHtml(d) {
    return `
      <div class="drug-row">
        <div>
          <div class="drug-name">${escapeHtml(d.name)}</div>
          <div class="drug-rule">${escapeHtml(d.rule)}</div>
        </div>
        <div>
          <div class="drug-dose">${escapeHtml(d.dose)}</div>
          ${d.sub ? `<div class="drug-dose-sub">${escapeHtml(d.sub)}</div>` : ''}
        </div>
      </div>
    `;
  }

  // =========================================================================
  // Audio Button, Theme & Drawers
  // =========================================================================
  function renderAudioModeBtn() {
    const mode = state.prefs.audioMode;
    AUDIO.setMode(mode);
    const btn = document.getElementById('btn-audio-mode');
    const icon = document.getElementById('audio-mode-icon');
    const label = document.getElementById('audio-mode-label');

    btn.classList.toggle('is-active', mode === 'voice');
    if (mode === 'voice') {
      label.textContent = '音声';
      icon.innerHTML = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`;
    } else if (mode === 'tone') {
      label.textContent = '音のみ';
      icon.innerHTML = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>`;
    } else {
      label.textContent = '無音';
      icon.innerHTML = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`;
    }
  }

  function applyPreferences() {
    document.documentElement.setAttribute('data-theme', state.prefs.theme);
    const meta = document.getElementById('theme-color-meta');
    if (meta) meta.setAttribute('content', state.prefs.theme === 'light' ? '#F3F4F6' : '#0B0E12');

    document.getElementById('app-shell').classList.toggle('flex-stand-mode', !!state.prefs.flexStand);

    AUDIO.setRate(state.prefs.speechRate);
    AUDIO.setAutoReadNext(state.prefs.autoReadNext);
    renderAudioModeBtn();

    // Sync settings toggles
    syncSwitch('toggle-flex-mode', !!state.prefs.flexStand);
    syncSwitch('toggle-light-theme', state.prefs.theme === 'light');
    syncSwitch('toggle-auto-read', !!state.prefs.autoReadNext);
    syncSwitch('toggle-sink-done', !!state.prefs.sinkDone);
    document.getElementById('speech-rate-slider').value = String(state.prefs.speechRate);
    document.getElementById('speech-rate-val').textContent = `${Number(state.prefs.speechRate).toFixed(1)}x`;
  }

  function syncSwitch(id, on) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.toggle('is-on', on);
    el.setAttribute('aria-checked', String(on));
  }

  function openDrawer(id) {
    closeAllDrawers();
    openDrawerId = id;
    document.getElementById('drawer-overlay').classList.add('is-open');
    const el = document.getElementById(id);
    if (el) el.classList.add('is-open');
    if (id === 'drawer-rx') renderRxDrawer();
    if (id === 'drawer-lines') renderAllLivePanels();
    if (id === 'drawer-settings') renderMenuModeState();
  }

  function closeAllDrawers() {
    openDrawerId = null;
    document.getElementById('drawer-overlay').classList.remove('is-open');
    document.querySelectorAll('.drawer.is-open').forEach((d) => d.classList.remove('is-open'));
  }

  function resetCase() {
    const preservedPrefs = { ...state.prefs };
    const preservedCustom = { ...state.customItems };
    const preservedRemoved = [...state.removedIds];
    const preservedRx = { ...state.rx };

    state = createDefaultState();
    state.prefs = preservedPrefs;
    state.customItems = preservedCustom;
    state.removedIds = preservedRemoved;
    state.rx = preservedRx;

    saveState();
    closeAllDrawers();
    renderMenuModeState();
    renderPhaseNav();
    renderPhaseContent();
    renderFooter();
    renderAllLivePanels();
    AUDIO.tone('complete');
    showToast('新しい症例を開始しました');
  }

  // =========================================================================
  // Event Binding & Boot
  // =========================================================================
  function bindGlobalEvents() {
    // Header actions
    document.getElementById('btn-audio-mode').addEventListener('click', () => {
      AUDIO.unlock();
      state.prefs.audioMode = AUDIO.cycleMode();
      renderAudioModeBtn();
      saveState();
      if (state.prefs.audioMode === 'voice') {
        AUDIO.tone('check');
        AUDIO.speak('音声フィードバック、オン');
      } else if (state.prefs.audioMode === 'tone') {
        AUDIO.tone('check');
        showToast('効果音のみモード');
      } else {
        AUDIO.tone('check');
        showToast('無音・バイブモード');
      }
    });

    document.getElementById('btn-stealth-rx').addEventListener('click', () => {
      AUDIO.unlock();
      openDrawer('drawer-rx');
    });

    document.getElementById('btn-settings').addEventListener('click', () => {
      AUDIO.unlock();
      openDrawer('drawer-settings');
    });

    // Menu mode switch buttons
    document.getElementById('btn-mode-normal')?.addEventListener('click', () => setAppMode('normal'));
    document.getElementById('btn-mode-handover')?.addEventListener('click', () => setAppMode('handover'));

    // Read current first unchecked item
    document.getElementById('btn-read-current').addEventListener('click', () => {
      AUDIO.unlock();
      if (state.appMode === 'handover') {
        const sections = (DATA.handoverSections || []).filter(
          (s) => state.handoverFilter === 'all' || s.id === state.handoverFilter
        );
        const list = sections.flatMap((s) => s.items);
        const next = list.find((i) => !(state.handoverChecked && state.handoverChecked[i.id]));
        if (!next) {
          AUDIO.tone('complete');
          AUDIO.speak('申し送りチェックはすべて完了しています');
          showToast('申し送りチェックは完了しています');
        } else if (state.prefs.audioMode !== 'voice') {
          showToast(`次: ${next.text}`);
        } else {
          AUDIO.speak(next.speech || next.text);
        }
        return;
      }

      const phase = getPhaseById(state.currentPhase);
      const list = phase.isMaintenance
        ? [
            ...getItemsForList(phase.id, phase.shortItems, 'maint_short'),
            ...getItemsForList(phase.id, phase.longItems, 'maint_long')
          ]
        : getItemsForList(phase.id, phase.items);
      const next = list.find((i) => !state.checked[i.id]);
      if (!next) {
        AUDIO.tone('complete');
        AUDIO.speak(`${phase.title}はすべて完了しています`);
        showToast('すべて完了しています');
      } else {
        if (state.prefs.audioMode !== 'voice') {
          showToast(`次: ${next.text}`);
        } else {
          AUDIO.speak(next.speech || next.text);
        }
      }
    });

    // Edit mode toggle (or Reset Handover when in handover mode)
    document.getElementById('btn-edit-mode').addEventListener('click', () => {
      if (state.appMode === 'handover') {
        AUDIO.unlock();
        if (getHandoverProgress().done === 0) {
          showToast('チェック項目はすでに空です');
          return;
        }
        if (confirm('申し送りチェックをリセットして次の交代に備えますか？')) {
          resetHandoverChecklist();
        }
        return;
      }
      state.editMode = !state.editMode;
      renderPhaseContent();
    });

    // Bottom Next Phase button
    document.getElementById('btn-next-phase').addEventListener('click', () => {
      AUDIO.unlock();
      if (state.appMode === 'handover') {
        setAppMode('normal');
        return;
      }
      const idx = DATA.phases.findIndex((p) => p.id === state.currentPhase);
      const next = DATA.phases[idx + 1];
      if (next) {
        state.currentPhase = next.id;
        AUDIO.tone('tap');
        if (next.id === 'maintenance' && !state.maint5.running && state.maint5.cycles === 0) {
          state.maint5.running = true;
          state.maint5.lastTick = Date.now();
          state.maint30.running = true;
          state.maint30.lastTick = Date.now();
        }
        saveState();
        renderPhaseNav();
        renderPhaseContent();
        renderFooter();
        renderAllLivePanels();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } else {
        if (confirm('新しい症例を開始してチェックとタイマーをリセットしますか？')) {
          resetCase();
        }
      }
    });

    // Desktop preset toggle
    document.getElementById('btn-toggle-line-presets').addEventListener('click', () => {
      desktopPresetsExpanded = !desktopPresetsExpanded;
      const form = document.getElementById('desktop-custom-line-form');
      form.style.display = desktopPresetsExpanded ? 'grid' : 'none';
      document.getElementById('btn-toggle-line-presets').textContent = desktopPresetsExpanded ? '閉じる' : '+ 追加';
    });

    // Custom line forms
    document.getElementById('desktop-custom-line-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const nameEl = document.getElementById('desktop-custom-line-name');
      const minEl = document.getElementById('desktop-custom-line-min');
      addCustomLine(nameEl.value, minEl.value);
      nameEl.value = '';
    });

    document.getElementById('mobile-custom-line-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const nameEl = document.getElementById('mobile-custom-line-name');
      const minEl = document.getElementById('mobile-custom-line-min');
      addCustomLine(nameEl.value, minEl.value);
      nameEl.value = '';
    });

    // Copy timeline log
    const copyLogs = () => {
      const text = [...state.logs]
        .reverse()
        .map((l) => `${l.time} ${l.text}`)
        .join('\n');
      if (navigator.clipboard) {
        navigator.clipboard.writeText(text).then(() => showToast('経過ログをコピーしました'));
      } else {
        showToast('ログをクリップボードにコピーできませんでした');
      }
    };
    document.getElementById('btn-copy-log').addEventListener('click', copyLogs);
    document.getElementById('btn-mobile-copy-log').addEventListener('click', copyLogs);

    // Drawers close
    document.getElementById('drawer-overlay').addEventListener('click', closeAllDrawers);
    document.querySelectorAll('[data-close-drawer]').forEach((b) =>
      b.addEventListener('click', closeAllDrawers)
    );
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && openDrawerId) closeAllDrawers();
    });

    // Stealth Rx inputs
    document.getElementById('rx-weight-slider').addEventListener('input', (e) => {
      state.rx.weight = Number(e.target.value);
      saveState();
      renderRxDrawer();
    });
    document.querySelectorAll('[data-w-delta]').forEach((b) => {
      b.addEventListener('click', () => {
        state.rx.weight = Math.max(3, Math.min(150, state.rx.weight + Number(b.dataset.wDelta)));
        saveState();
        renderRxDrawer();
      });
    });
    document.getElementById('rx-height').addEventListener('input', (e) => {
      state.rx.height = Math.max(50, Math.min(220, Number(e.target.value) || 165));
      saveState();
      renderRxDrawer();
    });
    document.getElementById('rx-sex').addEventListener('change', (e) => {
      state.rx.sex = e.target.value;
      saveState();
      renderRxDrawer();
    });
    document.querySelectorAll('[data-rx-tab]').forEach((b) => {
      b.addEventListener('click', () => {
        state.rx.tab = b.dataset.rxTab;
        saveState();
        renderRxDrawer();
      });
    });

    // Settings toggles
    document.getElementById('toggle-flex-mode').addEventListener('click', () => {
      state.prefs.flexStand = !state.prefs.flexStand;
      applyPreferences();
      saveState();
    });
    document.getElementById('toggle-light-theme').addEventListener('click', () => {
      state.prefs.theme = state.prefs.theme === 'light' ? 'dark' : 'light';
      applyPreferences();
      saveState();
    });
    document.getElementById('toggle-auto-read').addEventListener('click', () => {
      state.prefs.autoReadNext = !state.prefs.autoReadNext;
      applyPreferences();
      saveState();
    });
    document.getElementById('toggle-sink-done').addEventListener('click', () => {
      state.prefs.sinkDone = !state.prefs.sinkDone;
      applyPreferences();
      saveState();
      renderPhaseContent();
    });
    document.getElementById('speech-rate-slider').addEventListener('input', (e) => {
      state.prefs.speechRate = Number(e.target.value);
      applyPreferences();
      saveState();
    });
    document.getElementById('btn-test-voice').addEventListener('click', () => {
      AUDIO.unlock();
      AUDIO.tone('check');
      if (state.prefs.audioMode !== 'voice') {
        state.prefs.audioMode = 'voice';
        renderAudioModeBtn();
      }
      AUDIO.speak('次、セボフルラン、オンを確認。レミフェンタニル、一時オフ');
    });
    document.getElementById('btn-new-case').addEventListener('click', () => {
      if (confirm('現在のチェック・タイマー・一時接続薬剤をリセットして新しい症例を開始しますか？')) {
        resetCase();
      }
    });
    document.getElementById('btn-reset-custom').addEventListener('click', () => {
      if (confirm('追加・削除したチェック項目を初期状態に戻しますか？')) {
        state.customItems = {};
        state.removedIds = [];
        saveState();
        renderPhaseNav();
        renderPhaseContent();
        renderFooter();
        showToast('項目を初期状態に戻しました');
      }
    });
  }

  function registerServiceWorker() {
    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  function init() {
    applyPreferences();
    renderMenuModeState();
    renderPresetChipsInto(document.getElementById('desktop-line-presets'));
    renderPresetChipsInto(document.getElementById('mobile-line-presets'));
    renderPhaseNav();
    renderPhaseContent();
    renderFooter();
    renderAllLivePanels();
    bindGlobalEvents();
    registerServiceWorker();

    // Start 1-second tick
    setInterval(tick, 1000);
    tick();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
