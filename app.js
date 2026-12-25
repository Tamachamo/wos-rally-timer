(() => {
  // 日本時間（JST = UTC+9時間）のミリ秒オフセット
  const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
  const DAY_MS = 86400000;
  const MAX_PIP_ITEMS = 4;
  const DEFAULT_ALLY_TIMER_SEC = 30;

  // ペットスキルレベルごとの行軍速度上昇率（%）
  const PET_SPEED_BONUS = {
    1: 15,
    2: 17,
    3: 19,
    4: 21,
    5: 23,
    6: 25,
    7: 27,
    8: 30
  };
  const DEFAULT_PET_LEVEL = 8;

  // 音声ファイル設定（sounds/ フォルダ内を優先探索し、拡張子は自動判定）
  const VOICE_FILES = ["insert-ready", "rally-ready", "10-second"];
  const VOICE_DIRS = ["./sounds", "."];
  const VOICE_EXTENSIONS = ["mp3", "wav", "m4a", "ogg"];

  // DOM要素
  const gameClockDisplayEl = document.getElementById("gameClockDisplay");
  const jstClockDisplayEl = document.getElementById("jstClockDisplay");
  const clockOffsetBadgeEl = document.getElementById("clockOffsetBadge");
  const toggleSoundBtn = document.getElementById("toggleSoundBtn");
  const testSoundBtn = document.getElementById("testSoundBtn");
  const togglePipBtn = document.getElementById("togglePipBtn");
  const pipPreviewBoxEl = document.getElementById("pipPreviewBox");
  const pipStatusTextEl = document.getElementById("pipStatusText");
  const launchPipNowBtn = document.getElementById("launchPipNowBtn");
  const closePipPreviewBtn = document.getElementById("closePipPreviewBtn");
  const pipCanvasEl = document.getElementById("pipCanvas");
  const pipVideoEl = document.getElementById("pipVideo");

  const toggleClockSyncBtn = document.getElementById("toggleClockSyncBtn");
  const clockSyncPanelEl = document.getElementById("clockSyncPanel");
  const syncHourEl = document.getElementById("syncHour");
  const syncMinEl = document.getElementById("syncMin");
  const syncSecEl = document.getElementById("syncSec");
  const syncJstPreviewEl = document.getElementById("syncJstPreview");
  const fillNextSyncTimeBtn = document.getElementById("fillNextSyncTimeBtn");
  const applyClockSyncBtn = document.getElementById("applyClockSyncBtn");
  const resetClockSyncBtn = document.getElementById("resetClockSyncBtn");
  const clockNudgeBtns = document.querySelectorAll(".clock-nudge-btn");

  const sectionTabBtns = document.querySelectorAll(".section-tab-btn");
  const allySectionEl = document.getElementById("allySection");
  const enemySectionEl = document.getElementById("enemySection");
  const viewAllEmptyStateEl = document.getElementById("viewAllEmptyState");

  const allyEditToolbarEl = document.getElementById("allyEditToolbar");
  const addAllyBtn = document.getElementById("addAllyBtn");
  const allyBatchTimerSecEl = document.getElementById("allyBatchTimerSec");
  const allyStaggerSecEl = document.getElementById("allyStaggerSec");
  const startAllAllyTimerBtn = document.getElementById("startAllAllyTimerBtn");
  const shiftAllAlly10sBtn = document.getElementById("shiftAllAlly10sBtn");
  const shiftAllAlly1mBtn = document.getElementById("shiftAllAlly1mBtn");
  const allyListEl = document.getElementById("allyList");

  const cityListEl = document.getElementById("cityList");
  const addCityBtn = document.getElementById("addCityBtn");
  const startAllBtn = document.getElementById("startAllBtn");
  const resetAllBtn = document.getElementById("resetAllBtn");
  const myMarchListEl = document.getElementById("myMarchList");
  const addMyMarchBtn = document.getElementById("addMyMarchBtn");

  const copyViewUrlBtn = document.getElementById("copyViewUrlBtn");
  const copyEditUrlBtn = document.getElementById("copyEditUrlBtn");
  const newRoomBtn = document.getElementById("newRoomBtn");
  const roomIdDisplay = document.getElementById("roomIdDisplay");
  const syncStatusEl = document.getElementById("syncStatus");
  const modeBadgeEl = document.getElementById("modeBadge");
  const editShareActionsEl = document.getElementById("editShareActions");
  const editToolbarEl = document.getElementById("editToolbar");
  const headerSubtitleEl = document.getElementById("headerSubtitle");

  // 状態変数
  let cities = [];
  let allyRallies = [];
  let myMarches = [];
  let clockOffsetMs = 0; // ホワサバ内時間(UTC)との補正値(ms)
  let currentTab = "all"; // "all" | "ally" | "enemy"

  let lastSyncedUpdatedAt = 0;
  let lastLocalMutationAt = 0;
  let isSyncing = false;
  let isDragging = false;
  let debounceTimer = null;

  // PiP（小窓）状態変数
  let isPipPreviewOpen = false;
  let isPipActive = false;
  let pipStream = null;
  let pipWorker = null;
  let pipFallbackTimerId = null;

  // =========================================================
  // 0. 音声ファイル再生 ＆ カウントダウン通知音エンジン
  // =========================================================
  const SOUND_ENABLED_KEY = "wos_sound_enabled_v1";
  let soundEnabled = true;
  let audioCtx = null;
  let audioUnlocked = false;

  const voiceRawBufferMap = new Map();    // name -> ArrayBuffer | null
  const voiceFetchPromiseMap = new Map(); // name -> Promise<ArrayBuffer | null>
  const voiceAudioBufferMap = new Map();  // name -> AudioBuffer
  const voiceDecodePromiseMap = new Map();// name -> Promise<AudioBuffer | null>

  const prevAllyRemainingMap = new Map();
  const prevLaunchDiffMap = new Map();
  const prevEnemyArrivalMap = new Map();
  const seenAllyTimerStartMap = new Map();
  const seenCityStartMap = new Map();

  let last10SecVoicePlayedAt = 0;
  let lastTickPlayedAt = 0;

  function getOrCreateAudioCtx() {
    if (!audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) {
        audioCtx = new Ctx();
      }
    }
    return audioCtx;
  }

  function decodeAudioCompat(ctx, arrayBuffer) {
    return new Promise((resolve, reject) => {
      const copy = arrayBuffer.slice(0);
      const p = ctx.decodeAudioData(copy, resolve, reject);
      if (p && typeof p.then === "function") {
        p.then(resolve, reject);
      }
    });
  }

  function fetchVoiceRawBuffer(name) {
    if (voiceRawBufferMap.has(name)) {
      return Promise.resolve(voiceRawBufferMap.get(name));
    }
    if (voiceFetchPromiseMap.has(name)) {
      return voiceFetchPromiseMap.get(name);
    }

    const promise = (async () => {
      for (const dir of VOICE_DIRS) {
        for (const ext of VOICE_EXTENSIONS) {
          const path = `${dir}/${name}.${ext}`;
          try {
            const res = await fetch(path, { cache: "force-cache" });
            if (!res.ok) continue;
            const ct = (res.headers.get("content-type") || "").toLowerCase();
            // Cloudflare PagesのHTMLフォールバックを除外
            if (ct.includes("text/html") || ct.includes("application/json")) continue;
            const buf = await res.arrayBuffer();
            if (buf && buf.byteLength > 256) {
              voiceRawBufferMap.set(name, buf);
              return buf;
            }
          } catch (_) {}
        }
      }
      voiceRawBufferMap.set(name, null);
      return null;
    })();

    voiceFetchPromiseMap.set(name, promise);
    return promise;
  }

  function ensureVoiceDecoded(name) {
    if (voiceAudioBufferMap.has(name)) {
      return Promise.resolve(voiceAudioBufferMap.get(name));
    }
    if (voiceDecodePromiseMap.has(name)) {
      return voiceDecodePromiseMap.get(name);
    }

    const ctx = getOrCreateAudioCtx();
    if (!ctx) return Promise.resolve(null);

    const promise = (async () => {
      const raw = await fetchVoiceRawBuffer(name);
      if (!raw) return null;
      try {
        const decoded = await decodeAudioCompat(ctx, raw);
        voiceAudioBufferMap.set(name, decoded);
        return decoded;
      } catch (_) {
        return null;
      } finally {
        voiceDecodePromiseMap.delete(name);
      }
    })();

    voiceDecodePromiseMap.set(name, promise);
    return promise;
  }

  function preloadAllVoices() {
    VOICE_FILES.forEach((name) => {
      fetchVoiceRawBuffer(name);
    });
  }

  function unlockAudio() {
    const ctx = getOrCreateAudioCtx();
    if (!ctx) return;
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
    if (!audioUnlocked) {
      audioUnlocked = true;
      // iOS Safari向けに無音1サンプル再生してAudioContextを確実に解放
      try {
        const silentBuf = ctx.createBuffer(1, 1, 22050);
        const src = ctx.createBufferSource();
        src.buffer = silentBuf;
        src.connect(ctx.destination);
        src.start(0);
      } catch (_) {}
    }
    VOICE_FILES.forEach((name) => {
      ensureVoiceDecoded(name);
    });
  }

  // 最初の画面タップ／クリックで自動的に音声再生権限を解放（iOS Safari対策）
  document.addEventListener("pointerdown", unlockAudio, { passive: true });
  document.addEventListener("keydown", unlockAudio, { passive: true });

  function playToneSequence(notes) {
    const ctx = getOrCreateAudioCtx();
    if (!ctx) return;
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }

    const baseTime = ctx.currentTime + 0.01;
    notes.forEach(({ freq, start, duration, type = "sine", gain = 0.24 }) => {
      const osc = ctx.createOscillator();
      const gainNode = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, baseTime + start);

      gainNode.gain.setValueAtTime(0.0001, baseTime + start);
      gainNode.gain.linearRampToValueAtTime(gain, baseTime + start + 0.012);
      gainNode.gain.exponentialRampToValueAtTime(0.0001, baseTime + start + duration);

      osc.connect(gainNode);
      gainNode.connect(ctx.destination);
      osc.start(baseTime + start);
      osc.stop(baseTime + start + duration + 0.02);
    });
  }

  function playDecodedBuffer(audioBuffer, volume = 1.0) {
    const ctx = getOrCreateAudioCtx();
    if (!ctx || !audioBuffer) return;
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
    const source = ctx.createBufferSource();
    const gainNode = ctx.createGain();
    source.buffer = audioBuffer;
    gainNode.gain.setValueAtTime(volume, ctx.currentTime);
    source.connect(gainNode);
    gainNode.connect(ctx.destination);
    source.start(0);
  }

  function playVoice(name, fallbackFn = null) {
    if (!soundEnabled) return;
    const cached = voiceAudioBufferMap.get(name);
    if (cached) {
      playDecodedBuffer(cached, 1.0);
      return;
    }
    ensureVoiceDecoded(name).then((buf) => {
      if (!soundEnabled) return;
      if (buf) {
        playDecodedBuffer(buf, 1.0);
      } else if (typeof fallbackFn === "function") {
        fallbackFn();
      }
    });
  }

  // 相手集結カウント開始：insert-ready 再生
  function playInsertReadyVoice() {
    playVoice("insert-ready", () => {
      playToneSequence([
        { freq: 783.99, start: 0.0, duration: 0.1, type: "sine", gain: 0.24 },
        { freq: 1046.5, start: 0.11, duration: 0.16, type: "sine", gain: 0.26 }
      ]);
    });
  }

  // 味方集結カウント開始：rally-ready 再生
  function playRallyReadyVoice() {
    playVoice("rally-ready", () => {
      playToneSequence([
        { freq: 659.25, start: 0.0, duration: 0.09, type: "sine", gain: 0.24 },
        { freq: 987.77, start: 0.1, duration: 0.16, type: "sine", gain: 0.26 }
      ]);
    });
  }

  // 残り10秒前：10-second 再生
  function playTenSecondVoice() {
    playVoice("10-second", () => {
      playToneSequence([
        { freq: 932.33, start: 0.0, duration: 0.09, type: "triangle", gain: 0.24 },
        { freq: 932.33, start: 0.12, duration: 0.12, type: "triangle", gain: 0.24 }
      ]);
    });
  }

  // 残り5〜1秒の毎秒カウント音（ピッ）
  function playCountdownTickSound() {
    if (!soundEnabled) return;
    playToneSequence([
      { freq: 880, start: 0.0, duration: 0.08, type: "sine", gain: 0.25 }
    ]);
  }

  // 味方集結 0秒到達時の合図音（明るい上昇3連音）
  function playAllyZeroSound() {
    if (!soundEnabled) return;
    playToneSequence([
      { freq: 880, start: 0.0, duration: 0.13, type: "triangle", gain: 0.28 },
      { freq: 1174.66, start: 0.14, duration: 0.13, type: "triangle", gain: 0.28 },
      { freq: 1567.98, start: 0.28, duration: 0.32, type: "triangle", gain: 0.32 }
    ]);
  }

  // 差し込み発射 0秒到達時の合図音（はっきりした2連発射音）
  function playLaunchZeroSound() {
    if (!soundEnabled) return;
    playToneSequence([
      { freq: 1046.5, start: 0.0, duration: 0.14, type: "sine", gain: 0.3 },
      { freq: 1396.91, start: 0.16, duration: 0.32, type: "sine", gain: 0.34 }
    ]);
  }

  // サーバー同期で他メンバーが「味方集結カウント」を開始した瞬間を検知 → rally-ready
  function detectAndPlayAllyStartSound(nextAllies, isInitial) {
    let shouldPlay = false;
    const nowEpoch = getTimerEpochMs();
    const activeIds = new Set();

    nextAllies.forEach((rally) => {
      activeIds.add(rally.id);
      const startedAt = rally.timerStartedAt;
      const prevStartedAt = seenAllyTimerStartMap.get(rally.id);

      if (
        !isInitial &&
        rally.enabled &&
        startedAt !== null &&
        startedAt !== prevStartedAt
      ) {
        const elapsedSec = (nowEpoch - startedAt) / 1000;
        if (elapsedSec >= -5 && elapsedSec <= 15 && elapsedSec < rally.timerDurationSec) {
          shouldPlay = true;
        }
      }
      seenAllyTimerStartMap.set(rally.id, startedAt);
    });

    for (const id of seenAllyTimerStartMap.keys()) {
      if (!activeIds.has(id)) seenAllyTimerStartMap.delete(id);
    }

    if (shouldPlay) {
      playRallyReadyVoice();
    }
  }

  // サーバー同期で他メンバーが「相手集結カウント」を開始した瞬間を検知 → insert-ready
  function detectAndPlayCityStartSound(nextCities, isInitial) {
    let shouldPlay = false;
    const nowEpoch = getTimerEpochMs();
    const activeIds = new Set();

    nextCities.forEach((city) => {
      activeIds.add(city.id);
      const startedAt = city.isRunning ? city.startTimestamp : null;
      const prevStartedAt = seenCityStartMap.get(city.id);

      if (
        !isInitial &&
        city.isRunning &&
        startedAt !== null &&
        startedAt !== prevStartedAt
      ) {
        const elapsedSec = (nowEpoch - startedAt) / 1000;
        const { arrivalRemainingSec } = calcCityTimes(city, nowEpoch);
        if (elapsedSec >= -5 && elapsedSec <= 15 && arrivalRemainingSec > 0) {
          shouldPlay = true;
        }
      }
      seenCityStartMap.set(city.id, startedAt);
    });

    for (const id of seenCityStartMap.keys()) {
      if (!activeIds.has(id)) seenCityStartMap.delete(id);
    }

    if (shouldPlay) {
      playInsertReadyVoice();
    }
  }

  function loadSoundSetting() {
    try {
      const saved = localStorage.getItem(SOUND_ENABLED_KEY);
      if (saved !== null) {
        soundEnabled = saved === "true";
      }
    } catch (_) {}
    updateSoundBtnUI();
  }

  function updateSoundBtnUI() {
    if (!toggleSoundBtn) return;
    if (soundEnabled) {
      toggleSoundBtn.classList.add("is-on");
      toggleSoundBtn.textContent = "🔔 通知音: ON";
    } else {
      toggleSoundBtn.classList.remove("is-on");
      toggleSoundBtn.textContent = "🔕 通知音: OFF";
    }
  }

  if (toggleSoundBtn) {
    toggleSoundBtn.addEventListener("click", () => {
      unlockAudio();
      soundEnabled = !soundEnabled;
      localStorage.setItem(SOUND_ENABLED_KEY, String(soundEnabled));
      updateSoundBtnUI();
      if (soundEnabled) {
        playCountdownTickSound();
      }
    });
  }

  if (testSoundBtn) {
    testSoundBtn.addEventListener("click", () => {
      unlockAudio();
      const prevEnabled = soundEnabled;
      soundEnabled = true;
      playCountdownTickSound();
      setTimeout(() => {
        playVoice("10-second", () => {
          playToneSequence([
            { freq: 880, start: 0.0, duration: 0.12, type: "triangle", gain: 0.25 },
            { freq: 1318.5, start: 0.14, duration: 0.22, type: "triangle", gain: 0.28 }
          ]);
        });
        soundEnabled = prevEnabled;
      }, 220);
    });
  }

  // 10秒前ボイス・5〜1秒毎秒音・0秒合図音をまとめて判定（味方集結・相手集結 両対応）
  function checkAndTriggerCountdownSounds(gameNowMs, timerEpochNow) {
    let tenSecFired = false;
    let tickFired = false;
    let allyZeroFired = false;
    let launchZeroFired = false;

    const evalThresholds = (prev, curr, onZero) => {
      if (prev === undefined) return;
      if (prev > 10 && curr <= 10 && curr > 8) {
        tenSecFired = true;
      }
      for (let s = 5; s >= 1; s--) {
        if (prev > s && curr <= s && curr > s - 1.2) {
          tickFired = true;
          break;
        }
      }
      if (prev > 0 && curr <= 0 && curr > -2.0) {
        onZero();
      }
    };

    // 1. 味方集結（表示ONのもの）
    const activeAllyIds = new Set();
    allyRallies.forEach((rally) => {
      if (!rally.enabled) return;
      activeAllyIds.add(rally.id);
      const { remainingSec } = calcAllyRemainingSec(rally, gameNowMs, timerEpochNow);
      const prev = prevAllyRemainingMap.get(rally.id);
      evalThresholds(prev, remainingSec, () => {
        allyZeroFired = true;
      });
      prevAllyRemainingMap.set(rally.id, remainingSec);
    });

    for (const id of prevAllyRemainingMap.keys()) {
      if (!activeAllyIds.has(id)) prevAllyRemainingMap.delete(id);
    }

    // 2. 相手集結（自分の行軍入力あり→発射カウント基準／なし→着弾カウント基準）
    const activeMarches = getActiveMyMarches();
    if (activeMarches.length > 0) {
      prevEnemyArrivalMap.clear();
      const activeLaunchKeys = new Set();

      cities.forEach((city) => {
        if (!city.isRunning) return;
        const { arrivalRemainingSec } = calcCityTimes(city, timerEpochNow);
        if (arrivalRemainingSec <= 0) return;

        activeMarches.forEach((march) => {
          const key = `${city.id}__${march.id}`;
          activeLaunchKeys.add(key);
          const launchDiff = arrivalRemainingSec - march.effectiveSec;
          const prev = prevLaunchDiffMap.get(key);
          evalThresholds(prev, launchDiff, () => {
            launchZeroFired = true;
          });
          prevLaunchDiffMap.set(key, launchDiff);
        });
      });

      for (const key of prevLaunchDiffMap.keys()) {
        if (!activeLaunchKeys.has(key)) prevLaunchDiffMap.delete(key);
      }
    } else {
      prevLaunchDiffMap.clear();
      const activeCityIds = new Set();

      cities.forEach((city) => {
        if (!city.isRunning) return;
        activeCityIds.add(city.id);
        const { arrivalRemainingSec } = calcCityTimes(city, timerEpochNow);
        const prev = prevEnemyArrivalMap.get(city.id);
        evalThresholds(prev, arrivalRemainingSec, () => {
          launchZeroFired = true;
        });
        prevEnemyArrivalMap.set(city.id, arrivalRemainingSec);
      });

      for (const id of prevEnemyArrivalMap.keys()) {
        if (!activeCityIds.has(id)) prevEnemyArrivalMap.delete(id);
      }
    }

    const nowMs = Date.now();
    if (tenSecFired && nowMs - last10SecVoicePlayedAt > 800) {
      last10SecVoicePlayedAt = nowMs;
      playTenSecondVoice();
    }
    if (allyZeroFired) {
      playAllyZeroSound();
    }
    if (launchZeroFired) {
      playLaunchZeroSound();
    }
    if (tickFired && !allyZeroFired && !launchZeroFired && nowMs - lastTickPlayedAt > 300) {
      lastTickPlayedAt = nowMs;
      playCountdownTickSound();
    }
  }

  // =========================================================
  // 1. ホワサバ内時間（UTC）＆日本時間（JST）同期・変換機能
  // =========================================================
  const CLOCK_OFFSET_KEY = "wos_clock_offset_v1";

  function loadClockOffset() {
    try {
      const saved = parseFloat(localStorage.getItem(CLOCK_OFFSET_KEY));
      if (Number.isFinite(saved)) {
        clockOffsetMs = saved;
      }
    } catch (_) {}
    updateClockOffsetBadge();
  }

  function saveClockOffset() {
    localStorage.setItem(CLOCK_OFFSET_KEY, String(clockOffsetMs));
    updateClockOffsetBadge();
    updateDisplay();
  }

  function getGameNowMs() {
    return Date.now() + clockOffsetMs;
  }

  function getTimerEpochMs() {
    return Math.abs(clockOffsetMs) <= 300000 ? Date.now() + clockOffsetMs : Date.now();
  }

  function formatUtcClock(ms, showTenth = false) {
    const d = new Date(ms);
    const hh = String(d.getUTCHours()).padStart(2, "0");
    const mm = String(d.getUTCMinutes()).padStart(2, "0");
    const ss = String(d.getUTCSeconds()).padStart(2, "0");
    if (showTenth) {
      const tenth = Math.floor(d.getUTCMilliseconds() / 100);
      return `${hh}:${mm}:${ss}.${tenth}`;
    }
    return `${hh}:${mm}:${ss}`;
  }

  function formatJstClock(ms, showTenth = false) {
    return formatUtcClock(ms + JST_OFFSET_MS, showTenth);
  }

  function formatHmsUtcAndJst(hour, min, sec) {
    const h = ((parseInt(hour, 10) || 0) % 24 + 24) % 24;
    const m = ((parseInt(min, 10) || 0) % 60 + 60) % 60;
    const s = ((parseInt(sec, 10) || 0) % 60 + 60) % 60;
    const utcStr = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    const jstH = (h + 9) % 24;
    const jstStr = `${String(jstH).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    return { utcStr, jstStr };
  }

  function shiftTimeHMS(hour, min, sec, deltaSec) {
    const baseSec = (parseInt(hour, 10) || 0) * 3600 + (parseInt(min, 10) || 0) * 60 + (parseInt(sec, 10) || 0);
    const total = ((baseSec + deltaSec) % 86400 + 86400) % 86400;
    return {
      hour: Math.floor(total / 3600),
      min: Math.floor((total % 3600) / 60),
      sec: total % 60
    };
  }

  function updateSyncJstPreview() {
    const hh = Math.min(23, Math.max(0, parseInt(syncHourEl.value, 10) || 0));
    const mm = Math.min(59, Math.max(0, parseInt(syncMinEl.value, 10) || 0));
    const ss = Math.min(59, Math.max(0, parseInt(syncSecEl.value, 10) || 0));
    const jstHour = (hh + 9) % 24;
    const dayNote = hh + 9 >= 24 ? " (翌日)" : "";
    const jstStr = `${String(jstHour).padStart(2, "0")}:${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}${dayNote}`;
    syncJstPreviewEl.textContent = jstStr;
  }

  function updateClockOffsetBadge() {
    if (Math.abs(clockOffsetMs) < 50) {
      clockOffsetBadgeEl.textContent = "端末UTC標準";
      clockOffsetBadgeEl.classList.remove("is-synced");
    } else {
      const sec = clockOffsetMs / 1000;
      const sign = sec >= 0 ? "+" : "";
      clockOffsetBadgeEl.textContent = `同期補正: ${sign}${sec.toFixed(1)}秒`;
      clockOffsetBadgeEl.classList.add("is-synced");
    }
  }

  function fillNextCleanSyncTime() {
    const nowMs = getGameNowMs();
    const targetSecTotal = Math.ceil((nowMs / 1000 + 5) / 10) * 10;
    const d = new Date(targetSecTotal * 1000);
    syncHourEl.value = d.getUTCHours();
    syncMinEl.value = d.getUTCMinutes();
    syncSecEl.value = d.getUTCSeconds();
    updateSyncJstPreview();
  }

  syncHourEl.addEventListener("input", updateSyncJstPreview);
  syncMinEl.addEventListener("input", updateSyncJstPreview);
  syncSecEl.addEventListener("input", updateSyncJstPreview);

  toggleClockSyncBtn.addEventListener("click", () => {
    const isHidden = clockSyncPanelEl.style.display === "none";
    clockSyncPanelEl.style.display = isHidden ? "flex" : "none";
    if (isHidden) {
      fillNextCleanSyncTime();
    }
  });

  fillNextSyncTimeBtn.addEventListener("click", fillNextCleanSyncTime);

  applyClockSyncBtn.addEventListener("click", () => {
    const hh = Math.min(23, Math.max(0, parseInt(syncHourEl.value, 10) || 0));
    const mm = Math.min(59, Math.max(0, parseInt(syncMinEl.value, 10) || 0));
    const ss = Math.min(59, Math.max(0, parseInt(syncSecEl.value, 10) || 0));

    const nowMs = Date.now();
    const nowDate = new Date(nowMs);
    const targetUtcMs = Date.UTC(
      nowDate.getUTCFullYear(),
      nowDate.getUTCMonth(),
      nowDate.getUTCDate(),
      hh,
      mm,
      ss,
      0
    );

    let diff = targetUtcMs - nowMs;
    while (diff > DAY_MS / 2) diff -= DAY_MS;
    while (diff < -DAY_MS / 2) diff += DAY_MS;

    clockOffsetMs = diff;
    saveClockOffset();

    const original = applyClockSyncBtn.textContent;
    applyClockSyncBtn.textContent = "✅ 同期しました！";
    setTimeout(() => {
      applyClockSyncBtn.textContent = original;
    }, 1500);
  });

  clockNudgeBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const delta = parseInt(btn.dataset.delta, 10) || 0;
      clockOffsetMs += delta;
      saveClockOffset();
    });
  });

  resetClockSyncBtn.addEventListener("click", () => {
    clockOffsetMs = 0;
    saveClockOffset();
  });

  // =========================================================
  // 2. ペット速度UP計算ヘルパー
  // =========================================================
  function getPetBonusPct(level) {
    const lv = parseInt(level, 10);
    return PET_SPEED_BONUS[lv] ?? PET_SPEED_BONUS[DEFAULT_PET_LEVEL];
  }

  function calcEffectiveMarchSec(baseSec, petEnabled, petLevel) {
    if (!petEnabled || baseSec <= 0) return baseSec;
    const bonusPct = getPetBonusPct(petLevel);
    return baseSec / (1 + bonusPct / 100);
  }

  function buildPetLevelOptionsHtml(selectedLevel) {
    const lv = parseInt(selectedLevel, 10) || DEFAULT_PET_LEVEL;
    return Object.entries(PET_SPEED_BONUS)
      .map(
        ([k, pct]) =>
          `<option value="${k}" ${Number(k) === lv ? "selected" : ""}>Lv.${k} (+${pct}%)</option>`
      )
      .join("");
  }

  // =========================================================
  // 3. 部屋ID・モード・表示タブ切替
  // =========================================================
  function generateRoomId() {
    return Math.random().toString(36).substring(2, 8);
  }

  const url = new URL(window.location.href);
  let roomId = url.searchParams.get("room");
  const isViewMode = url.searchParams.get("mode") === "view";

  if (!roomId) {
    roomId = generateRoomId();
    url.searchParams.set("room", roomId);
    window.history.replaceState({}, "", url.toString());
  }
  roomIdDisplay.textContent = roomId;

  if (isViewMode) {
    modeBadgeEl.textContent = "👀 見るだけモード（閲覧専用）";
    modeBadgeEl.classList.add("view-only");
    headerSubtitleEl.textContent = "味方集結の発射カウントダウンと、開始された相手集結が早い順に表示されます。";
    editShareActionsEl.style.display = "none";
    editToolbarEl.style.display = "none";
    allyEditToolbarEl.style.display = "none";
  }

  function applySectionVisibility() {
    sectionTabBtns.forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.tab === currentTab);
    });

    if (currentTab === "ally") {
      allySectionEl.style.display = "block";
      enemySectionEl.style.display = "none";
      viewAllEmptyStateEl.style.display = "none";
      return;
    }

    if (currentTab === "enemy") {
      allySectionEl.style.display = "none";
      enemySectionEl.style.display = "block";
      viewAllEmptyStateEl.style.display = "none";
      return;
    }

    if (!isViewMode) {
      allySectionEl.style.display = "block";
      enemySectionEl.style.display = "block";
      viewAllEmptyStateEl.style.display = "none";
      return;
    }

    // 見るだけURLの「すべて表示」では自分の行軍時間入力ボックスを常に表示
    const activeAllies = allyRallies.filter((r) => r.enabled).length;

    viewAllEmptyStateEl.style.display = "none";
    allySectionEl.style.display = activeAllies > 0 ? "block" : "none";
    enemySectionEl.style.display = "block";
  }

  sectionTabBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      currentTab = btn.dataset.tab || "all";
      applySectionVisibility();
    });
  });

  // =========================================================
  // 4. 自分の行軍時間（行軍ごとに個別ペット設定・localStorage保存）
  // =========================================================
  const MY_MARCHES_STORAGE_KEY = "wos_my_marches_v2";
  const LEGACY_MARCH_KEY = "wos_my_march_time";
  const LEGACY_PET_KEY = "wos_my_pet_v1";

  function makeMyMarchObj(name = "", min = 0, sec = 0, petEnabled = false, petLevel = DEFAULT_PET_LEVEL) {
    return {
      id: "m_" + Date.now().toString(36) + Math.random().toString(36).substring(2, 5),
      name: name || `行軍 ${myMarches.length + 1}`,
      min,
      sec,
      petEnabled: Boolean(petEnabled),
      petLevel: PET_SPEED_BONUS[petLevel] ? Number(petLevel) : DEFAULT_PET_LEVEL
    };
  }

  function normalizeMyMarchObj(m, fallbackPet) {
    return {
      id: m.id || ("m_" + Date.now().toString(36) + Math.random().toString(36).substring(2, 5)),
      name: typeof m.name === "string" ? m.name : "行軍",
      min: Math.max(0, parseInt(m.min, 10) || 0),
      sec: Math.max(0, parseInt(m.sec, 10) || 0),
      petEnabled: typeof m.petEnabled === "boolean" ? m.petEnabled : Boolean(fallbackPet?.enabled),
      petLevel: PET_SPEED_BONUS[m.petLevel]
        ? Number(m.petLevel)
        : (PET_SPEED_BONUS[fallbackPet?.level] ? Number(fallbackPet.level) : DEFAULT_PET_LEVEL)
    };
  }

  function loadMyMarches() {
    let legacyPet = { enabled: false, level: DEFAULT_PET_LEVEL };
    try {
      const savedPet = JSON.parse(localStorage.getItem(LEGACY_PET_KEY));
      if (savedPet && typeof savedPet === "object") {
        legacyPet = savedPet;
      }
    } catch (_) {}

    try {
      const saved = JSON.parse(localStorage.getItem(MY_MARCHES_STORAGE_KEY));
      if (Array.isArray(saved) && saved.length > 0) {
        myMarches = saved.map((m) => normalizeMyMarchObj(m, legacyPet));
      } else {
        const legacy = JSON.parse(localStorage.getItem(LEGACY_MARCH_KEY));
        if (legacy && (legacy.min > 0 || legacy.sec > 0)) {
          myMarches = [
            makeMyMarchObj("行軍 1", legacy.min || 0, legacy.sec || 0, legacyPet.enabled, legacyPet.level)
          ];
        } else {
          myMarches = [makeMyMarchObj("行軍 1", 0, 0, false, DEFAULT_PET_LEVEL)];
        }
      }
    } catch (_) {
      myMarches = [makeMyMarchObj("行軍 1", 0, 0, false, DEFAULT_PET_LEVEL)];
    }
    renderMyMarches();
  }

  function saveMyMarches() {
    localStorage.setItem(MY_MARCHES_STORAGE_KEY, JSON.stringify(myMarches));
    updateDisplay();
  }

  function updateMyMarchRowPetUI(row, march) {
    const toggleBtn = row.querySelector(".my-march-pet-toggle");
    const pill = row.querySelector(".effective-march-pill");
    if (!toggleBtn || !pill) return;

    const pct = getPetBonusPct(march.petLevel);
    const baseSec = Math.max(0, march.min) * 60 + Math.max(0, march.sec);

    if (march.petEnabled) {
      row.classList.add("is-pet-on");
      toggleBtn.classList.add("is-on");
      toggleBtn.textContent = `🐾 ペット: ON (+${pct}%)`;
      if (baseSec > 0) {
        const effSec = calcEffectiveMarchSec(baseSec, true, march.petLevel);
        pill.style.display = "inline-block";
        pill.textContent = `適用 ${formatTime(effSec, true)}`;
      } else {
        pill.style.display = "none";
      }
    } else {
      row.classList.remove("is-pet-on");
      toggleBtn.classList.remove("is-on");
      toggleBtn.textContent = `🐾 ペット: OFF`;
      pill.style.display = "none";
    }
  }

  function renderMyMarches() {
    myMarchListEl.innerHTML = "";
    myMarches.forEach((march) => {
      const row = document.createElement("div");
      row.className = "my-march-item";
      row.innerHTML = `
        <div class="my-march-main-row">
          <input type="text" class="my-march-name" value="${escapeHtml(march.name)}" placeholder="部隊名など" />
          <div class="time-inputs">
            <label><input type="number" class="my-march-min" min="0" max="99" value="${march.min}" /> 分</label>
            <label><input type="number" class="my-march-sec" min="0" max="59" value="${march.sec}" /> 秒</label>
          </div>
          <button type="button" class="btn btn-danger btn-sm btn-delete-march">削除</button>
        </div>
        <div class="my-march-pet-row">
          <button type="button" class="btn btn-xs pet-toggle-btn my-march-pet-toggle">🐾 ペット: OFF</button>
          <select class="pet-level-select my-march-pet-level">
            ${buildPetLevelOptionsHtml(march.petLevel)}
          </select>
          <span class="effective-march-pill" style="display: none;"></span>
        </div>
      `;

      const nameEl = row.querySelector(".my-march-name");
      const minEl = row.querySelector(".my-march-min");
      const secEl = row.querySelector(".my-march-sec");
      const petToggleBtn = row.querySelector(".my-march-pet-toggle");
      const petLevelSelect = row.querySelector(".my-march-pet-level");
      const delBtn = row.querySelector(".btn-delete-march");

      updateMyMarchRowPetUI(row, march);

      nameEl.addEventListener("input", () => {
        march.name = nameEl.value;
        saveMyMarches();
      });

      const updateTime = () => {
        march.min = Math.max(0, parseInt(minEl.value, 10) || 0);
        march.sec = Math.max(0, parseInt(secEl.value, 10) || 0);
        updateMyMarchRowPetUI(row, march);
        saveMyMarches();
      };
      minEl.addEventListener("input", updateTime);
      secEl.addEventListener("input", updateTime);

      petToggleBtn.addEventListener("click", () => {
        march.petEnabled = !march.petEnabled;
        updateMyMarchRowPetUI(row, march);
        saveMyMarches();
      });

      petLevelSelect.addEventListener("change", () => {
        march.petLevel = parseInt(petLevelSelect.value, 10) || DEFAULT_PET_LEVEL;
        updateMyMarchRowPetUI(row, march);
        saveMyMarches();
      });

      delBtn.addEventListener("click", () => {
        if (myMarches.length <= 1) {
          march.min = 0;
          march.sec = 0;
          march.petEnabled = false;
          renderMyMarches();
          saveMyMarches();
        } else {
          myMarches = myMarches.filter((m) => m.id !== march.id);
          renderMyMarches();
          saveMyMarches();
        }
      });

      myMarchListEl.appendChild(row);
    });
  }

  addMyMarchBtn.addEventListener("click", () => {
    myMarches.push(makeMyMarchObj());
    renderMyMarches();
    saveMyMarches();
  });

  function getActiveMyMarches() {
    return myMarches
      .map((m) => {
        const baseSec = Math.max(0, m.min) * 60 + Math.max(0, m.sec);
        const effectiveSec = calcEffectiveMarchSec(baseSec, m.petEnabled, m.petLevel);
        return {
          id: m.id,
          name: (m.name || "").trim() || "行軍",
          baseSec,
          effectiveSec,
          petApplied: Boolean(m.petEnabled) && baseSec > 0,
          petLevel: m.petLevel
        };
      })
      .filter((m) => m.baseSec > 0);
  }

  // =========================================================
  // 5. サーバー同期（Cloudflare D1）
  // =========================================================
  async function pushStateToServer() {
    if (isViewMode) return;
    clearTimeout(debounceTimer);
    const now = Date.now();
    lastLocalMutationAt = now;
    lastSyncedUpdatedAt = now;
    try {
      const res = await fetch(`/api/room/${encodeURIComponent(roomId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cities, allyRallies, updatedAt: now })
      });
      if (!res.ok) throw new Error("Save failed");
      setSyncStatus(true);
    } catch (err) {
      setSyncStatus(false);
    }
  }

  function schedulePushState() {
    if (isViewMode) return;
    lastLocalMutationAt = Date.now();
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      pushStateToServer();
    }, 300);
  }

  function normalizeCityObj(city) {
    return {
      ...city,
      petEnabled: Boolean(city.petEnabled),
      petLevel: PET_SPEED_BONUS[city.petLevel] ? Number(city.petLevel) : DEFAULT_PET_LEVEL
    };
  }

  function normalizeAllyObj(r) {
    const timerSec = Math.min(3600, Math.max(1, parseInt(r.timerSec, 10) || DEFAULT_ALLY_TIMER_SEC));
    const hasRunningTimer =
      typeof r.timerStartedAt === "number" &&
      Number.isFinite(r.timerStartedAt) &&
      typeof r.timerDurationSec === "number" &&
      r.timerDurationSec > 0;

    return {
      id: r.id || ("a_" + Date.now().toString(36) + Math.random().toString(36).substring(2, 5)),
      name: typeof r.name === "string" ? r.name : "味方集結",
      hour: Math.min(23, Math.max(0, parseInt(r.hour, 10) || 0)),
      min: Math.min(59, Math.max(0, parseInt(r.min, 10) || 0)),
      sec: Math.min(59, Math.max(0, parseInt(r.sec, 10) || 0)),
      timerSec,
      timerStartedAt: hasRunningTimer ? r.timerStartedAt : null,
      timerDurationSec: hasRunningTimer ? r.timerDurationSec : 0,
      enabled: typeof r.enabled === "boolean" ? r.enabled : true
    };
  }

  async function pullStateFromServer(isInitial = false) {
    if (isSyncing || isDragging) return;
    isSyncing = true;
    try {
      const res = await fetch(`/api/room/${encodeURIComponent(roomId)}`);
      if (!res.ok) throw new Error("Fetch failed");
      const data = await res.json();
      setSyncStatus(true);

      if (data.cities === null) {
        if (isInitial && !isViewMode) {
          cities = [makeCityObj("集結 A"), makeCityObj("集結 B")];
          allyRallies = [];
          seenAllyTimerStartMap.clear();
          seenCityStartMap.clear();
          renderAll();
          await pushStateToServer();
        } else if (isInitial && isViewMode) {
          cities = [];
          allyRallies = [];
          seenAllyTimerStartMap.clear();
          seenCityStartMap.clear();
          renderAll();
        }
      } else if (
        data.updatedAt > lastSyncedUpdatedAt &&
        Date.now() - lastLocalMutationAt > 600
      ) {
        const activeEl = document.activeElement;
        const isEditingSharedCard =
          !isViewMode &&
          (activeEl?.tagName === "INPUT" || activeEl?.tagName === "SELECT") &&
          activeEl.closest(".city-card, .ally-card") !== null;

        const nextCities = (data.cities || []).map(normalizeCityObj);
        const nextAllies = (data.allyRallies || []).map(normalizeAllyObj);

        // 味方集結／相手集結のカウント開始を検知して開始ボイスを再生
        detectAndPlayAllyStartSound(nextAllies, isInitial);
        detectAndPlayCityStartSound(nextCities, isInitial);

        cities = nextCities;
        allyRallies = nextAllies;
        lastSyncedUpdatedAt = data.updatedAt;
        if (!isEditingSharedCard && !isDragging) {
          renderAll();
        }
      }
    } catch (err) {
      setSyncStatus(false);
    } finally {
      isSyncing = false;
    }
  }

  function setSyncStatus(ok) {
    if (ok) {
      syncStatusEl.textContent = "🟢 ルーム同期中";
      syncStatusEl.classList.remove("error");
    } else {
      syncStatusEl.textContent = "⚠️ 同期エラー（D1設定を確認）";
      syncStatusEl.classList.add("error");
    }
  }

  // =========================================================
  // 6. 味方集結（時刻指定 ＆ 押下からの●●秒タイマー開始）
  // =========================================================
  function getNextDefaultAllyTime() {
    const staggerSec = Math.max(0, parseInt(allyStaggerSecEl?.value, 10) || 0);
    if (allyRallies.length > 0) {
      const last = allyRallies[allyRallies.length - 1];
      return shiftTimeHMS(last.hour, last.min, last.sec, staggerSec);
    }
    const nowMs = getGameNowMs();
    const targetSecTotal = Math.ceil((nowMs / 1000 + 60) / 10) * 10;
    const d = new Date(targetSecTotal * 1000);
    return {
      hour: d.getUTCHours(),
      min: d.getUTCMinutes(),
      sec: d.getUTCSeconds()
    };
  }

  function getNextDefaultAllyTimerSec() {
    const base = Math.max(1, parseInt(allyBatchTimerSecEl?.value, 10) || DEFAULT_ALLY_TIMER_SEC);
    const stagger = Math.max(0, parseInt(allyStaggerSecEl?.value, 10) || 0);
    if (allyRallies.length === 0) return base;
    const lastTimerSec = parseInt(allyRallies[allyRallies.length - 1].timerSec, 10) || base;
    return Math.min(3600, lastTimerSec + stagger);
  }

  function makeAllyObj() {
    const t = getNextDefaultAllyTime();
    return {
      id: "a_" + Date.now().toString(36) + Math.random().toString(36).substring(2, 5),
      name: `味方集結 ${allyRallies.length + 1}`,
      hour: t.hour,
      min: t.min,
      sec: t.sec,
      timerSec: getNextDefaultAllyTimerSec(),
      timerStartedAt: null,
      timerDurationSec: 0,
      enabled: true
    };
  }

  function calcAllyRemainingSec(rally, gameNowMs, timerEpochNow = getTimerEpochMs()) {
    if (rally.timerStartedAt !== null && rally.timerDurationSec > 0) {
      const elapsedSec = (timerEpochNow - rally.timerStartedAt) / 1000;
      const remainingSec = rally.timerDurationSec - elapsedSec;
      return {
        remainingSec,
        targetUtcMs: gameNowMs + remainingSec * 1000
      };
    }

    const d = new Date(gameNowMs);
    const todayTargetMs = Date.UTC(
      d.getUTCFullYear(),
      d.getUTCMonth(),
      d.getUTCDate(),
      rally.hour,
      rally.min,
      rally.sec,
      0
    );
    let diffMs = todayTargetMs - gameNowMs;
    if (diffMs < -DAY_MS / 2) diffMs += DAY_MS;
    if (diffMs > DAY_MS / 2) diffMs -= DAY_MS;
    return {
      remainingSec: diffMs / 1000,
      targetUtcMs: gameNowMs + diffMs
    };
  }

  // 単体の味方集結で「●●秒タイマー開始」→ rally-ready 再生
  function startAllyCountdownTimer(id) {
    const rally = allyRallies.find((r) => r.id === id);
    if (!rally) return;

    unlockAudio();
    const sec = Math.min(3600, Math.max(1, parseInt(rally.timerSec, 10) || DEFAULT_ALLY_TIMER_SEC));
    const nowEpoch = getTimerEpochMs();
    const targetDate = new Date(getGameNowMs() + sec * 1000);

    rally.timerSec = sec;
    rally.timerStartedAt = nowEpoch;
    rally.timerDurationSec = sec;
    rally.hour = targetDate.getUTCHours();
    rally.min = targetDate.getUTCMinutes();
    rally.sec = targetDate.getUTCSeconds();
    rally.enabled = true;

    prevAllyRemainingMap.set(rally.id, sec);
    seenAllyTimerStartMap.set(rally.id, nowEpoch);
    playRallyReadyVoice();

    renderAllyRallies();
    applySectionVisibility();
    updateDisplay();
    pushStateToServer();
  }

  // 登録済み味方集結すべてを一斉タイマー開始 → rally-ready 再生
  function startAllAllyCountdownTimers() {
    if (allyRallies.length === 0) return;

    unlockAudio();
    const baseSec = Math.min(3600, Math.max(1, parseInt(allyBatchTimerSecEl?.value, 10) || DEFAULT_ALLY_TIMER_SEC));
    const staggerSec = Math.max(0, parseInt(allyStaggerSecEl?.value, 10) || 0);
    const nowEpoch = getTimerEpochMs();
    const nowGameMs = getGameNowMs();

    allyRallies.forEach((rally, idx) => {
      const dur = Math.min(3600, baseSec + idx * staggerSec);
      const targetDate = new Date(nowGameMs + dur * 1000);
      rally.timerSec = dur;
      rally.timerStartedAt = nowEpoch;
      rally.timerDurationSec = dur;
      rally.hour = targetDate.getUTCHours();
      rally.min = targetDate.getUTCMinutes();
      rally.sec = targetDate.getUTCSeconds();
      rally.enabled = true;
      prevAllyRemainingMap.set(rally.id, dur);
      seenAllyTimerStartMap.set(rally.id, nowEpoch);
    });

    playRallyReadyVoice();

    renderAllyRallies();
    applySectionVisibility();
    updateDisplay();
    pushStateToServer();
  }

  function addAllyRally() {
    allyRallies.push(makeAllyObj());
    renderAllyRallies();
    applySectionVisibility();
    pushStateToServer();
  }

  function deleteAllyRally(id) {
    allyRallies = allyRallies.filter((r) => r.id !== id);
    prevAllyRemainingMap.delete(id);
    seenAllyTimerStartMap.delete(id);
    renderAllyRallies();
    applySectionVisibility();
    pushStateToServer();
  }

  function shiftAllAllyRallies(deltaSec) {
    if (allyRallies.length === 0) return;
    allyRallies.forEach((r) => {
      if (r.timerStartedAt !== null && r.timerDurationSec > 0) {
        r.timerDurationSec = Math.max(1, r.timerDurationSec + deltaSec);
      }
      const next = shiftTimeHMS(r.hour, r.min, r.sec, deltaSec);
      r.hour = next.hour;
      r.min = next.min;
      r.sec = next.sec;
    });
    renderAllyRallies();
    updateDisplay();
    pushStateToServer();
  }

  // =========================================================
  // 7. 相手都市データ操作・計算
  // =========================================================
  function formatTime(totalSeconds, showDecimal = true) {
    if (totalSeconds <= 0) return showDecimal ? "00:00.0" : "00:00";
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    const minStr = String(mins).padStart(2, "0");
    if (showDecimal) {
      return `${minStr}:${secs.toFixed(1).padStart(4, "0")}`;
    }
    return `${minStr}:${String(Math.floor(secs)).padStart(2, "0")}`;
  }

  function formatCountdownLong(totalSeconds, showDecimal = true) {
    if (totalSeconds <= 0) return showDecimal ? "00:00.0" : "00:00";
    if (totalSeconds < 3600) {
      return formatTime(totalSeconds, showDecimal);
    }
    const hrs = Math.floor(totalSeconds / 3600);
    const rem = totalSeconds % 3600;
    const mins = Math.floor(rem / 60);
    const secs = rem % 60;
    const hStr = String(hrs).padStart(2, "0");
    const mStr = String(mins).padStart(2, "0");
    if (showDecimal) {
      return `${hStr}:${mStr}:${secs.toFixed(1).padStart(4, "0")}`;
    }
    return `${hStr}:${mStr}:${String(Math.floor(secs)).padStart(2, "0")}`;
  }

  function makeCityObj(name = "") {
    return {
      id: Date.now().toString(36) + Math.random().toString(36).substring(2, 5),
      name: name || `都市 ${cities.length + 1}`,
      marchMin: 0,
      marchSec: 30,
      petEnabled: false,
      petLevel: DEFAULT_PET_LEVEL,
      waitMin: 5,
      waitSec: 0,
      isRunning: false,
      startTimestamp: null,
      initialTotalWaitSec: 300,
      pausedRemainingWaitSec: 300
    };
  }

  function getConfiguredWaitSec(city) {
    return Math.max(0, city.waitMin) * 60 + Math.max(0, city.waitSec);
  }

  function getBaseMarchSec(city) {
    return Math.max(0, city.marchMin) * 60 + Math.max(0, city.marchSec);
  }

  function getEffectiveMarchSec(city) {
    return calcEffectiveMarchSec(getBaseMarchSec(city), city.petEnabled, city.petLevel);
  }

  function calcCityTimes(city, timerEpochNow) {
    const marchSec = getEffectiveMarchSec(city);
    let currentWaitSec = city.pausedRemainingWaitSec;
    let elapsedAfterWait = 0;

    if (city.isRunning && city.startTimestamp !== null) {
      const elapsed = (timerEpochNow - city.startTimestamp) / 1000;
      const diff = city.initialTotalWaitSec - elapsed;
      if (diff >= 0) {
        currentWaitSec = diff;
      } else {
        currentWaitSec = 0;
        elapsedAfterWait = Math.abs(diff);
      }
    }

    const remainingMarchSec = Math.max(0, marchSec - elapsedAfterWait);
    const arrivalRemainingSec = currentWaitSec + remainingMarchSec;
    return { currentWaitSec, arrivalRemainingSec };
  }

  function addCity() {
    cities.push(makeCityObj());
    renderCities();
    applySectionVisibility();
    pushStateToServer();
  }

  function deleteCity(id) {
    cities = cities.filter((c) => c.id !== id);
    seenCityStartMap.delete(id);
    prevEnemyArrivalMap.delete(id);
    renderCities();
    applySectionVisibility();
    pushStateToServer();
  }

  // 相手集結カウント開始 → insert-ready 再生
  function toggleStartCity(id) {
    const city = cities.find((c) => c.id === id);
    if (!city) return;

    unlockAudio();
    const nowEpoch = getTimerEpochMs();
    if (city.isRunning) {
      const elapsed = (nowEpoch - city.startTimestamp) / 1000;
      city.pausedRemainingWaitSec = Math.max(0, city.initialTotalWaitSec - elapsed);
      city.isRunning = false;
      city.startTimestamp = null;
      seenCityStartMap.set(city.id, null);
    } else {
      if (city.pausedRemainingWaitSec <= 0) {
        city.pausedRemainingWaitSec = getConfiguredWaitSec(city);
      }
      city.initialTotalWaitSec = city.pausedRemainingWaitSec;
      city.startTimestamp = nowEpoch;
      city.isRunning = true;
      seenCityStartMap.set(city.id, nowEpoch);
      playInsertReadyVoice();
    }
    renderCities();
    applySectionVisibility();
    pushStateToServer();
  }

  function resetCity(id) {
    const city = cities.find((c) => c.id === id);
    if (!city) return;
    city.isRunning = false;
    city.startTimestamp = null;
    city.pausedRemainingWaitSec = getConfiguredWaitSec(city);
    city.initialTotalWaitSec = city.pausedRemainingWaitSec;
    seenCityStartMap.set(city.id, null);
    prevEnemyArrivalMap.delete(city.id);
    renderCities();
    applySectionVisibility();
    pushStateToServer();
  }

  // =========================================================
  // 8. 編集画面用：共通の自由ドラッグ並び替え（味方・相手両対応）
  // =========================================================
  function attachDragHandler(handle, card, listEl, cardSelector, onReordered) {
    handle.addEventListener("pointerdown", (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      e.preventDefault();

      isDragging = true;
      document.body.classList.add("is-dragging-any");

      const pointerId = e.pointerId;
      const startRect = card.getBoundingClientRect();
      const offsetX = e.clientX - startRect.left;
      const offsetY = e.clientY - startRect.top;

      const ghost = card.cloneNode(true);
      const origSelect = card.querySelector("select");
      const ghostSelect = ghost.querySelector("select");
      if (origSelect && ghostSelect) ghostSelect.value = origSelect.value;

      ghost.classList.remove("is-drag-placeholder");
      ghost.classList.add("drag-ghost");
      ghost.style.width = `${startRect.width}px`;
      ghost.style.height = `${startRect.height}px`;
      ghost.style.transform = `translate3d(${startRect.left}px, ${startRect.top}px, 0) scale(1.02)`;
      document.body.appendChild(ghost);

      card.classList.add("is-drag-placeholder");

      let pointerX = e.clientX;
      let pointerY = e.clientY;
      let scrollRafId = null;

      const reorderPlaceholder = (x, y) => {
        const allCards = Array.from(listEl.querySelectorAll(cardSelector));
        if (allCards.length <= 1) return;

        let targetCard = null;
        for (const other of allCards) {
          if (other === card) continue;
          const r = other.getBoundingClientRect();
          if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
            targetCard = other;
            break;
          }
        }

        if (!targetCard) {
          const first = allCards[0];
          const last = allCards[allCards.length - 1];
          const firstRect = first.getBoundingClientRect();
          const lastRect = last.getBoundingClientRect();

          if (y < firstRect.top || (y <= firstRect.bottom && x < firstRect.left)) {
            if (first !== card) first.before(card);
            return;
          }
          if (y > lastRect.bottom || (y >= lastRect.top && x > lastRect.right)) {
            if (last !== card) last.after(card);
            return;
          }
          return;
        }

        const currentIndex = allCards.indexOf(card);
        const targetIndex = allCards.indexOf(targetCard);
        if (currentIndex < targetIndex) {
          targetCard.after(card);
        } else {
          targetCard.before(card);
        }
      };

      const autoScrollLoop = () => {
        if (!isDragging) return;
        const edge = 70;
        const maxSpeed = 14;
        let dy = 0;

        if (pointerY < edge) {
          dy = -Math.ceil(((edge - pointerY) / edge) * maxSpeed);
        } else if (pointerY > window.innerHeight - edge) {
          dy = Math.ceil(((pointerY - (window.innerHeight - edge)) / edge) * maxSpeed);
        }

        if (dy !== 0) {
          window.scrollBy(0, dy);
          reorderPlaceholder(pointerX, pointerY);
        }
        scrollRafId = requestAnimationFrame(autoScrollLoop);
      };
      scrollRafId = requestAnimationFrame(autoScrollLoop);

      const onPointerMove = (moveEvent) => {
        if (moveEvent.pointerId !== pointerId) return;
        pointerX = moveEvent.clientX;
        pointerY = moveEvent.clientY;

        ghost.style.transform = `translate3d(${pointerX - offsetX}px, ${pointerY - offsetY}px, 0) scale(1.02)`;
        reorderPlaceholder(pointerX, pointerY);
      };

      const finishDrag = (endEvent) => {
        if (endEvent && endEvent.pointerId !== undefined && endEvent.pointerId !== pointerId) {
          return;
        }

        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", finishDrag);
        window.removeEventListener("pointercancel", finishDrag);
        window.removeEventListener("blur", finishDrag);

        if (scrollRafId !== null) cancelAnimationFrame(scrollRafId);
        if (ghost.parentNode) ghost.parentNode.removeChild(ghost);

        card.classList.remove("is-drag-placeholder");
        document.body.classList.remove("is-dragging-any");
        isDragging = false;

        const orderedIds = Array.from(listEl.querySelectorAll(cardSelector)).map(
          (el) => el.dataset.id
        );
        onReordered(orderedIds);
        updateDisplay();
        pushStateToServer();
      };

      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", finishDrag);
      window.addEventListener("pointercancel", finishDrag);
      window.addEventListener("blur", finishDrag);
    });
  }

  // =========================================================
  // 9. 小窓（Picture-in-Picture）最大4件表示・味方集結優先・iPhone対応
  // =========================================================
  function isIOSNonSafariBrowser() {
    const ua = navigator.userAgent || "";
    const isIOS = /iPhone|iPad|iPod/i.test(ua);
    if (!isIOS) return false;
    return /CriOS|FxiOS|EdgiOS|Line\/|Discord/i.test(ua) || !/Safari/i.test(ua);
  }

  function updatePipUI(statusText = "", isError = false) {
    pipPreviewBoxEl.style.display = isPipPreviewOpen || isPipActive ? "flex" : "none";
    pipPreviewBoxEl.classList.toggle("is-error", Boolean(isError));

    if (isPipActive) {
      togglePipBtn.classList.add("is-active");
      togglePipBtn.textContent = "✕ 小窓を終了";
      launchPipNowBtn.style.display = "none";
      pipStatusTextEl.textContent =
        statusText || "🟢 小窓表示中（最大4件・味方集結を優先表示）！このままホワサバを開いてください。";
    } else if (isPipPreviewOpen) {
      togglePipBtn.classList.remove("is-active");
      togglePipBtn.textContent = "🪟 小窓プレビュー中";
      launchPipNowBtn.style.display = "inline-block";
      pipStatusTextEl.textContent =
        statusText || "✅ 準備完了！「🪟 小窓にする」をタップしてください。";
    } else {
      togglePipBtn.classList.remove("is-active");
      togglePipBtn.textContent = "🪟 小窓で起動";
      launchPipNowBtn.style.display = "inline-block";
    }
  }

  function pickOptimalPipState(gameNowMs, timerEpochNow) {
    const activeAllies = allyRallies
      .filter((r) => r.enabled)
      .map((rally) => ({
        rally,
        ...calcAllyRemainingSec(rally, gameNowMs, timerEpochNow)
      }))
      .filter((item) => item.remainingSec > -3)
      .sort((a, b) => a.remainingSec - b.remainingSec);

    if (activeAllies.length > 0) {
      return {
        mode: "ally",
        items: activeAllies.slice(0, MAX_PIP_ITEMS)
      };
    }

    const activeMarches = getActiveMyMarches();
    const runningCities = cities
      .filter((c) => c.isRunning)
      .map((city) => ({
        city,
        ...calcCityTimes(city, timerEpochNow)
      }))
      .filter((item) => item.arrivalRemainingSec > 0);

    if (runningCities.length > 0 && activeMarches.length > 0) {
      const pairs = [];
      runningCities.forEach(({ city, arrivalRemainingSec }) => {
        activeMarches.forEach((march) => {
          pairs.push({
            city,
            march,
            arrivalRemainingSec,
            launchDiff: arrivalRemainingSec - march.effectiveSec
          });
        });
      });

      const upcoming = pairs
        .filter((p) => p.launchDiff > -3)
        .sort((a, b) => a.launchDiff - b.launchDiff);

      if (upcoming.length > 0) {
        return {
          mode: "launch",
          items: upcoming.slice(0, MAX_PIP_ITEMS)
        };
      }

      pairs.sort((a, b) => b.launchDiff - a.launchDiff);
      return {
        mode: "launch-late",
        items: pairs.slice(0, MAX_PIP_ITEMS)
      };
    }

    if (runningCities.length > 0) {
      runningCities.sort((a, b) => a.arrivalRemainingSec - b.arrivalRemainingSec);
      return {
        mode: "enemy-only",
        items: runningCities.slice(0, MAX_PIP_ITEMS)
      };
    }

    return { mode: "idle", items: [] };
  }

  function truncateCanvasText(ctx, text, maxWidth) {
    if (ctx.measureText(text).width <= maxWidth) return text;
    let s = text;
    while (s.length > 1 && ctx.measureText(s + "…").width > maxWidth) {
      s = s.slice(0, -1);
    }
    return s + "…";
  }

  function drawRoundedRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  function drawPipFrame() {
    if (!pipCanvasEl) return;
    const ctx = pipCanvasEl.getContext("2d");
    if (!ctx) return;

    const W = pipCanvasEl.width;
    const H = pipCanvasEl.height;
    const gameNowMs = getGameNowMs();
    const timerEpochNow = getTimerEpochMs();
    const state = pickOptimalPipState(gameNowMs, timerEpochNow);
    const items = state.items || [];
    const primary = items[0] || null;

    let overallTheme = "normal";
    if (state.mode === "launch" && primary) {
      if (primary.launchDiff <= 0) overallTheme = "now";
      else if (primary.launchDiff <= 5) overallTheme = "soon";
    } else if (state.mode === "ally" && primary) {
      if (primary.remainingSec <= 0) overallTheme = "now";
      else if (primary.remainingSec <= 5) overallTheme = "soon";
      else overallTheme = "ally";
    } else if (state.mode === "idle") {
      overallTheme = "idle";
    }

    const blinkOn = Math.floor(Date.now() / 350) % 2 === 0;

    let bgColor = "#0b132b";
    let borderColor = "#38bdf8";
    if (overallTheme === "now") {
      bgColor = items.length === 1 ? (blinkOn ? "#991b1b" : "#dc2626") : "#2a0a0a";
      borderColor = blinkOn ? "#fef08a" : "#ef4444";
    } else if (overallTheme === "soon") {
      bgColor = items.length === 1 ? "#451a03" : "#1c1206";
      borderColor = "#f59e0b";
    } else if (overallTheme === "ally") {
      bgColor = "#06231b";
      borderColor = "#10b981";
    } else if (overallTheme === "idle") {
      bgColor = "#0f172a";
      borderColor = "#475569";
    }

    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, W - 8, H - 8);

    const fontSans = '-apple-system, BlinkMacSystemFont, "Hiragino Sans", "Noto Sans JP", sans-serif';
    const fontMono = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

    ctx.fillStyle = "rgba(15, 23, 42, 0.72)";
    ctx.fillRect(8, 8, W - 16, 48);

    let topTag = `🎯 差し込み (${items.length}件)`;
    let topTagBg = "#0284c7";
    if (overallTheme === "now") {
      topTag = state.mode === "ally" ? "🔥 今すぐ集結！" : "🔥 今すぐ発射！";
      topTagBg = "#ef4444";
    } else if (overallTheme === "soon") {
      topTag = state.mode === "ally" ? "⚡ まもなく集結" : "⚡ まもなく発射";
      topTagBg = "#d97706";
    } else if (state.mode === "launch-late") {
      topTag = "⏱ 発射タイミング経過";
      topTagBg = "#64748b";
    } else if (state.mode === "enemy-only") {
      topTag = `⚔️ 相手着弾 (${items.length}件)`;
      topTagBg = "#0369a1";
    } else if (state.mode === "ally") {
      topTag = `🚩 味方集結 (${items.length}件)`;
      topTagBg = "#059669";
    } else if (state.mode === "idle") {
      topTag = "❄️ ホワサバ タイマー";
      topTagBg = "#334155";
    }

    drawRoundedRect(ctx, 16, 15, 238, 34, 8);
    ctx.fillStyle = topTagBg;
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.font = `bold 19px ${fontSans}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(topTag, 28, 32);

    const jstNow = formatJstClock(gameNowMs, false);
    const utcNow = formatUtcClock(gameNowMs, false);
    ctx.textAlign = "right";
    ctx.font = `bold 19px ${fontMono}`;
    ctx.fillStyle = "#fde047";
    ctx.fillText(`JST ${jstNow}`, W - 170, 32);
    ctx.fillStyle = "#93c5fd";
    ctx.fillText(`UTC ${utcNow}`, W - 18, 32);

    if (state.mode === "idle" || items.length === 0) {
      ctx.textAlign = "center";
      ctx.fillStyle = "#e2e8f0";
      ctx.font = `bold 38px ${fontSans}`;
      ctx.fillText("カウント開始待機中", W / 2, H / 2 - 12);
      ctx.fillStyle = "#94a3b8";
      ctx.font = `bold 22px ${fontSans}`;
      ctx.fillText("味方集結または相手集結が始まると最大4件まで自動表示します", W / 2, H / 2 + 44);
      return;
    }

    if (items.length === 1) {
      drawPipSingleView(ctx, W, H, state.mode, primary, overallTheme, gameNowMs, fontSans, fontMono);
      return;
    }

    const areaTop = 64;
    const areaBottom = H - 12;
    const areaHeight = areaBottom - areaTop;
    const gap = 8;
    const count = items.length;
    const rowH = Math.min(116, Math.floor((areaHeight - gap * (count - 1)) / count));
    const totalListH = rowH * count + gap * (count - 1);
    const startY = areaTop + Math.floor((areaHeight - totalListH) / 2);
    const rowX = 16;
    const rowW = W - 32;
    const rankMarks = ["①", "②", "③", "④"];

    items.forEach((item, idx) => {
      const y = startY + idx * (rowH + gap);
      let rowState = "normal";
      let titleText = "";
      let subText = "";
      let timeText = "";

      if (state.mode === "launch" || state.mode === "launch-late") {
        const { city, march, arrivalRemainingSec, launchDiff } = item;
        const petTag = march.petApplied ? ` 🐾Lv.${march.petLevel}` : "";
        titleText = `${rankMarks[idx]} ${city.name} ◀ ${march.name}${petTag}`;

        const launchTargetMs = gameNowMs + launchDiff * 1000;
        subText = `着弾 ${formatTime(arrivalRemainingSec, false)}  |  発射 JST ${formatJstClock(launchTargetMs, false)}`;

        if (launchDiff <= 0 && launchDiff > -3) {
          rowState = "now";
          timeText = "🔥今すぐ！";
        } else if (launchDiff <= -3) {
          rowState = "late";
          timeText = `${Math.abs(launchDiff).toFixed(1)}秒遅れ`;
        } else {
          rowState = launchDiff <= 5 ? "soon" : "normal";
          timeText = formatCountdownLong(launchDiff, true);
        }
      } else if (state.mode === "enemy-only") {
        const { city, arrivalRemainingSec } = item;
        const arrivalEpochMs = gameNowMs + arrivalRemainingSec * 1000;
        titleText = `${rankMarks[idx]} ${city.name}`;
        subText = `着弾予定 JST ${formatJstClock(arrivalEpochMs, false)} / UTC ${formatUtcClock(arrivalEpochMs, false)}`;
        rowState = arrivalRemainingSec <= 5 ? "soon" : "normal";
        timeText = formatCountdownLong(arrivalRemainingSec, true);
      } else if (state.mode === "ally") {
        const { rally, remainingSec, targetUtcMs } = item;
        const utcStr = formatUtcClock(targetUtcMs, false);
        const jstStr = formatJstClock(targetUtcMs, false);
        titleText = `${rankMarks[idx]} ${rally.name}`;
        subText = `UTC ${utcStr}  /  JST ${jstStr}`;
        if (remainingSec <= 0) {
          rowState = "now";
          timeText = "🔥今すぐ！";
        } else if (remainingSec <= 5) {
          rowState = "soon";
          timeText = formatCountdownLong(remainingSec, true);
        } else {
          rowState = "ally";
          timeText = formatCountdownLong(remainingSec, true);
        }
      }

      let cardBg = idx === 0 ? "#172554" : "#131c31";
      let cardBorder = idx === 0 ? "#38bdf8" : "#334155";
      let accentColor = idx === 0 ? "#38bdf8" : "#64748b";
      let timeColor = idx === 0 ? "#38bdf8" : "#e2e8f0";

      if (rowState === "now") {
        cardBg = blinkOn ? "#991b1b" : "#dc2626";
        cardBorder = "#fef08a";
        accentColor = "#fef08a";
        timeColor = "#fef08a";
      } else if (rowState === "soon") {
        cardBg = "#451a03";
        cardBorder = "#f59e0b";
        accentColor = "#fbbf24";
        timeColor = "#fde047";
      } else if (rowState === "late") {
        cardBg = "#1e293b";
        cardBorder = "#475569";
        accentColor = "#ef4444";
        timeColor = "#fca5a5";
      } else if (rowState === "ally") {
        cardBg = idx === 0 ? "#064e3b" : "#0b2e26";
        cardBorder = idx === 0 ? "#10b981" : "#065f46";
        accentColor = idx === 0 ? "#34d399" : "#059669";
        timeColor = "#6ee7b7";
      }

      drawRoundedRect(ctx, rowX, y, rowW, rowH, 10);
      ctx.fillStyle = cardBg;
      ctx.fill();
      ctx.strokeStyle = cardBorder;
      ctx.lineWidth = idx === 0 || rowState === "now" || rowState === "soon" ? 3 : 2;
      ctx.stroke();

      drawRoundedRect(ctx, rowX + 6, y + 8, 7, rowH - 16, 4);
      ctx.fillStyle = accentColor;
      ctx.fill();

      let rightFont = `900 50px ${fontMono}`;
      let rightReserveW = 228;
      if (rowState === "now") {
        rightFont = `900 40px ${fontSans}`;
        rightReserveW = 216;
      } else if (rowState === "late") {
        rightFont = `800 32px ${fontMono}`;
        rightReserveW = 216;
      } else if (timeText.length >= 9) {
        rightFont = `900 38px ${fontMono}`;
        rightReserveW = 248;
      } else if (rowH >= 104) {
        rightFont = `900 54px ${fontMono}`;
        rightReserveW = 244;
      }

      const leftMaxW = rowW - 28 - rightReserveW;
      const titleFontSize = rowH >= 104 ? 27 : 24;
      const subFontSize = rowH >= 104 ? 20 : 18;
      const titleY = y + Math.round(rowH * 0.34);
      const subY = y + Math.round(rowH * 0.72);

      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#f8fafc";
      ctx.font = `bold ${titleFontSize}px ${fontSans}`;
      ctx.fillText(truncateCanvasText(ctx, titleText, leftMaxW), rowX + 22, titleY);

      ctx.fillStyle = rowState === "now" ? "#fef08a" : "#cbd5e1";
      ctx.font = `bold ${subFontSize}px ${fontMono}`;
      ctx.fillText(truncateCanvasText(ctx, subText, leftMaxW), rowX + 22, subY);

      ctx.textAlign = "right";
      ctx.fillStyle = timeColor;
      ctx.font = rightFont;
      ctx.fillText(timeText, rowX + rowW - 16, y + Math.round(rowH * 0.52));
    });
  }

  function drawPipSingleView(ctx, W, H, mode, item, theme, gameNowMs, fontSans, fontMono) {
    if (mode === "launch" || mode === "launch-late") {
      const { city, march, arrivalRemainingSec, launchDiff } = item;
      const petTag = march.petApplied ? ` 🐾Lv.${march.petLevel}` : "";
      const titleText = `${city.name}  ◀  ${march.name}${petTag}`;

      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#f8fafc";
      ctx.font = `bold 32px ${fontSans}`;
      ctx.fillText(truncateCanvasText(ctx, titleText, W - 44), 24, 108);

      ctx.textAlign = "center";
      if (launchDiff <= 0 && launchDiff > -3) {
        ctx.fillStyle = "#fef08a";
        ctx.font = `900 84px ${fontSans}`;
        ctx.fillText("🔥 今すぐ発射！", W / 2, 240);
      } else if (launchDiff <= -3) {
        ctx.fillStyle = "#fca5a5";
        ctx.font = `800 66px ${fontMono}`;
        ctx.fillText(`${Math.abs(launchDiff).toFixed(1)}秒遅れ`, W / 2, 240);
      } else {
        ctx.fillStyle = theme === "soon" ? "#fde047" : "#38bdf8";
        ctx.font = `900 116px ${fontMono}`;
        ctx.fillText(formatCountdownLong(launchDiff, true), W / 2, 242);
      }

      ctx.fillStyle = "rgba(15, 23, 42, 0.78)";
      ctx.fillRect(8, H - 68, W - 16, 60);

      const launchTargetMs = gameNowMs + launchDiff * 1000;
      const footerText = `相手着弾 ${formatTime(arrivalRemainingSec, false)}   |   発射予定 JST ${formatJstClock(launchTargetMs, false)} / UTC ${formatUtcClock(launchTargetMs, false)}`;
      ctx.textAlign = "center";
      ctx.fillStyle = "#e2e8f0";
      ctx.font = `bold 21px ${fontMono}`;
      ctx.fillText(truncateCanvasText(ctx, footerText, W - 32), W / 2, H - 38);
    } else if (mode === "enemy-only") {
      const { city, arrivalRemainingSec } = item;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#f8fafc";
      ctx.font = `bold 32px ${fontSans}`;
      ctx.fillText(truncateCanvasText(ctx, `${city.name}（着弾カウント）`, W - 44), 24, 108);

      ctx.textAlign = "center";
      ctx.fillStyle = "#38bdf8";
      ctx.font = `900 116px ${fontMono}`;
      ctx.fillText(formatCountdownLong(arrivalRemainingSec, true), W / 2, 242);

      ctx.fillStyle = "rgba(15, 23, 42, 0.78)";
      ctx.fillRect(8, H - 68, W - 16, 60);
      ctx.fillStyle = "#cbd5e1";
      ctx.font = `bold 20px ${fontSans}`;
      ctx.fillText("自分の行軍時間を入力すると「発射まで」を最大4行軍表示します", W / 2, H - 38);
    } else if (mode === "ally") {
      const { rally, remainingSec, targetUtcMs } = item;
      const utcStr = formatUtcClock(targetUtcMs, false);
      const jstStr = formatJstClock(targetUtcMs, false);

      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#f8fafc";
      ctx.font = `bold 32px ${fontSans}`;
      ctx.fillText(truncateCanvasText(ctx, rally.name, W - 44), 24, 108);

      ctx.textAlign = "center";
      if (remainingSec <= 0) {
        ctx.fillStyle = "#fef08a";
        ctx.font = `900 84px ${fontSans}`;
        ctx.fillText("🔥 今すぐ集結！", W / 2, 240);
      } else {
        ctx.fillStyle = theme === "soon" ? "#fde047" : "#6ee7b7";
        ctx.font = `900 116px ${fontMono}`;
        ctx.fillText(formatCountdownLong(remainingSec, true), W / 2, 242);
      }

      ctx.fillStyle = "rgba(15, 23, 42, 0.78)";
      ctx.fillRect(8, H - 68, W - 16, 60);
      ctx.fillStyle = "#e2e8f0";
      ctx.font = `bold 22px ${fontMono}`;
      ctx.fillText(`発射予定 UTC ${utcStr}  /  JST ${jstStr}`, W / 2, H - 38);
    }
  }

  function startPipBackgroundLoop() {
    if (pipWorker || pipFallbackTimerId !== null) return;
    let lastPullTick = Date.now();

    const onTick = () => {
      if (!isPipPreviewOpen && !isPipActive) return;
      checkAndTriggerCountdownSounds(getGameNowMs(), getTimerEpochMs());
      drawPipFrame();
      const now = Date.now();
      if (isPipActive && now - lastPullTick >= 1500) {
        lastPullTick = now;
        pullStateFromServer(false);
      }
    };

    try {
      const workerCode = "setInterval(function(){ postMessage(1); }, 100);";
      const blob = new Blob([workerCode], { type: "application/javascript" });
      const blobUrl = URL.createObjectURL(blob);
      pipWorker = new Worker(blobUrl);
      URL.revokeObjectURL(blobUrl);
      pipWorker.onmessage = onTick;
    } catch (_) {
      pipFallbackTimerId = setInterval(onTick, 100);
    }
  }

  function stopPipBackgroundLoop() {
    if (pipWorker) {
      pipWorker.terminate();
      pipWorker = null;
    }
    if (pipFallbackTimerId !== null) {
      clearInterval(pipFallbackTimerId);
      pipFallbackTimerId = null;
    }
  }

  function requestNativePipSync() {
    if (typeof pipVideoEl.requestPictureInPicture === "function") {
      return pipVideoEl.requestPictureInPicture();
    }
    if (
      typeof pipVideoEl.webkitSetPresentationMode === "function" &&
      typeof pipVideoEl.webkitSupportsPresentationMode === "function" &&
      pipVideoEl.webkitSupportsPresentationMode("picture-in-picture")
    ) {
      pipVideoEl.webkitSetPresentationMode("picture-in-picture");
      return Promise.resolve();
    }
    return Promise.reject(new Error("UNSUPPORTED"));
  }

  function ensurePipStreamReady() {
    drawPipFrame();
    startPipBackgroundLoop();
    if (!pipStream && typeof pipCanvasEl.captureStream === "function") {
      pipStream = pipCanvasEl.captureStream(15);
      pipVideoEl.srcObject = pipStream;
    }
  }

  function waitForVideoMetadata(videoEl, timeoutMs = 2500) {
    if (videoEl.readyState >= 1) return Promise.resolve();
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        videoEl.removeEventListener("loadedmetadata", finish);
        videoEl.removeEventListener("canplay", finish);
        resolve();
      };
      videoEl.addEventListener("loadedmetadata", finish, { once: true });
      videoEl.addEventListener("canplay", finish, { once: true });
      setTimeout(finish, timeoutMs);
    });
  }

  function triggerPipFromReadyPreview() {
    unlockAudio();
    if (isIOSNonSafariBrowser()) {
      updatePipUI(
        "iPhoneはSafariで開く必要があります（URLをコピーしてSafariで開いてください）。",
        true
      );
      return;
    }

    ensurePipStreamReady();

    if (pipVideoEl.paused) {
      pipVideoEl.play().catch(() => {});
    }

    if (pipVideoEl.readyState < 1) {
      updatePipUI("動画の準備中です。1秒待ってからもう一度「🪟 小窓にする」を押してください。");
      return;
    }

    requestNativePipSync()
      .then(() => {
        isPipActive = true;
        updatePipUI();
      })
      .catch((err) => {
        const msg =
          err && err.message === "UNSUPPORTED"
            ? "このブラウザはボタン起動に非対応です。下の動画枠を全画面表示してホワサバへ切り替えてみてください。"
            : "ボタンから起動できない場合は、下の動画プレイヤー内の小窓アイコン（または全画面→ホワサバ切替）をお試しください。";
        updatePipUI(msg, true);
      });
  }

  async function openPipPreviewAndTryLaunch() {
    unlockAudio();
    if (!pipCanvasEl || !pipVideoEl || typeof pipCanvasEl.captureStream !== "function") {
      isPipPreviewOpen = true;
      updatePipUI("お使いのブラウザは小窓生成に対応していません。Safari または Chrome でお試しください。", true);
      return;
    }

    isPipPreviewOpen = true;
    ensurePipStreamReady();

    if (pipVideoEl.readyState >= 1 && !pipVideoEl.paused) {
      triggerPipFromReadyPreview();
      return;
    }

    updatePipUI("🪟 小窓を準備しています...");

    try {
      await pipVideoEl.play();
      await waitForVideoMetadata(pipVideoEl);
    } catch (_) {
      updatePipUI("下の動画プレビューの再生を押してから「🪟 小窓にする」をタップしてください。", true);
      return;
    }

    if (isIOSNonSafariBrowser()) {
      updatePipUI(
        "iPhoneのLINE/Discord内ブラウザやChromeでは制限されます。URLをSafariで開いてご利用ください。",
        true
      );
      return;
    }

    requestNativePipSync()
      .then(() => {
        isPipActive = true;
        updatePipUI();
      })
      .catch(() => {
        updatePipUI("✅ 小窓の準備完了！右の「🪟 小窓にする」をタップしてください。");
      });
  }

  async function closePipCompletely() {
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (
        typeof pipVideoEl.webkitSetPresentationMode === "function" &&
        pipVideoEl.webkitPresentationMode === "picture-in-picture"
      ) {
        pipVideoEl.webkitSetPresentationMode("inline");
      }
    } catch (_) {}

    isPipActive = false;
    isPipPreviewOpen = false;
    stopPipBackgroundLoop();
    try {
      pipVideoEl.pause();
    } catch (_) {}
    updatePipUI();
  }

  if (pipVideoEl) {
    pipVideoEl.addEventListener("enterpictureinpicture", () => {
      isPipActive = true;
      isPipPreviewOpen = true;
      startPipBackgroundLoop();
      updatePipUI();
    });

    pipVideoEl.addEventListener("leavepictureinpicture", () => {
      isPipActive = false;
      updatePipUI("小窓を閉じました。もう一度開く場合は「🪟 小窓にする」を押してください。");
    });

    pipVideoEl.addEventListener("webkitpresentationmodechanged", () => {
      if (pipVideoEl.webkitPresentationMode === "picture-in-picture") {
        isPipActive = true;
        isPipPreviewOpen = true;
        startPipBackgroundLoop();
        updatePipUI();
      } else if (isPipActive) {
        isPipActive = false;
        updatePipUI("小窓を閉じました。もう一度開く場合は「🪟 小窓にする」を押してください。");
      }
    });

    pipVideoEl.addEventListener("pause", () => {
      if (isPipActive) {
        pipVideoEl.play().catch(() => {});
      }
    });
  }

  if (togglePipBtn) {
    togglePipBtn.addEventListener("click", () => {
      if (isPipActive) {
        closePipCompletely();
      } else {
        openPipPreviewAndTryLaunch();
      }
    });
  }

  if (launchPipNowBtn) {
    launchPipNowBtn.addEventListener("click", triggerPipFromReadyPreview);
  }

  if (closePipPreviewBtn) {
    closePipPreviewBtn.addEventListener("click", closePipCompletely);
  }

  // =========================================================
  // 10. 画面描画・リアルタイム更新
  // =========================================================
  function renderAllyRallies() {
    allyListEl.innerHTML = "";

    const targetAllies = isViewMode
      ? allyRallies.filter((r) => r.enabled)
      : allyRallies;

    if (targetAllies.length === 0) {
      allyListEl.innerHTML = isViewMode
        ? `<div class="empty-state">現在セットされている味方集結はありません。<br />指揮官が発射時刻や開始タイマーを設定すると自動で表示されます。</div>`
        : `<div class="empty-state">「＋ 味方集結を追加」から、秒数タイマーまたはホワサバ時間（UTC）で味方集結を登録できます。</div>`;
      return;
    }

    targetAllies.forEach((rally) => {
      const card = document.createElement("div");
      card.className = "ally-card";
      card.dataset.id = rally.id;

      const { utcStr, jstStr } = formatHmsUtcAndJst(rally.hour, rally.min, rally.sec);

      if (isViewMode) {
        card.innerHTML = `
          <div class="card-top">
            <span class="city-title-view">${escapeHtml(rally.name)}</span>
            <span class="status-badge" data-role="ally-status">待機中</span>
          </div>
          <div class="result-panel ally-result-panel">
            <div class="arrival-row">
              <span class="arrival-label">集結を出すまで</span>
              <span class="ally-countdown" data-role="ally-countdown">--:--.-</span>
            </div>
            <div class="arrival-clock-row">
              <span>発射予定時刻</span>
              <span class="arrival-clock-values" data-role="ally-clock">
                <span class="utc-time-text">UTC ${utcStr}</span>
                <span>/</span>
                <span class="jst-time-text">JST ${jstStr}</span>
              </span>
            </div>
          </div>
        `;
      } else {
        card.innerHTML = `
          <div class="card-top">
            <span class="drag-handle" title="ドラッグして並び替え">☰</span>
            <input type="text" class="city-name-input ally-name-input" value="${escapeHtml(rally.name)}" placeholder="1番手・集結主名など" />
            <button type="button" class="btn btn-danger btn-sm ally-delete-btn">削除</button>
          </div>

          <!-- 押下から●●秒の集結開始タイマー -->
          <div class="ally-timer-box">
            <div class="input-label"><span>⏱ 押した時点から●●秒後に集結を出す</span></div>
            <div class="ally-timer-row">
              <label class="ally-timer-input-wrap">
                <input type="number" class="ally-timer-sec" min="1" max="3600" value="${rally.timerSec}" />
                <span>秒後</span>
              </label>
              <button type="button" class="btn btn-success btn-sm ally-start-timer-btn">▶ 集結開始タイマー</button>
            </div>
          </div>

          <div class="input-group">
            <div class="input-label"><span>🕒 またはホワサバ時間 (UTC) で直接指定</span></div>
            <div class="time-inputs ally-hms-inputs">
              <label><input type="number" class="ally-hour" min="0" max="23" value="${rally.hour}" /> 時</label>
              <label><input type="number" class="ally-min" min="0" max="59" value="${rally.min}" /> 分</label>
              <label><input type="number" class="ally-sec" min="0" max="59" value="${rally.sec}" /> 秒</label>
            </div>
            <div class="ally-quick-row">
              <button type="button" class="btn btn-ghost btn-xs ally-nudge-btn" data-delta="-1">-1秒</button>
              <button type="button" class="btn btn-ghost btn-xs ally-nudge-btn" data-delta="1">+1秒</button>
              <button type="button" class="btn btn-ghost btn-xs ally-nudge-btn" data-delta="10">+10秒</button>
              <button type="button" class="btn btn-ghost btn-xs ally-now-plus-btn">現在+1分</button>
            </div>
          </div>

          <div class="result-panel ally-result-panel">
            <span class="status-badge" data-role="ally-status">待機中</span>
            <div class="arrival-row">
              <span class="arrival-label">集結を出すまで</span>
              <span class="ally-countdown" data-role="ally-countdown">--:--.-</span>
            </div>
            <div class="arrival-clock-row">
              <span>発射予定時刻</span>
              <span class="arrival-clock-values" data-role="ally-clock">
                <span class="utc-time-text">UTC ${utcStr}</span>
                <span>/</span>
                <span class="jst-time-text">JST ${jstStr}</span>
              </span>
            </div>
          </div>

          <div class="card-actions">
            <button type="button" class="btn ${rally.enabled ? "btn-ally" : "btn-secondary"} ally-toggle-btn">
              ${rally.enabled ? "👁 共有画面に表示中 (ON)" : "🙈 共有画面から非表示 (OFF)"}
            </button>
          </div>
        `;

        const dragHandle = card.querySelector(".drag-handle");
        attachDragHandler(dragHandle, card, allyListEl, ".ally-card", (orderedIds) => {
          const map = new Map(allyRallies.map((r) => [r.id, r]));
          allyRallies = orderedIds.map((id) => map.get(id)).filter(Boolean);
        });

        const nameInput = card.querySelector(".ally-name-input");
        const timerSecInput = card.querySelector(".ally-timer-sec");
        const startTimerBtn = card.querySelector(".ally-start-timer-btn");
        const hourInput = card.querySelector(".ally-hour");
        const minInput = card.querySelector(".ally-min");
        const secInput = card.querySelector(".ally-sec");
        const clockValuesEl = card.querySelector('[data-role="ally-clock"]');

        const refreshCardClockLabel = () => {
          const formatted = formatHmsUtcAndJst(rally.hour, rally.min, rally.sec);
          clockValuesEl.innerHTML = `<span class="utc-time-text">UTC ${formatted.utcStr}</span><span>/</span><span class="jst-time-text">JST ${formatted.jstStr}</span>`;
        };

        nameInput.addEventListener("input", () => {
          rally.name = nameInput.value;
          schedulePushState();
        });

        timerSecInput.addEventListener("input", () => {
          rally.timerSec = Math.min(3600, Math.max(1, parseInt(timerSecInput.value, 10) || 1));
          schedulePushState();
        });

        startTimerBtn.addEventListener("click", () => {
          rally.timerSec = Math.min(3600, Math.max(1, parseInt(timerSecInput.value, 10) || DEFAULT_ALLY_TIMER_SEC));
          startAllyCountdownTimer(rally.id);
        });

        const syncHms = () => {
          rally.timerStartedAt = null;
          rally.timerDurationSec = 0;
          seenAllyTimerStartMap.set(rally.id, null);
          rally.hour = Math.min(23, Math.max(0, parseInt(hourInput.value, 10) || 0));
          rally.min = Math.min(59, Math.max(0, parseInt(minInput.value, 10) || 0));
          rally.sec = Math.min(59, Math.max(0, parseInt(secInput.value, 10) || 0));
          refreshCardClockLabel();
          updateDisplay();
          schedulePushState();
        };
        hourInput.addEventListener("input", syncHms);
        minInput.addEventListener("input", syncHms);
        secInput.addEventListener("input", syncHms);

        card.querySelectorAll(".ally-nudge-btn").forEach((btn) => {
          btn.addEventListener("click", () => {
            const delta = parseInt(btn.dataset.delta, 10) || 0;
            if (rally.timerStartedAt !== null && rally.timerDurationSec > 0) {
              rally.timerDurationSec = Math.max(1, rally.timerDurationSec + delta);
            }
            const next = shiftTimeHMS(rally.hour, rally.min, rally.sec, delta);
            rally.hour = next.hour;
            rally.min = next.min;
            rally.sec = next.sec;
            hourInput.value = rally.hour;
            minInput.value = rally.min;
            secInput.value = rally.sec;
            refreshCardClockLabel();
            updateDisplay();
            pushStateToServer();
          });
        });

        card.querySelector(".ally-now-plus-btn").addEventListener("click", () => {
          rally.timerStartedAt = null;
          rally.timerDurationSec = 0;
          seenAllyTimerStartMap.set(rally.id, null);
          const targetSecTotal = Math.ceil((getGameNowMs() / 1000 + 60) / 10) * 10;
          const d = new Date(targetSecTotal * 1000);
          rally.hour = d.getUTCHours();
          rally.min = d.getUTCMinutes();
          rally.sec = d.getUTCSeconds();
          hourInput.value = rally.hour;
          minInput.value = rally.min;
          secInput.value = rally.sec;
          refreshCardClockLabel();
          updateDisplay();
          pushStateToServer();
        });

        card.querySelector(".ally-toggle-btn").addEventListener("click", () => {
          rally.enabled = !rally.enabled;
          renderAllyRallies();
          applySectionVisibility();
          pushStateToServer();
        });

        card.querySelector(".ally-delete-btn").addEventListener("click", () => {
          deleteAllyRally(rally.id);
        });
      }

      allyListEl.appendChild(card);
    });
  }

  function updateCityPetRowUI(card, city) {
    const toggleBtn = card.querySelector(".city-pet-toggle");
    const pill = card.querySelector(".city-effective-pill");
    if (!toggleBtn || !pill) return;

    const pct = getPetBonusPct(city.petLevel);
    if (city.petEnabled) {
      toggleBtn.classList.add("is-on");
      toggleBtn.textContent = `🐾 ペット: ON (+${pct}%)`;
      const effSec = getEffectiveMarchSec(city);
      pill.style.display = "inline-block";
      pill.textContent = `適用 ${formatTime(effSec, true)}`;
    } else {
      toggleBtn.classList.remove("is-on");
      toggleBtn.textContent = `🐾 ペット: OFF`;
      pill.style.display = "none";
    }
  }

  function renderCities() {
    cityListEl.innerHTML = "";

    const targetCities = isViewMode
      ? cities.filter((c) => c.isRunning)
      : cities;

    if (isViewMode && targetCities.length === 0) {
      cityListEl.innerHTML = `
        <div class="empty-state">
          現在カウントダウン中の相手集結はありません。<br />
          指揮官がカウントを開始すると自動で表示されます。
        </div>
      `;
      return;
    }

    targetCities.forEach((city) => {
      const card = document.createElement("div");
      card.className = "city-card";
      card.dataset.id = city.id;

      if (isViewMode) {
        const petBadgeHtml = city.petEnabled
          ? `<span class="pet-badge-mini">🐾 ペットLv.${city.petLevel}</span>`
          : "";

        card.innerHTML = `
          <div class="card-top">
            <span class="city-title-view">${escapeHtml(city.name)}</span>
            <div class="view-badges">
              ${petBadgeHtml}
              <span class="status-badge" data-role="status">待機中</span>
            </div>
          </div>

          <div class="result-panel">
            <div class="arrival-row">
              <span class="arrival-label">相手の集結着弾まで</span>
              <span class="arrival-time" data-role="arrival">--:--.-</span>
            </div>
            <div class="arrival-clock-row">
              <span>着弾予定</span>
              <span class="arrival-clock-values" data-role="arrival-clock">--:--:--</span>
            </div>
            <div class="launch-list" data-role="launch-list"></div>
          </div>
        `;
      } else {
        card.innerHTML = `
          <div class="card-top">
            <span class="drag-handle" title="ドラッグして並び替え">☰</span>
            <input type="text" class="city-name-input" value="${escapeHtml(city.name)}" placeholder="都市名・集結主名" />
            <button class="btn btn-danger btn-sm delete-btn">削除</button>
          </div>

          <div class="input-group">
            <div class="input-label"><span>① 行軍時間（相手の標準移動時間）</span></div>
            <div class="time-inputs">
              <label><input type="number" class="march-min" min="0" max="99" value="${city.marchMin}" /> 分</label>
              <label><input type="number" class="march-sec" min="0" max="59" value="${city.marchSec}" /> 秒</label>
            </div>
            <div class="city-pet-row">
              <button type="button" class="btn btn-xs pet-toggle-btn city-pet-toggle">🐾 ペット: OFF</button>
              <select class="pet-level-select city-pet-level">
                ${buildPetLevelOptionsHtml(city.petLevel)}
              </select>
              <span class="effective-march-pill city-effective-pill" style="display: none;"></span>
            </div>
          </div>

          <div class="input-group">
            <div class="input-label"><span>② 行軍開始までの待ち時間（集結残り時間）</span></div>
            <div class="time-inputs">
              <label><input type="number" class="wait-min" min="0" max="99" value="${city.waitMin}" ${city.isRunning ? "disabled" : ""} /> 分</label>
              <label><input type="number" class="wait-sec" min="0" max="59" value="${city.waitSec}" ${city.isRunning ? "disabled" : ""} /> 秒</label>
            </div>
          </div>

          <div class="result-panel">
            <span class="status-badge" data-role="status">待機中</span>
            <div class="arrival-row">
              <span class="arrival-label">集結到着まで</span>
              <span class="arrival-time" data-role="arrival">--:--.-</span>
            </div>
            <div class="arrival-clock-row">
              <span>着弾予定</span>
              <span class="arrival-clock-values" data-role="arrival-clock">--:--:--</span>
            </div>
            <div class="sub-row">
              <span>出発までの残り待ち時間</span>
              <strong data-role="wait-rem">--:--.-</strong>
            </div>
            <div class="launch-list" data-role="launch-list"></div>
          </div>

          <div class="card-actions">
            <button class="btn ${city.isRunning ? "btn-warning" : "btn-success"} start-btn">
              ${city.isRunning ? "❚❚ 一時停止" : "▶ スタート"}
            </button>
            <button class="btn btn-secondary reset-btn">↺ リセット</button>
          </div>
        `;

        updateCityPetRowUI(card, city);

        const dragHandle = card.querySelector(".drag-handle");
        attachDragHandler(dragHandle, card, cityListEl, ".city-card", (orderedIds) => {
          const map = new Map(cities.map((c) => [c.id, c]));
          cities = orderedIds.map((id) => map.get(id)).filter(Boolean);
        });

        const nameInput = card.querySelector(".city-name-input");
        nameInput.addEventListener("input", (e) => {
          city.name = e.target.value;
          schedulePushState();
        });

        const marchMinInput = card.querySelector(".march-min");
        const marchSecInput = card.querySelector(".march-sec");
        const syncMarch = () => {
          city.marchMin = Math.max(0, parseInt(marchMinInput.value, 10) || 0);
          city.marchSec = Math.max(0, parseInt(marchSecInput.value, 10) || 0);
          updateCityPetRowUI(card, city);
          schedulePushState();
        };
        marchMinInput.addEventListener("input", syncMarch);
        marchSecInput.addEventListener("input", syncMarch);

        const petToggleBtn = card.querySelector(".city-pet-toggle");
        const petLevelSelect = card.querySelector(".city-pet-level");
        petToggleBtn.addEventListener("click", () => {
          city.petEnabled = !city.petEnabled;
          updateCityPetRowUI(card, city);
          updateDisplay();
          pushStateToServer();
        });
        petLevelSelect.addEventListener("change", () => {
          city.petLevel = parseInt(petLevelSelect.value, 10) || DEFAULT_PET_LEVEL;
          updateCityPetRowUI(card, city);
          updateDisplay();
          pushStateToServer();
        });

        const waitMinInput = card.querySelector(".wait-min");
        const waitSecInput = card.querySelector(".wait-sec");
        const syncWait = () => {
          city.waitMin = Math.max(0, parseInt(waitMinInput.value, 10) || 0);
          city.waitSec = Math.max(0, parseInt(waitSecInput.value, 10) || 0);
          if (!city.isRunning) {
            city.pausedRemainingWaitSec = getConfiguredWaitSec(city);
            city.initialTotalWaitSec = city.pausedRemainingWaitSec;
          }
          schedulePushState();
        };
        waitMinInput.addEventListener("input", syncWait);
        waitSecInput.addEventListener("input", syncWait);

        card.querySelector(".start-btn").addEventListener("click", () => toggleStartCity(city.id));
        card.querySelector(".reset-btn").addEventListener("click", () => resetCity(city.id));
        card.querySelector(".delete-btn").addEventListener("click", () => deleteCity(city.id));
      }

      cityListEl.appendChild(card);
    });
  }

  function renderAll() {
    renderAllyRallies();
    renderCities();
    applySectionVisibility();
    updateDisplay();
  }

  function updateCardLaunchList(launchListEl, activeMarches, arrivalRemainingSec, gameNowMs, isRunning) {
    if (activeMarches.length === 0) {
      if (isViewMode) {
        if (!launchListEl.querySelector(".launch-placeholder")) {
          launchListEl.dataset.sig = "";
          launchListEl.innerHTML = `<div class="launch-placeholder">上で自分の行軍時間を入力すると発射時間を計算します</div>`;
        }
      } else {
        if (launchListEl.innerHTML !== "") {
          launchListEl.dataset.sig = "";
          launchListEl.innerHTML = "";
        }
      }
      return;
    }

    const signature = activeMarches
      .map((m) => `${m.id}:${m.name}:${m.effectiveSec.toFixed(1)}:${m.petApplied ? m.petLevel : 0}`)
      .join("|");

    if (launchListEl.dataset.sig !== signature) {
      launchListEl.dataset.sig = signature;
      launchListEl.innerHTML = activeMarches
        .map((m) => {
          const timeLabel = m.petApplied
            ? `🐾Lv.${m.petLevel} ${formatTime(m.effectiveSec, true)}`
            : formatTime(m.effectiveSec, false);
          return `
            <div class="launch-alert ${isViewMode ? "view-mode-launch" : ""}" data-march-id="${m.id}">
              <div class="launch-left">
                <span class="launch-label">${escapeHtml(m.name)} (${timeLabel})</span>
                <span class="launch-clock" data-role="launch-clock">--:--:--発</span>
              </div>
              <span class="launch-val">--:--.-</span>
            </div>
          `;
        })
        .join("");
    }

    activeMarches.forEach((m) => {
      const box = launchListEl.querySelector(`.launch-alert[data-march-id="${m.id}"]`);
      if (!box) return;
      const valEl = box.querySelector(".launch-val");
      const clockEl = box.querySelector('[data-role="launch-clock"]');
      const launchDiff = arrivalRemainingSec - m.effectiveSec;

      if (isRunning && arrivalRemainingSec > 0) {
        const launchTargetMs = gameNowMs + launchDiff * 1000;
        const utcStr = formatUtcClock(launchTargetMs, false);
        const jstStr = formatJstClock(launchTargetMs, false);
        clockEl.innerHTML = `<span class="jst-inline">JST ${jstStr}</span> / UTC ${utcStr} 発`;
      } else if (isRunning && arrivalRemainingSec <= 0) {
        clockEl.textContent = "着弾済み";
      } else {
        clockEl.textContent = "開始後に発射時刻表示";
      }

      if (arrivalRemainingSec <= 0) {
        box.classList.remove("launch-now");
        valEl.textContent = "着弾済み";
      } else if (launchDiff > 0) {
        box.classList.remove("launch-now");
        valEl.textContent = `あと ${formatTime(launchDiff, true)}`;
      } else if (launchDiff > -3) {
        box.classList.add("launch-now");
        valEl.textContent = "🔥 今すぐ発射！";
      } else {
        box.classList.remove("launch-now");
        valEl.textContent = `${Math.abs(launchDiff).toFixed(1)}秒遅れ`;
      }
    });
  }

  function updateAllyDisplay(gameNowMs, timerEpochNow) {
    const targetAllies = isViewMode
      ? allyRallies.filter((r) => r.enabled)
      : allyRallies;

    const computedAllies = targetAllies.map((rally) => ({
      rally,
      ...calcAllyRemainingSec(rally, gameNowMs, timerEpochNow)
    }));

    if (isViewMode && computedAllies.length > 1) {
      computedAllies.sort((a, b) => {
        const aDone = a.remainingSec <= -3;
        const bDone = b.remainingSec <= -3;
        if (aDone !== bDone) return aDone ? 1 : -1;
        if (aDone && bDone) return b.remainingSec - a.remainingSec;
        return a.remainingSec - b.remainingSec;
      });

      const currentDomIds = Array.from(allyListEl.querySelectorAll(".ally-card")).map(
        (el) => el.dataset.id
      );
      const desiredIds = computedAllies.map((item) => item.rally.id);
      const orderChanged =
        currentDomIds.length === desiredIds.length &&
        desiredIds.some((id, idx) => currentDomIds[idx] !== id);

      if (orderChanged) {
        desiredIds.forEach((id) => {
          const cardEl = allyListEl.querySelector(`.ally-card[data-id="${id}"]`);
          if (cardEl) allyListEl.appendChild(cardEl);
        });
      }
    }

    computedAllies.forEach(({ rally, remainingSec, targetUtcMs }) => {
      const card = allyListEl.querySelector(`.ally-card[data-id="${rally.id}"]`);
      if (!card) return;

      const statusEl = card.querySelector('[data-role="ally-status"]');
      const countdownEl = card.querySelector('[data-role="ally-countdown"]');
      const clockEl = card.querySelector('[data-role="ally-clock"]');

      if (clockEl) {
        const utcStr = formatUtcClock(targetUtcMs, false);
        const jstStr = formatJstClock(targetUtcMs, false);
        clockEl.innerHTML = `<span class="utc-time-text">UTC ${utcStr}</span><span>/</span><span class="jst-time-text">JST ${jstStr}</span>`;
      }

      card.classList.remove("is-ally-disabled", "is-ally-soon", "is-ally-now", "is-ally-done");
      statusEl.className = "status-badge";
      countdownEl.className = "ally-countdown";

      if (!rally.enabled) {
        card.classList.add("is-ally-disabled");
        statusEl.textContent = "非表示 (OFF)";
        countdownEl.textContent =
          remainingSec > 0 ? formatCountdownLong(remainingSec, true) : "時刻経過";
        return;
      }

      if (remainingSec > 5) {
        statusEl.textContent = rally.timerStartedAt !== null ? "⏱ タイマー稼働中" : "🚩 集結待機中";
        statusEl.classList.add("status-ally-wait");
        countdownEl.textContent = formatCountdownLong(remainingSec, true);
      } else if (remainingSec > 0) {
        card.classList.add("is-ally-soon");
        statusEl.textContent = "⚡ まもなく集結！";
        statusEl.classList.add("status-ally-soon");
        countdownEl.classList.add("is-soon");
        countdownEl.textContent = formatCountdownLong(remainingSec, true);
      } else if (remainingSec > -3) {
        card.classList.add("is-ally-now");
        statusEl.textContent = "🔥 集結発射！";
        statusEl.classList.add("status-ally-now");
        countdownEl.classList.add("is-now");
        countdownEl.textContent = "🔥 今すぐ集結！";
      } else {
        card.classList.add("is-ally-done");
        statusEl.textContent = "✅ 集結開始済み";
        statusEl.classList.add("status-ally-done");
        countdownEl.classList.add("is-done");
        countdownEl.textContent = `${formatCountdownLong(Math.abs(remainingSec), false)} 経過`;
      }
    });
  }

  function updateDisplay() {
    const gameNowMs = getGameNowMs();
    const timerEpochNow = getTimerEpochMs();

    // 10秒前ボイス・5〜1秒カウント音・0秒合図音の判定（味方集結＋相手集結）
    checkAndTriggerCountdownSounds(gameNowMs, timerEpochNow);

    gameClockDisplayEl.textContent = formatUtcClock(gameNowMs, true);
    jstClockDisplayEl.textContent = formatJstClock(gameNowMs, true);

    updateAllyDisplay(gameNowMs, timerEpochNow);

    const activeMarches = getActiveMyMarches();
    const targetCities = isViewMode
      ? cities.filter((c) => c.isRunning)
      : cities;

    const computed = targetCities.map((city) => ({
      city,
      ...calcCityTimes(city, timerEpochNow)
    }));

    if (isViewMode && computed.length > 1) {
      computed.sort((a, b) => {
        const aArrived = a.arrivalRemainingSec <= 0;
        const bArrived = b.arrivalRemainingSec <= 0;
        if (aArrived !== bArrived) return aArrived ? 1 : -1;
        return a.arrivalRemainingSec - b.arrivalRemainingSec;
      });

      const currentDomIds = Array.from(cityListEl.querySelectorAll(".city-card")).map(
        (el) => el.dataset.id
      );
      const desiredIds = computed.map((item) => item.city.id);

      const orderChanged =
        currentDomIds.length === desiredIds.length &&
        desiredIds.some((id, idx) => currentDomIds[idx] !== id);

      if (orderChanged) {
        desiredIds.forEach((id) => {
          const cardEl = cityListEl.querySelector(`.city-card[data-id="${id}"]`);
          if (cardEl) cityListEl.appendChild(cardEl);
        });
      }
    }

    computed.forEach(({ city, currentWaitSec, arrivalRemainingSec }) => {
      const card = cityListEl.querySelector(`.city-card[data-id="${city.id}"]`);
      if (!card) return;

      const statusEl = card.querySelector('[data-role="status"]');
      const arrivalEl = card.querySelector('[data-role="arrival"]');
      const arrivalClockEl = card.querySelector('[data-role="arrival-clock"]');
      const waitRemEl = card.querySelector('[data-role="wait-rem"]');
      const launchListEl = card.querySelector('[data-role="launch-list"]');

      card.classList.remove("is-running", "is-marching", "is-arrived");
      statusEl.className = "status-badge";

      if (!city.isRunning && currentWaitSec === getConfiguredWaitSec(city)) {
        statusEl.textContent = "待機中（未開始）";
      } else if (!city.isRunning) {
        statusEl.textContent = "一時停止中";
      } else if (currentWaitSec > 0) {
        statusEl.textContent = "集結待機中";
        statusEl.classList.add("status-waiting");
        card.classList.add("is-running");
      } else if (arrivalRemainingSec > 0) {
        statusEl.textContent = "⚔️ 行軍中！";
        statusEl.classList.add("status-marching");
        card.classList.add("is-marching");
      } else {
        statusEl.textContent = "💥 着弾完了";
        statusEl.classList.add("status-arrived");
        card.classList.add("is-arrived");
      }

      arrivalEl.textContent = formatTime(arrivalRemainingSec, true);

      if (arrivalClockEl) {
        if (city.isRunning && arrivalRemainingSec > 0) {
          const arrivalEpochMs = gameNowMs + arrivalRemainingSec * 1000;
          const jstStr = formatJstClock(arrivalEpochMs, false);
          const utcStr = formatUtcClock(arrivalEpochMs, false);
          arrivalClockEl.innerHTML = `<span class="jst-time-text">JST ${jstStr}</span><span>/</span><span class="utc-time-text">UTC ${utcStr}</span>`;
        } else if (city.isRunning && arrivalRemainingSec <= 0) {
          arrivalClockEl.textContent = "着弾完了";
        } else {
          arrivalClockEl.textContent = "開始後に表示";
        }
      }

      if (waitRemEl) {
        waitRemEl.textContent = formatTime(currentWaitSec, true);
      }

      updateCardLaunchList(
        launchListEl,
        activeMarches,
        arrivalRemainingSec,
        gameNowMs,
        city.isRunning
      );
    });

    if (isPipPreviewOpen || isPipActive) {
      drawPipFrame();
    }
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function buildShareUrl(mode) {
    const shareUrl = new URL(window.location.origin + window.location.pathname);
    shareUrl.searchParams.set("room", roomId);
    if (mode === "view") {
      shareUrl.searchParams.set("mode", "view");
    }
    return shareUrl.toString();
  }

  // イベント登録（編集モード用）
  if (!isViewMode) {
    addAllyBtn.addEventListener("click", addAllyRally);
    startAllAllyTimerBtn.addEventListener("click", startAllAllyCountdownTimers);
    shiftAllAlly10sBtn.addEventListener("click", () => shiftAllAllyRallies(10));
    shiftAllAlly1mBtn.addEventListener("click", () => shiftAllAllyRallies(60));

    addCityBtn.addEventListener("click", addCity);

    startAllBtn.addEventListener("click", () => {
      unlockAudio();
      const nowEpoch = getTimerEpochMs();
      let startedCount = 0;
      cities.forEach((city) => {
        if (!city.isRunning) {
          if (city.pausedRemainingWaitSec <= 0) {
            city.pausedRemainingWaitSec = getConfiguredWaitSec(city);
          }
          city.initialTotalWaitSec = city.pausedRemainingWaitSec;
          city.startTimestamp = nowEpoch;
          city.isRunning = true;
          seenCityStartMap.set(city.id, nowEpoch);
          startedCount += 1;
        }
      });
      if (startedCount > 0) {
        playInsertReadyVoice();
      }
      renderAll();
      pushStateToServer();
    });

    resetAllBtn.addEventListener("click", () => {
      cities.forEach((city) => {
        city.isRunning = false;
        city.startTimestamp = null;
        city.pausedRemainingWaitSec = getConfiguredWaitSec(city);
        city.initialTotalWaitSec = city.pausedRemainingWaitSec;
        seenCityStartMap.set(city.id, null);
      });
      prevEnemyArrivalMap.clear();
      renderAll();
      pushStateToServer();
    });

    copyViewUrlBtn.addEventListener("click", async () => {
      await navigator.clipboard.writeText(buildShareUrl("view"));
      const original = copyViewUrlBtn.textContent;
      copyViewUrlBtn.textContent = "✅ 見るだけURLをコピーしました！";
      setTimeout(() => {
        copyViewUrlBtn.textContent = original;
      }, 2000);
    });

    copyEditUrlBtn.addEventListener("click", async () => {
      await navigator.clipboard.writeText(buildShareUrl("edit"));
      const original = copyEditUrlBtn.textContent;
      copyEditUrlBtn.textContent = "✅ 編集URLをコピーしました！";
      setTimeout(() => {
        copyEditUrlBtn.textContent = original;
      }, 2000);
    });

    newRoomBtn.addEventListener("click", () => {
      const nextUrl = new URL(window.location.origin + window.location.pathname);
      nextUrl.searchParams.set("room", generateRoomId());
      window.location.href = nextUrl.toString();
    });
  }

  // 初期化実行
  loadSoundSetting();
  preloadAllVoices();
  loadClockOffset();
  loadMyMarches();
  pullStateFromServer(true);
  setInterval(updateDisplay, 100);
  setInterval(() => pullStateFromServer(false), 1000);
})();
