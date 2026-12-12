(() => {
  // 日本時間（JST = UTC+9時間）のミリ秒オフセット
  const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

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

  // DOM要素
  const gameClockDisplayEl = document.getElementById("gameClockDisplay");
  const jstClockDisplayEl = document.getElementById("jstClockDisplay");
  const clockOffsetBadgeEl = document.getElementById("clockOffsetBadge");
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
  let myMarches = [];
  let clockOffsetMs = 0; // ホワサバ内時間(UTC)との補正値(ms)

  let lastSyncedUpdatedAt = 0;
  let lastLocalMutationAt = 0;
  let isSyncing = false;
  let isDragging = false;
  let debounceTimer = null;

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

    const DAY_MS = 86400000;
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
  // 3. 部屋IDとモード（編集 or 見るだけ）の取得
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
    headerSubtitleEl.textContent = "開始された集結が着弾の早い順に表示されます。自分の行軍時間を登録してください。";
    editShareActionsEl.style.display = "none";
    editToolbarEl.style.display = "none";
  }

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
        body: JSON.stringify({ cities, updatedAt: now })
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
          renderCities();
          await pushStateToServer();
        } else if (isInitial && isViewMode) {
          cities = [];
          renderCities();
        }
      } else if (
        data.updatedAt > lastSyncedUpdatedAt &&
        Date.now() - lastLocalMutationAt > 600
      ) {
        const activeEl = document.activeElement;
        const isEditingCard =
          !isViewMode &&
          (activeEl?.tagName === "INPUT" || activeEl?.tagName === "SELECT") &&
          activeEl.closest(".city-card") !== null;

        cities = data.cities.map(normalizeCityObj);
        lastSyncedUpdatedAt = data.updatedAt;
        if (!isEditingCard && !isDragging) {
          renderCities();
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
  // 6. 都市データ操作・計算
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
    pushStateToServer();
  }

  function deleteCity(id) {
    cities = cities.filter((c) => c.id !== id);
    renderCities();
    pushStateToServer();
  }

  function toggleStartCity(id) {
    const city = cities.find((c) => c.id === id);
    if (!city) return;

    const nowEpoch = getTimerEpochMs();
    if (city.isRunning) {
      const elapsed = (nowEpoch - city.startTimestamp) / 1000;
      city.pausedRemainingWaitSec = Math.max(0, city.initialTotalWaitSec - elapsed);
      city.isRunning = false;
      city.startTimestamp = null;
    } else {
      if (city.pausedRemainingWaitSec <= 0) {
        city.pausedRemainingWaitSec = getConfiguredWaitSec(city);
      }
      city.initialTotalWaitSec = city.pausedRemainingWaitSec;
      city.startTimestamp = nowEpoch;
      city.isRunning = true;
    }
    renderCities();
    pushStateToServer();
  }

  function resetCity(id) {
    const city = cities.find((c) => c.id === id);
    if (!city) return;
    city.isRunning = false;
    city.startTimestamp = null;
    city.pausedRemainingWaitSec = getConfiguredWaitSec(city);
    city.initialTotalWaitSec = city.pausedRemainingWaitSec;
    renderCities();
    pushStateToServer();
  }

  // =========================================================
  // 7. 編集画面用：自由ドラッグ並び替え（ゴースト追従＋自動スクロール）
  // =========================================================
  function attachDragHandler(handle, card) {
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
      const origSelect = card.querySelector(".city-pet-level");
      const ghostSelect = ghost.querySelector(".city-pet-level");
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
        const allCards = Array.from(cityListEl.querySelectorAll(".city-card"));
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

        const orderedIds = Array.from(cityListEl.querySelectorAll(".city-card")).map(
          (el) => el.dataset.id
        );
        const cityMap = new Map(cities.map((c) => [c.id, c]));
        cities = orderedIds.map((id) => cityMap.get(id)).filter(Boolean);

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
  // 8. 画面描画・リアルタイム更新
  // =========================================================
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
          現在カウントダウン中の集結はありません。<br />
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
        // 【見るだけページ用】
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
        // 【編集ページ用】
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
        attachDragHandler(dragHandle, card);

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

  function updateDisplay() {
    const gameNowMs = getGameNowMs();
    const timerEpochNow = getTimerEpochMs();

    gameClockDisplayEl.textContent = formatUtcClock(gameNowMs, true);
    jstClockDisplayEl.textContent = formatJstClock(gameNowMs, true);

    const activeMarches = getActiveMyMarches();
    const targetCities = isViewMode
      ? cities.filter((c) => c.isRunning)
      : cities;

    const computed = targetCities.map((city) => ({
      city,
      ...calcCityTimes(city, timerEpochNow)
    }));

    // 【見るだけモード】着弾時間が早い順に自動並び替え（着弾完了は末尾へ）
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
    addCityBtn.addEventListener("click", addCity);

    startAllBtn.addEventListener("click", () => {
      const nowEpoch = getTimerEpochMs();
      cities.forEach((city) => {
        if (!city.isRunning) {
          if (city.pausedRemainingWaitSec <= 0) {
            city.pausedRemainingWaitSec = getConfiguredWaitSec(city);
          }
          city.initialTotalWaitSec = city.pausedRemainingWaitSec;
          city.startTimestamp = nowEpoch;
          city.isRunning = true;
        }
      });
      renderCities();
      pushStateToServer();
    });

    resetAllBtn.addEventListener("click", () => {
      cities.forEach((city) => {
        city.isRunning = false;
        city.startTimestamp = null;
        city.pausedRemainingWaitSec = getConfiguredWaitSec(city);
        city.initialTotalWaitSec = city.pausedRemainingWaitSec;
      });
      renderCities();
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
  loadClockOffset();
  loadMyMarches();
  pullStateFromServer(true);
  setInterval(updateDisplay, 100);
  setInterval(() => pullStateFromServer(false), 1000);
})();
