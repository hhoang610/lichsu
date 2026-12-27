(function () {
  "use strict";

  var DATA = window.QUIZ_DATA;
  if (!DATA || !Array.isArray(DATA.lessons)) {
    console.error("QUIZ_DATA is missing or invalid.");
    return;
  }

  var STORAGE_KEY = "su_ck1_quiz_state_v1";
  var THEME_KEY = "su_ck1_theme";
  var LETTERS = ["A", "B", "C", "D"];
  var SHORTCUT_LABELS = { A: "1 / A", B: "2 / B", C: "3 / C", D: "4 / D" };
  var LESSON_KEYS = DATA.lessons.map(function (l) {
    return l.key;
  });

  var QUESTION_MAP = {};
  var LESSON_MAP = {};
  DATA.lessons.forEach(function (lesson) {
    LESSON_MAP[lesson.key] = lesson;
    var list = DATA[lesson.key] || [];
    list.forEach(function (q) {
      QUESTION_MAP[q.id] = q;
    });
  });

  var EXAM_PRESETS = {
    30: { count: 30, durationSec: 1800, label: "30 câu", desc: "10 câu / bài • Mặc định 30 phút" },
    40: { count: 40, durationSec: 2400, label: "40 câu", desc: "Cân đối 14 + 13 + 13 • Mặc định 40 phút" },
    96: { count: 96, durationSec: 3600, label: "Full 96 câu", desc: "Toàn bộ ngân hàng đề • Mặc định 60 phút" }
  };

  var state = null;
  var examTimerId = null;
  var confirmCallback = null;
  var nicknameModalMode = "welcome"; // "welcome" | "rename"
  var pendingNewNickname = "";
  var isDrawerOpen = false;
  var stickyQuestionByScope = {
    lessons: null,
    random30: null,
    review: null
  };

  // DOM References
  var dom = {};

  function cacheDom() {
    dom.headerNickname = document.getElementById("header-nickname");
    dom.btnChangeName = document.getElementById("btn-change-name");
    dom.btnShortcuts = document.getElementById("btn-shortcuts");
    dom.btnThemeToggle = document.getElementById("btn-theme-toggle");
    dom.mainNav = document.getElementById("main-nav");
    dom.navTabs = Array.prototype.slice.call(document.querySelectorAll(".nav-tab"));
    dom.navMistakesBadge = document.getElementById("nav-mistakes-badge");

    dom.views = {
      lessons: document.getElementById("view-lessons"),
      random30: document.getElementById("view-random30"),
      exam: document.getElementById("view-exam"),
      mistakes: document.getElementById("view-mistakes")
    };

    dom.nicknameModal = document.getElementById("nickname-modal");
    dom.nicknameModalTitle = document.getElementById("nickname-modal-title");
    dom.nicknameWarning = document.getElementById("nickname-warning");
    dom.nicknameForm = document.getElementById("nickname-form");
    dom.nicknameInput = document.getElementById("nickname-input");
    dom.nicknameError = document.getElementById("nickname-error");
    dom.btnNicknameCancel = document.getElementById("btn-nickname-cancel");
    dom.btnNicknameSubmit = document.getElementById("btn-nickname-submit");
    dom.nicknameResetConfirm = document.getElementById("nickname-reset-confirm");
    dom.nicknameResetMsg = document.getElementById("nickname-reset-msg");
    dom.btnResetBack = document.getElementById("btn-reset-back");
    dom.btnResetConfirm = document.getElementById("btn-reset-confirm");

    dom.confirmModal = document.getElementById("confirm-modal");
    dom.confirmModalTitle = document.getElementById("confirm-modal-title");
    dom.confirmModalMessage = document.getElementById("confirm-modal-message");
    dom.btnConfirmCancel = document.getElementById("btn-confirm-cancel");
    dom.btnConfirmOk = document.getElementById("btn-confirm-ok");

    dom.shortcutsModal = document.getElementById("shortcuts-modal");
    dom.btnShortcutsClose = document.getElementById("btn-shortcuts-close");

    dom.drawerBackdrop = document.getElementById("drawer-backdrop");
    dom.toastContainer = document.getElementById("toast-container");
  }

  // Utilities
  function escapeHtml(str) {
    if (str === null || str === undefined) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function isPlainObject(val) {
    return val !== null && typeof val === "object" && !Array.isArray(val);
  }

  function fisherYatesShuffle(arr) {
    var copy = arr.slice();
    for (var i = copy.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  function sampleIds(lessonKey, count) {
    var ids = (DATA[lessonKey] || []).map(function (q) {
      return q.id;
    });
    return fisherYatesShuffle(ids).slice(0, count);
  }

  function generateBalancedQuestionIds(totalCount) {
    if (totalCount === 96) {
      var all = [];
      LESSON_KEYS.forEach(function (key) {
        (DATA[key] || []).forEach(function (q) {
          all.push(q.id);
        });
      });
      return fisherYatesShuffle(all);
    }

    if (totalCount === 40) {
      // Balanced 14 + 13 + 13
      var shuffledLessons = fisherYatesShuffle(LESSON_KEYS);
      var pool40 = [];
      shuffledLessons.forEach(function (key, idx) {
        pool40 = pool40.concat(sampleIds(key, idx === 0 ? 14 : 13));
      });
      return fisherYatesShuffle(pool40);
    }

    // Default 30: 10 per lesson
    var pool30 = [];
    LESSON_KEYS.forEach(function (key) {
      pool30 = pool30.concat(sampleIds(key, 10));
    });
    return fisherYatesShuffle(pool30);
  }

  function filterValidIds(ids) {
    if (!Array.isArray(ids)) return [];
    var seen = {};
    var out = [];
    ids.forEach(function (id) {
      if (typeof id === "string" && QUESTION_MAP[id] && !seen[id]) {
        seen[id] = true;
        out.push(id);
      }
    });
    return out;
  }

  function filterValidAnswers(rawAnswers) {
    var out = {};
    if (!isPlainObject(rawAnswers)) return out;
    Object.keys(rawAnswers).forEach(function (qId) {
      var ans = rawAnswers[qId];
      if (QUESTION_MAP[qId] && LETTERS.indexOf(ans) !== -1) {
        out[qId] = ans;
      }
    });
    return out;
  }

  function clampIndex(idx, len) {
    if (len <= 0) return 0;
    var n = parseInt(idx, 10);
    if (isNaN(n) || n < 0) return 0;
    if (n >= len) return len - 1;
    return n;
  }

  function formatDuration(totalSec) {
    var s = Math.max(0, Math.floor(totalSec || 0));
    var hrs = Math.floor(s / 3600);
    var mins = Math.floor((s % 3600) / 60);
    var secs = s % 60;
    var mm = String(mins).padStart(2, "0");
    var ss = String(secs).padStart(2, "0");
    if (hrs > 0) {
      return String(hrs).padStart(2, "0") + ":" + mm + ":" + ss;
    }
    return mm + ":" + ss;
  }

  function formatDateTime(ts) {
    if (!ts) return "";
    try {
      var d = new Date(ts);
      var dd = String(d.getDate()).padStart(2, "0");
      var mo = String(d.getMonth() + 1).padStart(2, "0");
      var yyyy = d.getFullYear();
      var hh = String(d.getHours()).padStart(2, "0");
      var mm = String(d.getMinutes()).padStart(2, "0");
      return dd + "/" + mo + "/" + yyyy + " " + hh + ":" + mm;
    } catch (e) {
      return "";
    }
  }

  function progressFillClass(pct) {
    if (pct >= 80) return "is-good";
    if (pct >= 50) return "is-mid";
    return "is-low";
  }

  function calcPercent(part, total) {
    if (!total || total <= 0) return 0;
    return Math.round((part / total) * 100);
  }

  function snippetText(text, maxLen) {
    var clean = String(text || "").replace(/\s+/g, " ").trim();
    if (clean.length <= maxLen) return clean;
    return clean.slice(0, maxLen - 1).trim() + "…";
  }

  function sourceLabel(q) {
    return q.lessonLabel + " - Câu " + q.number;
  }

  // State Management
  function createInitialState(nickname) {
    var lessonsObj = { activeLesson: LESSON_KEYS[0] || "bai6" };
    LESSON_KEYS.forEach(function (key) {
      lessonsObj[key] = {
        answers: {},
        currentIndex: 0,
        filter: "all"
      };
    });

    return {
      nickname: typeof nickname === "string" ? nickname : "",
      activeTab: "lessons",
      lessons: lessonsObj,
      random30: {
        questionIds: [],
        answers: {},
        currentIndex: 0,
        filter: "all",
        recorded: false,
        history: []
      },
      exam: {
        phase: "setup",
        config: { count: 30, timed: true, durationSec: 1800 },
        questionIds: [],
        answers: {},
        flagged: {},
        currentIndex: 0,
        reviewFilter: "all",
        startedAt: null,
        endsAt: null,
        submittedAt: null,
        graded: false,
        lastResult: null,
        history: []
      },
      mistakeStats: {},
      mistakesUI: {
        filterLesson: "all",
        autoMasterOnCorrect: true,
        drillActive: false,
        drillIds: [],
        drillAnswers: {},
        drillIndex: 0,
        expandedIds: {}
      }
    };
  }

  function normalizeState(raw) {
    var fresh = createInitialState("");
    if (!isPlainObject(raw)) return fresh;

    fresh.nickname = typeof raw.nickname === "string" ? raw.nickname.trim().slice(0, 40) : "";

    var validTabs = ["lessons", "random30", "exam", "mistakes"];
    fresh.activeTab = validTabs.indexOf(raw.activeTab) !== -1 ? raw.activeTab : "lessons";

    // Lessons
    if (isPlainObject(raw.lessons)) {
      if (LESSON_KEYS.indexOf(raw.lessons.activeLesson) !== -1) {
        fresh.lessons.activeLesson = raw.lessons.activeLesson;
      }
      var validLessonFilters = ["all", "unanswered", "wrong"];
      LESSON_KEYS.forEach(function (key) {
        var src = raw.lessons[key];
        var len = (DATA[key] || []).length;
        if (isPlainObject(src)) {
          fresh.lessons[key] = {
            answers: filterValidAnswers(src.answers),
            currentIndex: clampIndex(src.currentIndex, len),
            filter: validLessonFilters.indexOf(src.filter) !== -1 ? src.filter : "all"
          };
        }
      });
    }

    // Random 30
    if (isPlainObject(raw.random30)) {
      var rIds = filterValidIds(raw.random30.questionIds);
      var validRandFilters = ["all", "unanswered", "wrong"];
      fresh.random30 = {
        questionIds: rIds,
        answers: filterValidAnswers(raw.random30.answers),
        currentIndex: clampIndex(raw.random30.currentIndex, rIds.length),
        filter: validRandFilters.indexOf(raw.random30.filter) !== -1 ? raw.random30.filter : "all",
        recorded: Boolean(raw.random30.recorded),
        history: Array.isArray(raw.random30.history) ? raw.random30.history.slice(0, 50) : []
      };
    }

    // Exam
    if (isPlainObject(raw.exam)) {
      var validPhases = ["setup", "active", "review"];
      var phase = validPhases.indexOf(raw.exam.phase) !== -1 ? raw.exam.phase : "setup";
      var rawCfg = isPlainObject(raw.exam.config) ? raw.exam.config : {};
      var count = EXAM_PRESETS[rawCfg.count] ? Number(rawCfg.count) : 30;
      var preset = EXAM_PRESETS[count];
      var timed = typeof rawCfg.timed === "boolean" ? rawCfg.timed : true;
      var durationSec =
        typeof rawCfg.durationSec === "number" && rawCfg.durationSec >= 60
          ? rawCfg.durationSec
          : preset.durationSec;

      var eIds = filterValidIds(raw.exam.questionIds);
      if ((phase === "active" || phase === "review") && eIds.length === 0) {
        phase = "setup";
      }

      var flagged = {};
      if (isPlainObject(raw.exam.flagged)) {
        Object.keys(raw.exam.flagged).forEach(function (qId) {
          if (QUESTION_MAP[qId] && raw.exam.flagged[qId]) {
            flagged[qId] = true;
          }
        });
      }

      fresh.exam = {
        phase: phase,
        config: { count: count, timed: timed, durationSec: durationSec },
        questionIds: eIds,
        answers: filterValidAnswers(raw.exam.answers),
        flagged: flagged,
        currentIndex: clampIndex(raw.exam.currentIndex, eIds.length),
        reviewFilter: raw.exam.reviewFilter === "wrong" ? "wrong" : "all",
        startedAt: typeof raw.exam.startedAt === "number" ? raw.exam.startedAt : null,
        endsAt: typeof raw.exam.endsAt === "number" ? raw.exam.endsAt : null,
        submittedAt: typeof raw.exam.submittedAt === "number" ? raw.exam.submittedAt : null,
        graded: Boolean(raw.exam.graded),
        lastResult: isPlainObject(raw.exam.lastResult) ? raw.exam.lastResult : null,
        history: Array.isArray(raw.exam.history) ? raw.exam.history.slice(0, 50) : []
      };
    }

    // Mistake stats
    if (isPlainObject(raw.mistakeStats)) {
      Object.keys(raw.mistakeStats).forEach(function (qId) {
        var entry = raw.mistakeStats[qId];
        if (QUESTION_MAP[qId] && isPlainObject(entry)) {
          fresh.mistakeStats[qId] = {
            wrongCount: Math.max(0, parseInt(entry.wrongCount, 10) || 0),
            correctCount: Math.max(0, parseInt(entry.correctCount, 10) || 0),
            totalAttempts: Math.max(0, parseInt(entry.totalAttempts, 10) || 0),
            lastWrongAt: typeof entry.lastWrongAt === "number" ? entry.lastWrongAt : null,
            inReviewList: Boolean(entry.inReviewList)
          };
        }
      });
    }

    // Mistakes UI
    if (isPlainObject(raw.mistakesUI)) {
      var validLessonFilter = ["all"].concat(LESSON_KEYS);
      var dIds = filterValidIds(raw.mistakesUI.drillIds);
      var expanded = {};
      if (isPlainObject(raw.mistakesUI.expandedIds)) {
        Object.keys(raw.mistakesUI.expandedIds).forEach(function (qId) {
          if (QUESTION_MAP[qId] && raw.mistakesUI.expandedIds[qId]) {
            expanded[qId] = true;
          }
        });
      }
      var drillActive = Boolean(raw.mistakesUI.drillActive) && dIds.length > 0;
      fresh.mistakesUI = {
        filterLesson:
          validLessonFilter.indexOf(raw.mistakesUI.filterLesson) !== -1
            ? raw.mistakesUI.filterLesson
            : "all",
        autoMasterOnCorrect:
          typeof raw.mistakesUI.autoMasterOnCorrect === "boolean"
            ? raw.mistakesUI.autoMasterOnCorrect
            : true,
        drillActive: drillActive,
        drillIds: dIds,
        drillAnswers: filterValidAnswers(raw.mistakesUI.drillAnswers),
        drillIndex: clampIndex(raw.mistakesUI.drillIndex, dIds.length),
        expandedIds: expanded
      };
    }

    return fresh;
  }

  function loadState() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return createInitialState("");
      var parsed = JSON.parse(raw);
      return normalizeState(parsed);
    } catch (e) {
      return createInitialState("");
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      // Storage may be full or disabled
    }
  }

  function clearStoredState() {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch (e) {
      // Ignore
    }
  }

  // Theme
  function getInitialTheme() {
    try {
      var stored = localStorage.getItem(THEME_KEY);
      if (stored === "dark" || stored === "light") return stored;
    } catch (e) {
      // Ignore
    }
    if (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) {
      return "dark";
    }
    return "light";
  }

  function applyTheme(theme) {
    var next = theme === "dark" ? "dark" : "light";
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch (e) {
      // Ignore
    }
    if (dom.btnThemeToggle) {
      if (next === "dark") {
        // Show Sun icon to switch to Light
        dom.btnThemeToggle.innerHTML =
          '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
          '<circle cx="12" cy="12" r="5"></circle>' +
          '<line x1="12" y1="1" x2="12" y2="3"></line>' +
          '<line x1="12" y1="21" x2="12" y2="23"></line>' +
          '<line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line>' +
          '<line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line>' +
          '<line x1="1" y1="12" x2="3" y2="12"></line>' +
          '<line x1="21" y1="12" x2="23" y2="12"></line>' +
          '<line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line>' +
          '<line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line>' +
          "</svg>";
        dom.btnThemeToggle.title = "Chuyển sang chế độ Sáng";
        dom.btnThemeToggle.setAttribute("aria-label", "Chuyển sang chế độ Sáng");
      } else {
        // Show Moon icon to switch to Dark
        dom.btnThemeToggle.innerHTML =
          '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
          '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>' +
          "</svg>";
        dom.btnThemeToggle.title = "Chuyển sang chế độ Tối";
        dom.btnThemeToggle.setAttribute("aria-label", "Chuyển sang chế độ Tối");
      }
    }
  }

  function toggleTheme() {
    var cur = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
    applyTheme(cur === "dark" ? "light" : "dark");
  }

  // Toasts
  function showToast(message, type) {
    if (!dom.toastContainer) return;
    var kind = type === "success" || type === "warning" ? type : "info";
    var toast = document.createElement("div");
    toast.className = "toast is-" + kind;
    toast.textContent = message;
    dom.toastContainer.appendChild(toast);

    while (dom.toastContainer.children.length > 4) {
      dom.toastContainer.removeChild(dom.toastContainer.firstChild);
    }

    window.setTimeout(function () {
      if (toast.parentNode) {
        toast.parentNode.removeChild(toast);
      }
    }, 3200);
  }

  // Modal helpers
  function isModalOpen(el) {
    return Boolean(el && !el.classList.contains("hidden"));
  }

  function openConfirmModal(opts) {
    if (!dom.confirmModal) return;
    dom.confirmModalTitle.textContent = opts.title || "Xác nhận";
    dom.confirmModalMessage.textContent = opts.message || "Bạn có chắc muốn thực hiện thao tác này?";
    dom.btnConfirmOk.textContent = opts.okText || "Xác nhận";
    dom.btnConfirmOk.className = "btn " + (opts.okClass || "btn-primary");
    confirmCallback = typeof opts.onConfirm === "function" ? opts.onConfirm : null;
    dom.confirmModal.classList.remove("hidden");
    dom.btnConfirmOk.focus();
  }

  function closeConfirmModal() {
    if (!dom.confirmModal) return;
    dom.confirmModal.classList.add("hidden");
    confirmCallback = null;
  }

  function openShortcutsModal() {
    if (!dom.shortcutsModal) return;
    dom.shortcutsModal.classList.remove("hidden");
    if (dom.btnShortcutsClose) dom.btnShortcutsClose.focus();
  }

  function closeShortcutsModal() {
    if (!dom.shortcutsModal) return;
    dom.shortcutsModal.classList.add("hidden");
  }

  function toggleShortcutsModal() {
    if (isModalOpen(dom.shortcutsModal)) {
      closeShortcutsModal();
    } else {
      openShortcutsModal();
    }
  }

  // Nickname modal
  function openNicknameModal(mode) {
    if (!dom.nicknameModal) return;
    nicknameModalMode = mode === "rename" ? "rename" : "welcome";
    pendingNewNickname = "";

    dom.nicknameError.classList.add("hidden");
    dom.nicknameError.textContent = "";
    dom.nicknameResetConfirm.classList.add("hidden");
    dom.nicknameForm.classList.remove("hidden");

    if (nicknameModalMode === "welcome") {
      dom.nicknameModalTitle.textContent = "Chào mừng đến với Ôn tập Lịch sử";
      dom.nicknameWarning.classList.add("hidden");
      dom.btnNicknameCancel.classList.add("hidden");
      dom.btnNicknameSubmit.textContent = "Bắt đầu ôn tập";
      dom.nicknameInput.value = "";
    } else {
      dom.nicknameModalTitle.textContent = "Đổi tên người học";
      dom.nicknameWarning.classList.remove("hidden");
      dom.btnNicknameCancel.classList.remove("hidden");
      dom.btnNicknameSubmit.textContent = "Tiếp tục";
      dom.nicknameInput.value = state.nickname || "";
    }

    dom.nicknameModal.classList.remove("hidden");
    window.setTimeout(function () {
      dom.nicknameInput.focus();
      if (nicknameModalMode === "rename") {
        dom.nicknameInput.select();
      }
    }, 30);
  }

  function closeNicknameModal() {
    if (!dom.nicknameModal) return;
    if (nicknameModalMode === "welcome" && !state.nickname) {
      return;
    }
    dom.nicknameModal.classList.add("hidden");
    pendingNewNickname = "";
  }

  function handleNicknameSubmit(e) {
    e.preventDefault();
    var nextName = (dom.nicknameInput.value || "").trim();
    if (!nextName) {
      dom.nicknameError.textContent = "Vui lòng nhập tên của bạn (không được để trống).";
      dom.nicknameError.classList.remove("hidden");
      dom.nicknameInput.focus();
      return;
    }

    dom.nicknameError.classList.add("hidden");
    dom.nicknameError.textContent = "";

    if (nicknameModalMode === "welcome" || !state.nickname) {
      state.nickname = nextName;
      saveState();
      updateHeaderNickname();
      dom.nicknameModal.classList.add("hidden");
      showToast('Xin chào "' + nextName + '"! Chúc bạn ôn tập hiệu quả.', "success");
      renderAll();
      return;
    }

    // Rename mode
    if (nextName === state.nickname) {
      dom.nicknameModal.classList.add("hidden");
      showToast('Giữ nguyên tên "' + nextName + '". Toàn bộ tiến độ được bảo toàn.', "info");
      return;
    }

    // Show inline reset confirmation
    pendingNewNickname = nextName;
    dom.nicknameForm.classList.add("hidden");
    dom.nicknameResetMsg.textContent =
      'Bạn đang đổi tên từ "' +
      state.nickname +
      '" sang "' +
      nextName +
      '". Toàn bộ tiến độ làm bài, lịch sử thi thử, bộ 30 câu và thống kê câu hay sai sẽ bị đặt lại về 0%. Bạn có chắc chắn muốn tiếp tục?';
    dom.nicknameResetConfirm.classList.remove("hidden");
    dom.btnResetConfirm.focus();
  }

  function handleResetConfirm() {
    var nextName = pendingNewNickname || (dom.nicknameInput.value || "").trim();
    if (!nextName) return;

    stopExamTimer();
    closeDrawer();
    clearStoredState();

    state = createInitialState(nextName);
    stickyQuestionByScope.lessons = null;
    stickyQuestionByScope.random30 = null;
    stickyQuestionByScope.review = null;

    saveState();
    dom.nicknameModal.classList.add("hidden");
    pendingNewNickname = "";

    updateHeaderNickname();
    updateNavTabs();
    updateMistakesBadge();
    renderActiveView();
    showToast('Đã đổi tên sang "' + nextName + '" và đặt lại toàn bộ tiến độ về 0%.', "warning");
  }

  function updateHeaderNickname() {
    if (dom.headerNickname) {
      dom.headerNickname.textContent = state.nickname || "Khách";
    }
  }

  // Mobile Drawer
  function openDrawer() {
    var activeSection = dom.views[state.activeTab];
    if (!activeSection) return;
    var sidebar = activeSection.querySelector(".quiz-sidebar");
    if (!sidebar) return;
    isDrawerOpen = true;
    sidebar.classList.add("is-open");
    if (dom.drawerBackdrop) dom.drawerBackdrop.classList.remove("hidden");
  }

  function closeDrawer() {
    isDrawerOpen = false;
    var sidebars = document.querySelectorAll(".quiz-sidebar.is-open");
    for (var i = 0; i < sidebars.length; i++) {
      sidebars[i].classList.remove("is-open");
    }
    if (dom.drawerBackdrop) dom.drawerBackdrop.classList.add("hidden");
  }

  function syncDrawerAfterRender() {
    if (!isDrawerOpen) {
      if (dom.drawerBackdrop) dom.drawerBackdrop.classList.add("hidden");
      return;
    }
    var activeSection = dom.views[state.activeTab];
    var sidebar = activeSection ? activeSection.querySelector(".quiz-sidebar") : null;
    if (sidebar) {
      sidebar.classList.add("is-open");
      if (dom.drawerBackdrop) dom.drawerBackdrop.classList.remove("hidden");
    } else {
      closeDrawer();
    }
  }

  // Mistake Stats Helpers
  function ensureMistakeStat(qId) {
    if (!state.mistakeStats[qId]) {
      state.mistakeStats[qId] = {
        wrongCount: 0,
        correctCount: 0,
        totalAttempts: 0,
        lastWrongAt: null,
        inReviewList: false
      };
    }
    return state.mistakeStats[qId];
  }

  function recordAnswerStat(qId, isCorrect, opts) {
    if (!QUESTION_MAP[qId]) return false;
    var options = opts || {};
    var stat = ensureMistakeStat(qId);
    stat.totalAttempts += 1;
    var mastered = false;
    if (isCorrect) {
      stat.correctCount += 1;
      if (options.autoMaster && stat.inReviewList) {
        stat.inReviewList = false;
        mastered = true;
      }
    } else {
      stat.wrongCount += 1;
      stat.lastWrongAt = Date.now();
      stat.inReviewList = true;
    }
    return mastered;
  }

  function getActiveReviewIds(filterLesson) {
    var lessonFilter = filterLesson || "all";
    var ids = Object.keys(state.mistakeStats).filter(function (qId) {
      var st = state.mistakeStats[qId];
      var q = QUESTION_MAP[qId];
      if (!q || !st || st.wrongCount <= 0 || !st.inReviewList) return false;
      if (lessonFilter !== "all" && q.lessonKey !== lessonFilter) return false;
      return true;
    });

    ids.sort(function (a, b) {
      var sa = state.mistakeStats[a];
      var sb = state.mistakeStats[b];
      if (sb.wrongCount !== sa.wrongCount) return sb.wrongCount - sa.wrongCount;
      var ta = sa.lastWrongAt || 0;
      var tb = sb.lastWrongAt || 0;
      if (tb !== ta) return tb - ta;
      var qa = QUESTION_MAP[a];
      var qb = QUESTION_MAP[b];
      if (qa.lessonKey !== qb.lessonKey) return qa.lessonKey.localeCompare(qb.lessonKey);
      return qa.number - qb.number;
    });
    return ids;
  }

  function updateMistakesBadge() {
    if (!dom.navMistakesBadge) return;
    var count = getActiveReviewIds("all").length;
    dom.navMistakesBadge.textContent = String(count);
    if (count > 0) {
      dom.navMistakesBadge.classList.remove("hidden");
    } else {
      dom.navMistakesBadge.classList.add("hidden");
    }
  }

  // Navigation Tabs
  function updateNavTabs() {
    dom.navTabs.forEach(function (btn) {
      var tab = btn.getAttribute("data-tab");
      var active = tab === state.activeTab;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });

    Object.keys(dom.views).forEach(function (key) {
      if (dom.views[key]) {
        dom.views[key].classList.toggle("hidden", key !== state.activeTab);
      }
    });
  }

  function switchTab(tabName) {
    if (!dom.views[tabName]) return;
    if (state.activeTab === tabName) return;

    closeDrawer();
    state.activeTab = tabName;
    stickyQuestionByScope.lessons = null;
    stickyQuestionByScope.random30 = null;
    stickyQuestionByScope.review = null;

    if (tabName === "random30" && state.random30.questionIds.length !== 30) {
      createNewRandom30();
    }

    saveState();
    updateNavTabs();
    renderActiveView();
    window.scrollTo({ top: 0, behavior: "instant" in window ? "instant" : "auto" });
  }

  // Shared Question HTML Builders
  function renderOptionsHtml(opts) {
    var q = opts.question;
    var selected = opts.selectedKey || null;
    var reveal = Boolean(opts.reveal);
    var disabled = Boolean(opts.disabled);
    var actionAttr = opts.actionAttr || "data-action=\"select-option\"";

    var html = '<div class="options-list" role="group" aria-label="Các lựa chọn đáp án">';
    LETTERS.forEach(function (letter) {
      var classes = ["option-btn"];
      var icon = "";

      if (reveal) {
        if (letter === q.answer) {
          classes.push("is-correct");
          icon = "✓";
        } else if (letter === selected && selected !== q.answer) {
          classes.push("is-wrong");
          icon = "✕";
        } else {
          classes.push("is-dimmed");
        }
      } else if (letter === selected) {
        classes.push("is-selected");
      }

      html +=
        '<button type="button" class="' +
        classes.join(" ") +
        '" ' +
        actionAttr +
        ' data-option="' +
        letter +
        '"' +
        (disabled ? " disabled" : "") +
        ">" +
        '<span class="option-key">' +
        letter +
        "</span>" +
        '<span class="option-text">' +
        escapeHtml(q.options[letter]) +
        "</span>" +
        '<span class="option-shortcut" aria-hidden="true">' +
        escapeHtml(SHORTCUT_LABELS[letter]) +
        "</span>" +
        '<span class="option-status-icon" aria-hidden="true">' +
        icon +
        "</span>" +
        "</button>";
    });
    html += "</div>";
    return html;
  }

  function renderExplanationHtml(q, userChoice, extraNote) {
    var titleText = "";
    var titleClass = "explanation-title";
    if (!userChoice) {
      titleText = "Chưa chọn đáp án • Đáp án đúng là " + q.answer;
    } else if (userChoice === q.answer) {
      titleText = "Chính xác! Đáp án đúng là " + q.answer;
    } else {
      titleText = "Chưa chính xác (bạn chọn " + userChoice + ") • Đáp án đúng là " + q.answer;
    }

    var noteHtml = extraNote
      ? '<div class="badge badge-success" style="margin-top:0.65rem">' + escapeHtml(extraNote) + "</div>"
      : "";

    return (
      '<div class="explanation-box">' +
      '<div class="' +
      titleClass +
      '">' +
      escapeHtml(titleText) +
      "</div>" +
      '<div class="explanation-body">' +
      escapeHtml(q.explanation) +
      "</div>" +
      noteHtml +
      "</div>"
    );
  }

  function computeFilteredIndices(questions, answers, filter, scopeKey) {
    var list = [];
    for (var i = 0; i < questions.length; i++) {
      var q = questions[i];
      var ans = answers[q.id];
      var match = false;
      if (filter === "all") {
        match = true;
      } else if (filter === "unanswered") {
        match = !ans;
      } else if (filter === "wrong") {
        match = Boolean(ans && ans !== q.answer);
      }
      if (match || (scopeKey && stickyQuestionByScope[scopeKey] === q.id)) {
        list.push(i);
      }
    }
    return list;
  }

  function computeFilterCounts(questions, answers) {
    var unanswered = 0;
    var wrong = 0;
    var correct = 0;
    questions.forEach(function (q) {
      var ans = answers[q.id];
      if (!ans) {
        unanswered += 1;
      } else if (ans === q.answer) {
        correct += 1;
      } else {
        wrong += 1;
      }
    });
    return {
      all: questions.length,
      unanswered: unanswered,
      wrong: wrong,
      correct: correct,
      answered: correct + wrong
    };
  }

  // =========================================================================
  // MODE 1: LESSONS (Ôn từng bài)
  // =========================================================================
  function getActiveLessonQuestions() {
    var key = state.lessons.activeLesson;
    return DATA[key] || [];
  }

  function renderLessonsView() {
    var container = dom.views.lessons;
    if (!container) return;

    var activeKey = state.lessons.activeLesson;
    var lState = state.lessons[activeKey];
    var questions = getActiveLessonQuestions();
    var counts = computeFilterCounts(questions, lState.answers);
    var answeredPct = calcPercent(counts.answered, counts.all);
    var accuracyPct = calcPercent(counts.correct, counts.answered);

    // Lesson Selector Cards
    var cardsHtml = '<div class="lesson-cards">';
    DATA.lessons.forEach(function (lesson) {
      var st = state.lessons[lesson.key];
      var list = DATA[lesson.key] || [];
      var c = computeFilterCounts(list, st.answers);
      var pct = calcPercent(c.answered, c.all);
      var activeClass = lesson.key === activeKey ? " is-active" : "";
      cardsHtml +=
        '<button type="button" class="lesson-card' +
        activeClass +
        '" data-action="select-lesson" data-lesson="' +
        escapeHtml(lesson.key) +
        '">' +
        '<div class="lesson-card-code">' +
        escapeHtml(lesson.code) +
        " • " +
        escapeHtml(lesson.period) +
        "</div>" +
        '<div class="lesson-card-title">' +
        escapeHtml(lesson.shortTitle) +
        "</div>" +
        '<div class="lesson-card-stats">' +
        "<span>Đã làm " +
        c.answered +
        "/" +
        c.all +
        " (" +
        pct +
        "%)</span>" +
        "<span>Đúng: <strong>" +
        c.correct +
        "</strong> • Sai: <strong>" +
        c.wrong +
        "</strong></span>" +
        "</div>" +
        '<div class="progress-bar"><div class="progress-fill ' +
        progressFillClass(c.answered ? calcPercent(c.correct, c.answered) : 0) +
        '" style="width:' +
        pct +
        '%"></div></div>' +
        "</button>";
    });
    cardsHtml += "</div>";

    var activeLessonMeta = LESSON_MAP[activeKey];

    // Topbar
    var topbarHtml =
      '<div class="quiz-topbar">' +
      '<div class="quiz-stats-inline">' +
      '<span class="badge badge-primary">' +
      escapeHtml(activeLessonMeta.code) +
      "</span>" +
      "<span>Đã làm: <strong>" +
      counts.answered +
      "/" +
      counts.all +
      "</strong> (" +
      answeredPct +
      "%)</span>" +
      "<span>Đúng: <strong>" +
      counts.correct +
      "</strong></span>" +
      "<span>Sai: <strong>" +
      counts.wrong +
      "</strong></span>" +
      (counts.answered > 0 ? "<span>Tỷ lệ đúng: <strong>" + accuracyPct + "%</strong></span>" : "") +
      "</div>" +
      '<div style="display:flex;gap:0.5rem;flex-wrap:wrap;align-items:center">' +
      '<button type="button" class="btn btn-secondary btn-sm mobile-drawer-toggle" data-action="open-drawer">Danh sách câu (' +
      counts.answered +
      "/" +
      counts.all +
      ")</button>" +
      '<button type="button" class="btn btn-ghost btn-sm" data-action="reset-lesson">Làm lại bài này</button>' +
      "</div>" +
      "</div>";

    // Filter bar
    var filterHtml =
      '<div class="filter-bar" role="group" aria-label="Lọc câu hỏi">' +
      renderFilterPill("lesson-filter", "all", "Tất cả (" + counts.all + ")", lState.filter === "all") +
      renderFilterPill(
        "lesson-filter",
        "unanswered",
        "Chưa làm (" + counts.unanswered + ")",
        lState.filter === "unanswered"
      ) +
      renderFilterPill("lesson-filter", "wrong", "Làm sai (" + counts.wrong + ")", lState.filter === "wrong") +
      "</div>";

    // Filter matching indices
    var filteredIndices = computeFilteredIndices(questions, lState.answers, lState.filter, "lessons");
    if (filteredIndices.length > 0 && filteredIndices.indexOf(lState.currentIndex) === -1) {
      lState.currentIndex = filteredIndices[0];
    }

    var mainHtml = "";
    if (filteredIndices.length === 0) {
      var emptyMsg =
        lState.filter === "unanswered"
          ? "Bạn đã trả lời hết tất cả câu hỏi trong bài này."
          : "Tuyệt vời! Hiện không có câu nào làm sai trong bài này.";
      mainHtml =
        '<div class="card empty-state">' +
        "<p>" +
        escapeHtml(emptyMsg) +
        "</p>" +
        '<button type="button" class="btn btn-secondary" data-action="lesson-filter" data-filter="all">Xem tất cả câu hỏi</button>' +
        "</div>";
    } else {
      var idx = lState.currentIndex;
      var q = questions[idx];
      var userChoice = lState.answers[q.id] || null;
      var isAnswered = Boolean(userChoice);
      var posInFiltered = filteredIndices.indexOf(idx);

      mainHtml =
        '<article class="question-card">' +
        '<div class="question-header">' +
        '<div style="display:flex;gap:0.5rem;align-items:center;flex-wrap:wrap">' +
        '<span class="question-index">Câu ' +
        (idx + 1) +
        " / " +
        questions.length +
        "</span>" +
        '<span class="source-badge">' +
        escapeHtml(sourceLabel(q)) +
        "</span>" +
        "</div>" +
        "</div>" +
        '<div class="question-text">' +
        escapeHtml(q.question) +
        "</div>" +
        renderOptionsHtml({
          question: q,
          selectedKey: userChoice,
          reveal: isAnswered,
          disabled: isAnswered,
          actionAttr: 'data-action="lesson-answer"'
        }) +
        (isAnswered ? renderExplanationHtml(q, userChoice) : "") +
        '<div class="quiz-footer-nav">' +
        '<button type="button" class="btn btn-secondary" data-action="lesson-prev"' +
        (posInFiltered <= 0 ? " disabled" : "") +
        ">← Câu trước</button>" +
        '<span class="badge badge-neutral">' +
        (lState.filter === "all"
          ? idx + 1 + " / " + questions.length
          : posInFiltered + 1 + " / " + filteredIndices.length + " (đang lọc)") +
        "</span>" +
        '<button type="button" class="btn btn-primary" data-action="lesson-next"' +
        (posInFiltered >= filteredIndices.length - 1 ? " disabled" : "") +
        ">Câu tiếp theo →</button>" +
        "</div>" +
        "</article>";
    }

    // Sidebar Grid (1..32)
    var gridHtml = '<div class="nav-grid">';
    questions.forEach(function (q, i) {
      var ans = lState.answers[q.id];
      var cls = ["nav-cell"];
      if (i === lState.currentIndex && filteredIndices.length > 0) cls.push("is-current");
      if (ans) {
        cls.push(ans === q.answer ? "is-correct" : "is-wrong");
      }
      gridHtml +=
        '<button type="button" class="' +
        cls.join(" ") +
        '" data-action="lesson-jump" data-index="' +
        i +
        '" aria-label="Câu ' +
        (i + 1) +
        '">' +
        (i + 1) +
        "</button>";
    });
    gridHtml += "</div>";

    var sidebarHtml =
      '<aside class="quiz-sidebar" aria-label="Danh sách câu hỏi">' +
      '<div class="sidebar-header">' +
      "<strong>" +
      escapeHtml(activeLessonMeta.code) +
      " (" +
      counts.answered +
      "/" +
      counts.all +
      ")</strong>" +
      '<button type="button" class="btn btn-ghost btn-sm sidebar-close-btn" data-action="close-drawer" aria-label="Đóng">✕</button>' +
      "</div>" +
      '<div class="progress-bar" style="margin-bottom:0.75rem"><div class="progress-fill ' +
      progressFillClass(counts.answered ? accuracyPct : 0) +
      '" style="width:' +
      answeredPct +
      '%"></div></div>' +
      gridHtml +
      renderPracticeLegend() +
      "</aside>";

    container.innerHTML =
      cardsHtml +
      topbarHtml +
      filterHtml +
      '<div class="quiz-layout"><div class="quiz-main">' +
      mainHtml +
      "</div>" +
      sidebarHtml +
      "</div>";

    syncDrawerAfterRender();
  }

  function renderFilterPill(action, value, label, active) {
    return (
      '<button type="button" class="filter-pill' +
      (active ? " is-active" : "") +
      '" data-action="' +
      action +
      '" data-filter="' +
      value +
      '">' +
      escapeHtml(label) +
      "</button>"
    );
  }

  function renderPracticeLegend() {
    return (
      '<div class="nav-legend">' +
      '<span class="legend-item"><span class="legend-dot is-correct"></span>Đúng</span>' +
      '<span class="legend-item"><span class="legend-dot is-wrong"></span>Sai</span>' +
      '<span class="legend-item"><span class="legend-dot"></span>Chưa làm</span>' +
      "</div>"
    );
  }

  function answerLessonQuestion(option) {
    var activeKey = state.lessons.activeLesson;
    var lState = state.lessons[activeKey];
    var questions = DATA[activeKey] || [];
    var q = questions[lState.currentIndex];
    if (!q || lState.answers[q.id]) return;

    lState.answers[q.id] = option;
    var isCorrect = option === q.answer;
    recordAnswerStat(q.id, isCorrect, { autoMaster: false });
    stickyQuestionByScope.lessons = q.id;
    saveState();
    updateMistakesBadge();
    renderLessonsView();
  }

  function navigateLesson(delta) {
    var lState = state.lessons[state.lessons.activeLesson];
    var questions = getActiveLessonQuestions();
    var filtered = computeFilteredIndices(questions, lState.answers, lState.filter, "lessons");
    if (filtered.length === 0) return;

    var pos = filtered.indexOf(lState.currentIndex);
    var nextPos = pos === -1 ? 0 : pos + delta;
    if (nextPos < 0 || nextPos >= filtered.length) return;

    stickyQuestionByScope.lessons = null;
    lState.currentIndex = filtered[nextPos];
    saveState();
    renderLessonsView();
  }

  // =========================================================================
  // MODE 2: RANDOM 30 (30 câu ngẫu nhiên)
  // =========================================================================
  function createNewRandom30() {
    state.random30.questionIds = generateBalancedQuestionIds(30);
    state.random30.answers = {};
    state.random30.currentIndex = 0;
    state.random30.filter = "all";
    state.random30.recorded = false;
    stickyQuestionByScope.random30 = null;
  }

  function getRandom30Questions() {
    return state.random30.questionIds
      .map(function (id) {
        return QUESTION_MAP[id];
      })
      .filter(Boolean);
  }

  function renderRandom30View() {
    var container = dom.views.random30;
    if (!container) return;

    if (state.random30.questionIds.length !== 30) {
      createNewRandom30();
      saveState();
    }

    var rState = state.random30;
    var questions = getRandom30Questions();
    var counts = computeFilterCounts(questions, rState.answers);
    var progressPct = calcPercent(counts.answered, counts.all);
    var accuracyPct = calcPercent(counts.correct, counts.answered);

    var topbarHtml =
      '<div class="quiz-topbar">' +
      '<div class="quiz-stats-inline">' +
      '<span class="badge badge-primary">30 câu ngẫu nhiên</span>' +
      "<span>10 câu / bài</span>" +
      "<span>Đã làm: <strong>" +
      counts.answered +
      "/" +
      counts.all +
      "</strong> (" +
      progressPct +
      "%)</span>" +
      "<span>Đúng: <strong>" +
      counts.correct +
      "</strong></span>" +
      "<span>Sai: <strong>" +
      counts.wrong +
      "</strong></span>" +
      (counts.answered > 0 ? "<span>Tỷ lệ đúng: <strong>" + accuracyPct + "%</strong></span>" : "") +
      "</div>" +
      '<div style="display:flex;gap:0.5rem;flex-wrap:wrap;align-items:center">' +
      '<button type="button" class="btn btn-secondary btn-sm mobile-drawer-toggle" data-action="open-drawer">Danh sách câu (' +
      counts.answered +
      "/" +
      counts.all +
      ")</button>" +
      '<button type="button" class="btn btn-primary btn-sm" data-action="new-random30">Tạo bộ 30 câu mới</button>' +
      "</div>" +
      "</div>";

    var progressHtml =
      '<div class="progress-bar" style="margin-bottom:0.85rem"><div class="progress-fill ' +
      progressFillClass(counts.answered ? accuracyPct : 0) +
      '" style="width:' +
      progressPct +
      '%"></div></div>';

    var completedBanner = "";
    if (counts.answered === counts.all && counts.all > 0) {
      var score10 = ((counts.correct / counts.all) * 10).toFixed(2);
      completedBanner =
        '<div class="card score-hero" style="margin-bottom:1rem">' +
        '<div class="score-big">' +
        score10 +
        "/10</div>" +
        '<div class="score-meta">Hoàn thành bộ 30 câu • Đúng ' +
        counts.correct +
        "/" +
        counts.all +
        " câu (" +
        accuracyPct +
        "%)</div>" +
        "</div>";
    }

    var filterHtml =
      '<div class="filter-bar" role="group" aria-label="Lọc câu hỏi">' +
      renderFilterPill("rand-filter", "all", "Tất cả (" + counts.all + ")", rState.filter === "all") +
      renderFilterPill(
        "rand-filter",
        "unanswered",
        "Chưa làm (" + counts.unanswered + ")",
        rState.filter === "unanswered"
      ) +
      renderFilterPill("rand-filter", "wrong", "Làm sai (" + counts.wrong + ")", rState.filter === "wrong") +
      "</div>";

    var filteredIndices = computeFilteredIndices(questions, rState.answers, rState.filter, "random30");
    if (filteredIndices.length > 0 && filteredIndices.indexOf(rState.currentIndex) === -1) {
      rState.currentIndex = filteredIndices[0];
    }

    var mainHtml = "";
    if (filteredIndices.length === 0) {
      var msg =
        rState.filter === "unanswered"
          ? "Bạn đã hoàn thành toàn bộ 30 câu hỏi trong bộ đề này!"
          : "Tuyệt vời! Bạn chưa làm sai câu nào trong bộ đề này.";
      mainHtml =
        '<div class="card empty-state">' +
        "<p>" +
        escapeHtml(msg) +
        "</p>" +
        '<button type="button" class="btn btn-secondary" data-action="rand-filter" data-filter="all">Xem lại tất cả 30 câu</button>' +
        "</div>";
    } else {
      var idx = rState.currentIndex;
      var q = questions[idx];
      var userChoice = rState.answers[q.id] || null;
      var isAnswered = Boolean(userChoice);
      var posInFiltered = filteredIndices.indexOf(idx);

      mainHtml =
        '<article class="question-card">' +
        '<div class="question-header">' +
        '<div style="display:flex;gap:0.5rem;align-items:center;flex-wrap:wrap">' +
        '<span class="question-index">Câu ' +
        (idx + 1) +
        " / " +
        questions.length +
        "</span>" +
        '<span class="source-badge">' +
        escapeHtml(sourceLabel(q)) +
        "</span>" +
        "</div>" +
        "</div>" +
        '<div class="question-text">' +
        escapeHtml(q.question) +
        "</div>" +
        renderOptionsHtml({
          question: q,
          selectedKey: userChoice,
          reveal: isAnswered,
          disabled: isAnswered,
          actionAttr: 'data-action="rand-answer"'
        }) +
        (isAnswered ? renderExplanationHtml(q, userChoice) : "") +
        '<div class="quiz-footer-nav">' +
        '<button type="button" class="btn btn-secondary" data-action="rand-prev"' +
        (posInFiltered <= 0 ? " disabled" : "") +
        ">← Câu trước</button>" +
        '<span class="badge badge-neutral">' +
        (rState.filter === "all"
          ? idx + 1 + " / " + questions.length
          : posInFiltered + 1 + " / " + filteredIndices.length + " (đang lọc)") +
        "</span>" +
        '<button type="button" class="btn btn-primary" data-action="rand-next"' +
        (posInFiltered >= filteredIndices.length - 1 ? " disabled" : "") +
        ">Câu tiếp theo →</button>" +
        "</div>" +
        "</article>";
    }

    var gridHtml = '<div class="nav-grid">';
    questions.forEach(function (q, i) {
      var ans = rState.answers[q.id];
      var cls = ["nav-cell"];
      if (i === rState.currentIndex && filteredIndices.length > 0) cls.push("is-current");
      if (ans) {
        cls.push(ans === q.answer ? "is-correct" : "is-wrong");
      }
      gridHtml +=
        '<button type="button" class="' +
        cls.join(" ") +
        '" data-action="rand-jump" data-index="' +
        i +
        '" aria-label="Câu ' +
        (i + 1) +
        '">' +
        (i + 1) +
        "</button>";
    });
    gridHtml += "</div>";

    var sidebarHtml =
      '<aside class="quiz-sidebar" aria-label="Danh sách 30 câu">' +
      '<div class="sidebar-header">' +
      "<strong>Bộ 30 câu (" +
      counts.answered +
      "/30)</strong>" +
      '<button type="button" class="btn btn-ghost btn-sm sidebar-close-btn" data-action="close-drawer" aria-label="Đóng">✕</button>' +
      "</div>" +
      gridHtml +
      renderPracticeLegend() +
      "</aside>";

    container.innerHTML =
      topbarHtml +
      progressHtml +
      completedBanner +
      filterHtml +
      '<div class="quiz-layout"><div class="quiz-main">' +
      mainHtml +
      "</div>" +
      sidebarHtml +
      "</div>";

    syncDrawerAfterRender();
  }

  function answerRandom30Question(option) {
    var rState = state.random30;
    var questions = getRandom30Questions();
    var q = questions[rState.currentIndex];
    if (!q || rState.answers[q.id]) return;

    rState.answers[q.id] = option;
    var isCorrect = option === q.answer;
    recordAnswerStat(q.id, isCorrect, { autoMaster: false });
    stickyQuestionByScope.random30 = q.id;

    // Record completion once all 30 answered
    var counts = computeFilterCounts(questions, rState.answers);
    if (counts.answered === questions.length && questions.length === 30 && !rState.recorded) {
      rState.recorded = true;
      rState.history.unshift({
        completedAt: Date.now(),
        correct: counts.correct,
        total: 30,
        score: ((counts.correct / 30) * 10).toFixed(2)
      });
      if (rState.history.length > 50) rState.history.length = 50;
      showToast(
        "Đã hoàn thành bộ 30 câu! Điểm: " + ((counts.correct / 30) * 10).toFixed(2) + "/10",
        "success"
      );
    }

    saveState();
    updateMistakesBadge();
    renderRandom30View();
  }

  function navigateRandom30(delta) {
    var rState = state.random30;
    var questions = getRandom30Questions();
    var filtered = computeFilteredIndices(questions, rState.answers, rState.filter, "random30");
    if (filtered.length === 0) return;

    var pos = filtered.indexOf(rState.currentIndex);
    var nextPos = pos === -1 ? 0 : pos + delta;
    if (nextPos < 0 || nextPos >= filtered.length) return;

    stickyQuestionByScope.random30 = null;
    rState.currentIndex = filtered[nextPos];
    saveState();
    renderRandom30View();
  }

  // =========================================================================
  // MODE 3: EXAM (Thi thử)
  // =========================================================================
  function getExamQuestions() {
    return state.exam.questionIds
      .map(function (id) {
        return QUESTION_MAP[id];
      })
      .filter(Boolean);
  }

  function stopExamTimer() {
    if (examTimerId !== null) {
      window.clearInterval(examTimerId);
      examTimerId = null;
    }
  }

  function getExamTimerInfo() {
    var ex = state.exam;
    if (ex.config.timed && typeof ex.endsAt === "number") {
      var remaining = Math.max(0, Math.ceil((ex.endsAt - Date.now()) / 1000));
      return {
        text: formatDuration(remaining),
        remaining: remaining,
        warning: remaining <= 300 && remaining > 60,
        danger: remaining <= 60
      };
    }
    var elapsed = ex.startedAt ? Math.max(0, Math.floor((Date.now() - ex.startedAt) / 1000)) : 0;
    return {
      text: formatDuration(elapsed),
      remaining: null,
      warning: false,
      danger: false
    };
  }

  function updateExamTimerDOM() {
    if (state.exam.phase !== "active") {
      stopExamTimer();
      return;
    }
    var info = getExamTimerInfo();
    var el = document.getElementById("exam-timer-display");
    if (el) {
      el.textContent = info.text;
      el.classList.toggle("is-warning", info.warning);
      el.classList.toggle("is-danger", info.danger);
    }
    if (state.exam.config.timed && info.remaining !== null && info.remaining <= 0) {
      submitExam({ auto: true });
    }
  }

  function startExamTimer() {
    stopExamTimer();
    if (state.exam.phase !== "active") return;
    if (state.exam.config.timed && typeof state.exam.endsAt === "number" && Date.now() >= state.exam.endsAt) {
      submitExam({ auto: true });
      return;
    }
    examTimerId = window.setInterval(updateExamTimerDOM, 1000);
  }

  function startNewExam() {
    var cfg = state.exam.config;
    var preset = EXAM_PRESETS[cfg.count] || EXAM_PRESETS[30];
    var now = Date.now();
    var durationSec = preset.durationSec;

    state.exam.phase = "active";
    state.exam.config = {
      count: preset.count,
      timed: Boolean(cfg.timed),
      durationSec: durationSec
    };
    state.exam.questionIds = generateBalancedQuestionIds(preset.count);
    state.exam.answers = {};
    state.exam.flagged = {};
    state.exam.currentIndex = 0;
    state.exam.reviewFilter = "all";
    state.exam.startedAt = now;
    state.exam.endsAt = cfg.timed ? now + durationSec * 1000 : null;
    state.exam.submittedAt = null;
    state.exam.graded = false;
    state.exam.lastResult = null;
    stickyQuestionByScope.review = null;

    saveState();
    startExamTimer();
    renderExamView();
    showToast("Bắt đầu bài thi " + preset.count + " câu. Chúc bạn làm bài tốt!", "info");
  }

  function submitExam(opts) {
    var options = opts || {};
    stopExamTimer();

    if (state.exam.graded) {
      state.exam.phase = "review";
      renderExamView();
      return;
    }

    var questions = getExamQuestions();
    var total = questions.length;
    if (total === 0) {
      state.exam.phase = "setup";
      saveState();
      renderExamView();
      return;
    }

    var submittedAt = Date.now();
    var elapsedSec = state.exam.startedAt
      ? Math.max(0, Math.round((submittedAt - state.exam.startedAt) / 1000))
      : 0;
    if (state.exam.config.timed && elapsedSec > state.exam.config.durationSec) {
      elapsedSec = state.exam.config.durationSec;
    }

    var correct = 0;
    var wrong = 0;
    var unanswered = 0;
    var breakdown = {};
    LESSON_KEYS.forEach(function (k) {
      breakdown[k] = { key: k, code: LESSON_MAP[k].code, correct: 0, total: 0 };
    });

    questions.forEach(function (q) {
      var userAns = state.exam.answers[q.id] || null;
      var isCorrect = userAns === q.answer;
      breakdown[q.lessonKey].total += 1;

      if (isCorrect) {
        correct += 1;
        breakdown[q.lessonKey].correct += 1;
        recordAnswerStat(q.id, true, { autoMaster: false });
      } else {
        if (!userAns) unanswered += 1;
        else wrong += 1;
        recordAnswerStat(q.id, false);
      }
    });

    var scoreStr = ((correct / total) * 10).toFixed(2);
    var result = {
      submittedAt: submittedAt,
      score: scoreStr,
      correct: correct,
      wrong: wrong,
      unanswered: unanswered,
      total: total,
      durationSec: elapsedSec,
      timed: state.exam.config.timed,
      breakdown: breakdown
    };

    state.exam.submittedAt = submittedAt;
    state.exam.graded = true;
    state.exam.phase = "review";
    state.exam.lastResult = result;
    state.exam.reviewFilter = "all";
    state.exam.currentIndex = 0;
    stickyQuestionByScope.review = null;

    state.exam.history.unshift({
      submittedAt: submittedAt,
      score: scoreStr,
      correct: correct,
      total: total,
      durationSec: elapsedSec,
      timed: state.exam.config.timed
    });
    if (state.exam.history.length > 50) state.exam.history.length = 50;

    saveState();
    updateMistakesBadge();
    renderExamView();

    if (options.auto) {
      showToast("Hết giờ làm bài! Hệ thống đã tự động nộp bài. Điểm: " + scoreStr + "/10", "warning");
    } else {
      showToast("Đã nộp bài thành công! Điểm của bạn: " + scoreStr + "/10", "success");
    }
  }

  function renderExamView() {
    var container = dom.views.exam;
    if (!container) return;

    if (state.exam.phase === "active") {
      renderExamActive(container);
    } else if (state.exam.phase === "review") {
      renderExamReview(container);
    } else {
      renderExamSetup(container);
    }
    syncDrawerAfterRender();
  }

  function renderExamSetup(container) {
    var cfg = state.exam.config;
    var choicesHtml = '<div class="exam-choice-grid">';
    [30, 40, 96].forEach(function (cnt) {
      var preset = EXAM_PRESETS[cnt];
      var active = cfg.count === cnt ? " is-active" : "";
      choicesHtml +=
        '<button type="button" class="exam-choice-btn' +
        active +
        '" data-action="exam-set-count" data-count="' +
        cnt +
        '">' +
        "<strong>" +
        escapeHtml(preset.label) +
        "</strong>" +
        "<span>" +
        escapeHtml(preset.desc) +
        "</span>" +
        "</button>";
    });
    choicesHtml += "</div>";

    var historyHtml = "";
    if (state.exam.history.length === 0) {
      historyHtml =
        '<div class="empty-state" style="padding:1.25rem"><p>Chưa có lượt thi thử nào. Hãy bắt đầu đề thi đầu tiên!</p></div>';
    } else {
      historyHtml = '<div class="history-list">';
      state.exam.history.forEach(function (item, idx) {
        historyHtml +=
          '<div class="history-item">' +
          '<div><strong>Lần #' +
          (state.exam.history.length - idx) +
          "</strong> • Đúng " +
          item.correct +
          "/" +
          item.total +
          " câu • " +
          formatDuration(item.durationSec) +
          " • " +
          escapeHtml(formatDateTime(item.submittedAt)) +
          "</div>" +
          '<div style="display:flex;gap:0.5rem;align-items:center">' +
          '<span class="badge ' +
          (item.timed ? "badge-warning" : "badge-neutral") +
          '">' +
          (item.timed ? "Tính giờ" : "Không giới hạn") +
          "</span>" +
          '<span class="badge badge-primary">' +
          escapeHtml(item.score) +
          "/10</span>" +
          "</div>" +
          "</div>";
      });
      historyHtml += "</div>";
    }

    container.innerHTML =
      '<div class="card exam-setup-card">' +
      '<div class="section-header"><h2>Thiết lập đề thi thử</h2><span class="badge badge-neutral">Chế độ nghiêm túc</span></div>' +
      '<div class="exam-option-group">' +
      "<h3>1. Chọn số lượng câu hỏi</h3>" +
      choicesHtml +
      "</div>" +
      '<div class="exam-option-group">' +
      "<h3>2. Đồng hồ đếm ngược</h3>" +
      '<label class="toggle-switch">' +
      '<input type="checkbox" id="exam-timed-toggle"' +
      (cfg.timed ? " checked" : "") +
      " />" +
      "<span>Bật giới hạn thời gian (tự động nộp bài khi hết giờ)</span>" +
      "</label>" +
      "</div>" +
      '<div class="alert-warning" style="margin-bottom:1.25rem">' +
      "Trong khi thi, bạn có thể đổi đáp án thoải mái và đánh dấu câu nghi vấn (phím F). Hệ thống <strong>không hiện đáp án hay giải thích</strong> cho đến khi bạn nộp bài." +
      "</div>" +
      '<button type="button" class="btn btn-primary btn-lg" data-action="exam-start">Bắt đầu làm bài thi</button>' +
      "</div>" +
      '<div class="card" style="margin-top:1.25rem">' +
      '<div class="section-header"><h3>Lịch sử thi thử (' +
      state.exam.history.length +
      ")</h3></div>" +
      historyHtml +
      "</div>";
  }

  function renderExamActive(container) {
    var ex = state.exam;
    var questions = getExamQuestions();
    if (questions.length === 0) {
      ex.phase = "setup";
      saveState();
      renderExamSetup(container);
      return;
    }

    var idx = clampIndex(ex.currentIndex, questions.length);
    ex.currentIndex = idx;
    var q = questions[idx];
    var userChoice = ex.answers[q.id] || null;
    var isFlagged = Boolean(ex.flagged[q.id]);

    var answeredCount = 0;
    var flaggedCount = 0;
    questions.forEach(function (item) {
      if (ex.answers[item.id]) answeredCount += 1;
      if (ex.flagged[item.id]) flaggedCount += 1;
    });

    var timerInfo = getExamTimerInfo();
    var timerCls = "exam-timer";
    if (timerInfo.warning) timerCls += " is-warning";
    if (timerInfo.danger) timerCls += " is-danger";

    var bannerHtml =
      '<div class="exam-banner">' +
      '<div class="quiz-stats-inline">' +
      '<span class="badge badge-primary">Đang thi • ' +
      questions.length +
      " câu</span>" +
      "<span>Đã chọn: <strong>" +
      answeredCount +
      "/" +
      questions.length +
      "</strong></span>" +
      "<span>Đánh dấu: <strong>" +
      flaggedCount +
      "</strong></span>" +
      "</div>" +
      '<div style="display:flex;gap:0.6rem;align-items:center;flex-wrap:wrap">' +
      '<span id="exam-timer-display" class="' +
      timerCls +
      '" aria-live="off">' +
      escapeHtml(timerInfo.text) +
      "</span>" +
      '<button type="button" class="btn btn-secondary btn-sm mobile-drawer-toggle" data-action="open-drawer">Phiếu câu hỏi (' +
      answeredCount +
      "/" +
      questions.length +
      ")</button>" +
      '<button type="button" class="btn btn-primary btn-sm" data-action="exam-submit-prompt">Nộp bài</button>' +
      "</div>" +
      "</div>";

    // STRICT NO-SPOILER: reveal is ALWAYS false, disabled is false
    var mainHtml =
      '<article class="question-card">' +
      '<div class="question-header">' +
      '<div style="display:flex;gap:0.5rem;align-items:center;flex-wrap:wrap">' +
      '<span class="question-index">Câu ' +
      (idx + 1) +
      " / " +
      questions.length +
      "</span>" +
      '<span class="source-badge">' +
      escapeHtml(q.lessonLabel) +
      "</span>" +
      "</div>" +
      '<button type="button" class="btn-flag' +
      (isFlagged ? " is-flagged" : "") +
      '" data-action="exam-toggle-flag" aria-pressed="' +
      (isFlagged ? "true" : "false") +
      '">' +
      (isFlagged ? "⚑ Đã đánh dấu (F)" : "⚐ Đánh dấu (F)") +
      "</button>" +
      "</div>" +
      '<div class="question-text">' +
      escapeHtml(q.question) +
      "</div>" +
      renderOptionsHtml({
        question: q,
        selectedKey: userChoice,
        reveal: false,
        disabled: false,
        actionAttr: 'data-action="exam-answer"'
      }) +
      '<div class="quiz-footer-nav">' +
      '<button type="button" class="btn btn-secondary" data-action="exam-prev"' +
      (idx <= 0 ? " disabled" : "") +
      ">← Câu trước</button>" +
      '<span class="badge badge-neutral">' +
      (idx + 1) +
      " / " +
      questions.length +
      "</span>" +
      '<button type="button" class="btn btn-primary" data-action="exam-next"' +
      (idx >= questions.length - 1 ? " disabled" : "") +
      ">Câu tiếp theo →</button>" +
      "</div>" +
      "</article>";

    var gridHtml = '<div class="nav-grid">';
    questions.forEach(function (item, i) {
      var cls = ["nav-cell"];
      if (i === idx) cls.push("is-current");
      if (ex.answers[item.id]) cls.push("is-answered");
      if (ex.flagged[item.id]) cls.push("is-flagged");
      gridHtml +=
        '<button type="button" class="' +
        cls.join(" ") +
        '" data-action="exam-jump" data-index="' +
        i +
        '" aria-label="Câu ' +
        (i + 1) +
        '">' +
        (i + 1) +
        "</button>";
    });
    gridHtml += "</div>";

    var sidebarHtml =
      '<aside class="quiz-sidebar" aria-label="Phiếu trả lời">' +
      '<div class="sidebar-header">' +
      "<strong>Phiếu câu hỏi (" +
      answeredCount +
      "/" +
      questions.length +
      ")</strong>" +
      '<button type="button" class="btn btn-ghost btn-sm sidebar-close-btn" data-action="close-drawer" aria-label="Đóng">✕</button>' +
      "</div>" +
      gridHtml +
      '<div class="nav-legend">' +
      '<span class="legend-item"><span class="legend-dot is-answered"></span>Đã chọn</span>' +
      '<span class="legend-item"><span class="legend-dot is-flagged"></span>Đánh dấu</span>' +
      '<span class="legend-item"><span class="legend-dot"></span>Chưa chọn</span>' +
      "</div>" +
      '<button type="button" class="btn btn-primary" style="width:100%;margin-top:0.85rem" data-action="exam-submit-prompt">Nộp bài thi</button>' +
      "</aside>";

    container.innerHTML =
      bannerHtml +
      '<div class="quiz-layout"><div class="quiz-main">' +
      mainHtml +
      "</div>" +
      sidebarHtml +
      "</div>";
  }

  function renderExamReview(container) {
    var ex = state.exam;
    var questions = getExamQuestions();
    var res = ex.lastResult;

    if (!res || questions.length === 0) {
      ex.phase = "setup";
      saveState();
      renderExamSetup(container);
      return;
    }

    var breakdownHtml = '<div class="lesson-breakdown">';
    LESSON_KEYS.forEach(function (key) {
      var b = res.breakdown && res.breakdown[key];
      if (!b || b.total <= 0) return;
      var pct = calcPercent(b.correct, b.total);
      breakdownHtml +=
        '<div class="lesson-stat-row">' +
        "<strong>" +
        escapeHtml(LESSON_MAP[key].code) +
        "</strong>" +
        '<div class="progress-bar"><div class="progress-fill ' +
        progressFillClass(pct) +
        '" style="width:' +
        pct +
        '%"></div></div>' +
        "<span>" +
        b.correct +
        "/" +
        b.total +
        " (" +
        pct +
        "%)</span>" +
        "</div>";
    });
    breakdownHtml += "</div>";

    var heroHtml =
      '<div class="card score-hero">' +
      '<div class="score-big">' +
      escapeHtml(res.score) +
      "/10</div>" +
      '<div class="score-meta">' +
      "Đúng <strong>" +
      res.correct +
      "/" +
      res.total +
      "</strong> câu • Sai <strong>" +
      res.wrong +
      "</strong> • Bỏ trống <strong>" +
      res.unanswered +
      "</strong> • Thời gian: <strong>" +
      formatDuration(res.durationSec) +
      "</strong>" +
      "</div>" +
      breakdownHtml +
      '<div style="margin-top:1rem;display:flex;gap:0.65rem;justify-content:center;flex-wrap:wrap">' +
      '<button type="button" class="btn btn-primary" data-action="exam-new">Thi thử đề mới</button>' +
      '<button type="button" class="btn btn-secondary mobile-drawer-toggle" data-action="open-drawer">Danh sách câu (' +
      res.total +
      ")</button>" +
      "</div>" +
      "</div>";

    var wrongCount = res.wrong + res.unanswered;
    var filterHtml =
      '<div class="filter-bar" role="group" aria-label="Lọc kết quả">' +
      renderFilterPill("exam-review-filter", "all", "Xem tất cả (" + res.total + ")", ex.reviewFilter === "all") +
      renderFilterPill(
        "exam-review-filter",
        "wrong",
        "Chỉ xem câu sai (" + wrongCount + ")",
        ex.reviewFilter === "wrong"
      ) +
      "</div>";

    var filteredIndices = [];
    questions.forEach(function (q, i) {
      var ans = ex.answers[q.id];
      var isWrongOrBlank = !ans || ans !== q.answer;
      if (ex.reviewFilter === "all" || isWrongOrBlank) {
        filteredIndices.push(i);
      }
    });

    if (filteredIndices.length > 0 && filteredIndices.indexOf(ex.currentIndex) === -1) {
      ex.currentIndex = filteredIndices[0];
    }

    var mainHtml = "";
    if (filteredIndices.length === 0) {
      mainHtml =
        '<div class="card empty-state">' +
        "<p>Xuất sắc! Bạn đã trả lời đúng tất cả các câu hỏi trong đề thi.</p>" +
        '<button type="button" class="btn btn-secondary" data-action="exam-review-filter" data-filter="all">Xem lại toàn bộ bài thi</button>' +
        "</div>";
    } else {
      var idx = ex.currentIndex;
      var q = questions[idx];
      var userChoice = ex.answers[q.id] || null;
      var pos = filteredIndices.indexOf(idx);

      var userChoiceBadge = !userChoice
        ? '<span class="badge badge-warning">Bạn: Chưa chọn</span>'
        : userChoice === q.answer
          ? '<span class="badge badge-success">Bạn: ' + userChoice + " (Đúng)</span>"
          : '<span class="badge badge-danger">Bạn: ' + userChoice + " (Sai)</span>";

      mainHtml =
        '<article class="question-card">' +
        '<div class="question-header">' +
        '<div style="display:flex;gap:0.5rem;align-items:center;flex-wrap:wrap">' +
        '<span class="question-index">Câu ' +
        (idx + 1) +
        " / " +
        questions.length +
        "</span>" +
        '<span class="source-badge">' +
        escapeHtml(sourceLabel(q)) +
        "</span>" +
        userChoiceBadge +
        '<span class="badge badge-neutral">Đáp án: ' +
        q.answer +
        "</span>" +
        "</div>" +
        (ex.flagged[q.id] ? '<span class="badge badge-warning">⚑ Đã đánh dấu</span>' : "") +
        "</div>" +
        '<div class="question-text">' +
        escapeHtml(q.question) +
        "</div>" +
        renderOptionsHtml({
          question: q,
          selectedKey: userChoice,
          reveal: true,
          disabled: true,
          actionAttr: 'data-action="noop"'
        }) +
        renderExplanationHtml(q, userChoice) +
        '<div class="quiz-footer-nav">' +
        '<button type="button" class="btn btn-secondary" data-action="exam-prev"' +
        (pos <= 0 ? " disabled" : "") +
        ">← Câu trước</button>" +
        '<span class="badge badge-neutral">' +
        (ex.reviewFilter === "all"
          ? idx + 1 + " / " + questions.length
          : pos + 1 + " / " + filteredIndices.length + " (câu sai)") +
        "</span>" +
        '<button type="button" class="btn btn-primary" data-action="exam-next"' +
        (pos >= filteredIndices.length - 1 ? " disabled" : "") +
        ">Câu tiếp theo →</button>" +
        "</div>" +
        "</article>";
    }

    var gridHtml = '<div class="nav-grid">';
    questions.forEach(function (item, i) {
      var ans = ex.answers[item.id];
      var cls = ["nav-cell"];
      if (i === ex.currentIndex && filteredIndices.length > 0) cls.push("is-current");
      cls.push(ans === item.answer ? "is-correct" : "is-wrong");
      if (ex.flagged[item.id]) cls.push("is-flagged");
      gridHtml +=
        '<button type="button" class="' +
        cls.join(" ") +
        '" data-action="exam-jump" data-index="' +
        i +
        '" aria-label="Câu ' +
        (i + 1) +
        '">' +
        (i + 1) +
        "</button>";
    });
    gridHtml += "</div>";

    var sidebarHtml =
      '<aside class="quiz-sidebar" aria-label="Xem lại câu hỏi">' +
      '<div class="sidebar-header">' +
      "<strong>Kết quả (" +
      res.correct +
      "/" +
      res.total +
      ")</strong>" +
      '<button type="button" class="btn btn-ghost btn-sm sidebar-close-btn" data-action="close-drawer" aria-label="Đóng">✕</button>' +
      "</div>" +
      gridHtml +
      renderPracticeLegend() +
      "</aside>";

    container.innerHTML =
      heroHtml +
      filterHtml +
      '<div class="quiz-layout"><div class="quiz-main">' +
      mainHtml +
      "</div>" +
      sidebarHtml +
      "</div>";
  }

  function promptSubmitExam() {
    var questions = getExamQuestions();
    var unanswered = 0;
    questions.forEach(function (q) {
      if (!state.exam.answers[q.id]) unanswered += 1;
    });

    var msg =
      unanswered > 0
        ? "Bạn còn " +
          unanswered +
          " câu chưa trả lời. Các câu bỏ trống sẽ tính là sai. Bạn có chắc muốn nộp bài ngay?"
        : "Bạn đã trả lời đầy đủ tất cả câu hỏi. Bạn có chắc muốn nộp bài và xem điểm ngay?";

    openConfirmModal({
      title: "Xác nhận nộp bài thi",
      message: msg,
      okText: "Nộp bài ngay",
      okClass: unanswered > 0 ? "btn-danger" : "btn-primary",
      onConfirm: function () {
        submitExam({ auto: false });
      }
    });
  }

  function navigateExam(delta) {
    var ex = state.exam;
    var questions = getExamQuestions();
    if (questions.length === 0) return;

    if (ex.phase === "active") {
      var next = ex.currentIndex + delta;
      if (next < 0 || next >= questions.length) return;
      ex.currentIndex = next;
      saveState();
      renderExamView();
      return;
    }

    if (ex.phase === "review") {
      var filtered = [];
      questions.forEach(function (q, i) {
        var ans = ex.answers[q.id];
        if (ex.reviewFilter === "all" || !ans || ans !== q.answer) {
          filtered.push(i);
        }
      });
      if (filtered.length === 0) return;
      var pos = filtered.indexOf(ex.currentIndex);
      var nextPos = pos === -1 ? 0 : pos + delta;
      if (nextPos < 0 || nextPos >= filtered.length) return;
      ex.currentIndex = filtered[nextPos];
      saveState();
      renderExamView();
    }
  }

  function toggleExamFlag() {
    if (state.exam.phase !== "active") return;
    var questions = getExamQuestions();
    var q = questions[state.exam.currentIndex];
    if (!q) return;
    if (state.exam.flagged[q.id]) {
      delete state.exam.flagged[q.id];
    } else {
      state.exam.flagged[q.id] = true;
    }
    saveState();
    renderExamView();
  }

  // =========================================================================
  // MODE 4: MISTAKES & STATS (Câu hay sai & Thống kê)
  // =========================================================================
  function renderMistakesView() {
    var container = dom.views.mistakes;
    if (!container) return;

    if (state.mistakesUI.drillActive) {
      renderMistakeDrill(container);
    } else {
      renderMistakesDashboard(container);
    }
    syncDrawerAfterRender();
  }

  function computeGlobalStats() {
    var totalAttempts = 0;
    var totalCorrect = 0;
    var byLesson = {};
    LESSON_KEYS.forEach(function (k) {
      byLesson[k] = { attempts: 0, correct: 0, wrong: 0 };
    });

    Object.keys(state.mistakeStats).forEach(function (qId) {
      var q = QUESTION_MAP[qId];
      var st = state.mistakeStats[qId];
      if (!q || !st) return;
      totalAttempts += st.totalAttempts;
      totalCorrect += st.correctCount;
      byLesson[q.lessonKey].attempts += st.totalAttempts;
      byLesson[q.lessonKey].correct += st.correctCount;
      byLesson[q.lessonKey].wrong += st.wrongCount;
    });

    return {
      totalAttempts: totalAttempts,
      totalCorrect: totalCorrect,
      accuracy: calcPercent(totalCorrect, totalAttempts),
      activeReviewCount: getActiveReviewIds("all").length,
      completedSets: state.exam.history.length + state.random30.history.length,
      byLesson: byLesson
    };
  }

  function renderMistakesDashboard(container) {
    var ui = state.mistakesUI;
    var stats = computeGlobalStats();
    var filteredIds = getActiveReviewIds(ui.filterLesson);

    var kpiHtml =
      '<div class="kpi-grid">' +
      '<div class="kpi-card"><div class="kpi-value">' +
      stats.totalAttempts +
      '</div><div class="kpi-label">Tổng lượt trả lời</div></div>' +
      '<div class="kpi-card"><div class="kpi-value">' +
      stats.accuracy +
      '%</div><div class="kpi-label">Tỷ lệ chính xác chung</div></div>' +
      '<div class="kpi-card"><div class="kpi-value">' +
      stats.activeReviewCount +
      '</div><div class="kpi-label">Câu cần ôn lại</div></div>' +
      '<div class="kpi-card"><div class="kpi-value">' +
      stats.completedSets +
      '</div><div class="kpi-label">Bộ đề đã hoàn thành</div></div>' +
      "</div>";

    var breakdownHtml = '<div class="card" style="margin-bottom:1.25rem">' +
      '<div class="section-header"><h3>Tỷ lệ chính xác theo từng bài</h3></div>' +
      '<div class="lesson-breakdown">';
    DATA.lessons.forEach(function (lesson) {
      var b = stats.byLesson[lesson.key];
      var pct = calcPercent(b.correct, b.attempts);
      breakdownHtml +=
        '<div class="lesson-stat-row">' +
        "<strong>" +
        escapeHtml(lesson.code) +
        ": " +
        escapeHtml(lesson.shortTitle) +
        "</strong>" +
        '<div class="progress-bar"><div class="progress-fill ' +
        (b.attempts > 0 ? progressFillClass(pct) : "is-low") +
        '" style="width:' +
        pct +
        '%"></div></div>' +
        "<span>" +
        (b.attempts > 0 ? b.correct + "/" + b.attempts + " lượt đúng (" + pct + "%)" : "Chưa có dữ liệu") +
        "</span>" +
        "</div>";
    });
    breakdownHtml += "</div></div>";

    var filterPills =
      renderFilterPill("mistake-filter", "all", "Tất cả", ui.filterLesson === "all") +
      DATA.lessons
        .map(function (l) {
          return renderFilterPill("mistake-filter", l.key, l.code, ui.filterLesson === l.key);
        })
        .join("");

    var toolbarHtml =
      '<div class="mistakes-toolbar">' +
      '<div class="filter-bar" style="margin-bottom:0">' +
      filterPills +
      "</div>" +
      '<div style="display:flex;gap:0.5rem;flex-wrap:wrap;align-items:center">' +
      '<button type="button" class="btn btn-primary btn-sm" data-action="start-drill"' +
      (filteredIds.length === 0 ? " disabled" : "") +
      ">Luyện lại ngay (" +
      filteredIds.length +
      " câu)</button>" +
      '<button type="button" class="btn btn-danger btn-sm" data-action="reset-mistakes"' +
      (stats.activeReviewCount === 0 ? " disabled" : "") +
      ">Đặt lại danh sách câu sai</button>" +
      "</div>" +
      "</div>";

    var listHtml = "";
    if (filteredIds.length === 0) {
      listHtml =
        '<div class="card empty-state">' +
        "<p>" +
        (stats.activeReviewCount === 0
          ? "Chưa có câu nào trong danh sách cần ôn lại. Hãy làm bài ở các chế độ trên để hệ thống ghi nhận!"
          : "Không có câu hay sai nào trong bộ lọc bài học này.") +
        "</p>" +
        "</div>";
    } else {
      listHtml = '<div class="mistake-list">';
      filteredIds.forEach(function (qId) {
        var q = QUESTION_MAP[qId];
        var st = state.mistakeStats[qId];
        var expanded = Boolean(ui.expandedIds[qId]);
        var detailHtml = "";
        if (expanded) {
          detailHtml =
            '<div class="mistake-detail">' +
            '<div class="question-text" style="font-size:0.95rem;margin-bottom:0.6rem">' +
            escapeHtml(q.question) +
            "</div>" +
            '<div style="margin-bottom:0.5rem">' +
            '<span class="badge badge-success">Đáp án đúng: ' +
            q.answer +
            "</span> " +
            "<strong>" +
            escapeHtml(q.options[q.answer]) +
            "</strong>" +
            "</div>" +
            '<div class="explanation-box" style="margin-top:0.5rem">' +
            '<div class="explanation-title">Giải thích chi tiết</div>' +
            '<div class="explanation-body">' +
            escapeHtml(q.explanation) +
            "</div>" +
            "</div>" +
            "</div>";
        }

        listHtml +=
          '<div class="mistake-item">' +
          '<div class="mistake-item-head">' +
          '<div style="display:flex;gap:0.45rem;align-items:center;flex-wrap:wrap">' +
          '<span class="source-badge">' +
          escapeHtml(sourceLabel(q)) +
          "</span>" +
          '<span class="badge badge-danger">Sai ' +
          st.wrongCount +
          " lần</span>" +
          '<span class="badge badge-neutral">Đúng ' +
          st.correctCount +
          " lần</span>" +
          "</div>" +
          "</div>" +
          '<div class="mistake-item-q">' +
          escapeHtml(snippetText(q.question, 160)) +
          "</div>" +
          '<div class="mistake-item-actions">' +
          '<button type="button" class="btn btn-secondary btn-sm" data-action="mistake-toggle-detail" data-qid="' +
          escapeHtml(qId) +
          '">' +
          (expanded ? "Ẩn đáp án & Giải thích" : "Xem đáp án & Giải thích") +
          "</button>" +
          '<button type="button" class="btn btn-ghost btn-sm" data-action="mistake-remove-one" data-qid="' +
          escapeHtml(qId) +
          '">Xóa riêng câu này</button>' +
          "</div>" +
          detailHtml +
          "</div>";
      });
      listHtml += "</div>";
    }

    container.innerHTML =
      '<div class="section-header"><h2>Thống kê &amp; Top câu hay làm sai nhất</h2></div>' +
      kpiHtml +
      breakdownHtml +
      toolbarHtml +
      listHtml;
  }

  function renderMistakeDrill(container) {
    var ui = state.mistakesUI;
    var questions = ui.drillIds
      .map(function (id) {
        return QUESTION_MAP[id];
      })
      .filter(Boolean);

    if (questions.length === 0) {
      ui.drillActive = false;
      saveState();
      renderMistakesDashboard(container);
      return;
    }

    var idx = clampIndex(ui.drillIndex, questions.length);
    ui.drillIndex = idx;
    var q = questions[idx];
    var userChoice = ui.drillAnswers[q.id] || null;
    var isAnswered = Boolean(userChoice);
    var st = state.mistakeStats[q.id] || { wrongCount: 0, inReviewList: false };
    var counts = computeFilterCounts(questions, ui.drillAnswers);

    var headerHtml =
      '<div class="drill-header">' +
      '<div class="quiz-stats-inline">' +
      '<span class="badge badge-danger">Luyện câu hay sai</span>' +
      "<span>Đã làm: <strong>" +
      counts.answered +
      "/" +
      counts.all +
      "</strong></span>" +
      "<span>Đúng: <strong>" +
      counts.correct +
      "</strong></span>" +
      "<span>Sai: <strong>" +
      counts.wrong +
      "</strong></span>" +
      "</div>" +
      '<div style="display:flex;gap:0.5rem;flex-wrap:wrap;align-items:center">' +
      '<button type="button" class="btn btn-secondary btn-sm mobile-drawer-toggle" data-action="open-drawer">Danh sách (' +
      counts.answered +
      "/" +
      counts.all +
      ")</button>" +
      '<button type="button" class="btn btn-ghost btn-sm" data-action="exit-drill">← Quay lại bảng thống kê</button>' +
      "</div>" +
      "</div>";

    var optionsBarHtml =
      '<div class="drill-options-bar">' +
      '<label class="checkbox-label">' +
      '<input type="checkbox" id="drill-auto-master"' +
      (ui.autoMasterOnCorrect ? " checked" : "") +
      " />" +
      "<span>Tự động đánh dấu đã thuộc (gỡ khỏi danh sách ôn lại) khi trả lời đúng</span>" +
      "</label>" +
      "</div>";

    var extraNote = "";
    if (isAnswered && userChoice === q.answer && ui.autoMasterOnCorrect && !st.inReviewList) {
      extraNote = "Đã đánh dấu đã thuộc & gỡ khỏi danh sách ôn lại.";
    }

    var mainHtml =
      '<article class="question-card">' +
      '<div class="question-header">' +
      '<div style="display:flex;gap:0.5rem;align-items:center;flex-wrap:wrap">' +
      '<span class="question-index">Câu ' +
      (idx + 1) +
      " / " +
      questions.length +
      "</span>" +
      '<span class="source-badge">' +
      escapeHtml(sourceLabel(q)) +
      "</span>" +
      '<span class="mistake-count-badge">Đã từng sai ' +
      st.wrongCount +
      " lần</span>" +
      "</div>" +
      "</div>" +
      '<div class="question-text">' +
      escapeHtml(q.question) +
      "</div>" +
      renderOptionsHtml({
        question: q,
        selectedKey: userChoice,
        reveal: isAnswered,
        disabled: isAnswered,
        actionAttr: 'data-action="drill-answer"'
      }) +
      (isAnswered ? renderExplanationHtml(q, userChoice, extraNote) : "") +
      '<div class="quiz-footer-nav">' +
      '<button type="button" class="btn btn-secondary" data-action="drill-prev"' +
      (idx <= 0 ? " disabled" : "") +
      ">← Câu trước</button>" +
      '<span class="badge badge-neutral">' +
      (idx + 1) +
      " / " +
      questions.length +
      "</span>" +
      '<button type="button" class="btn btn-primary" data-action="drill-next"' +
      (idx >= questions.length - 1 ? " disabled" : "") +
      ">Câu tiếp theo →</button>" +
      "</div>" +
      "</article>";

    if (counts.answered === counts.all && counts.all > 0) {
      mainHtml =
        '<div class="card score-hero" style="margin-bottom:1rem">' +
        '<div class="score-big">' +
        counts.correct +
        "/" +
        counts.all +
        "</div>" +
        '<div class="score-meta">Hoàn thành lượt luyện lại câu hay sai!</div>' +
        '<div style="margin-top:0.85rem;display:flex;gap:0.5rem;justify-content:center;flex-wrap:wrap">' +
        '<button type="button" class="btn btn-primary btn-sm" data-action="exit-drill">Quay lại bảng thống kê</button>' +
        "</div>" +
        "</div>" +
        mainHtml;
    }

    var gridHtml = '<div class="nav-grid">';
    questions.forEach(function (item, i) {
      var ans = ui.drillAnswers[item.id];
      var cls = ["nav-cell"];
      if (i === idx) cls.push("is-current");
      if (ans) cls.push(ans === item.answer ? "is-correct" : "is-wrong");
      gridHtml +=
        '<button type="button" class="' +
        cls.join(" ") +
        '" data-action="drill-jump" data-index="' +
        i +
        '" aria-label="Câu ' +
        (i + 1) +
        '">' +
        (i + 1) +
        "</button>";
    });
    gridHtml += "</div>";

    var sidebarHtml =
      '<aside class="quiz-sidebar" aria-label="Danh sách luyện tập">' +
      '<div class="sidebar-header">' +
      "<strong>Luyện lại (" +
      counts.answered +
      "/" +
      counts.all +
      ")</strong>" +
      '<button type="button" class="btn btn-ghost btn-sm sidebar-close-btn" data-action="close-drawer" aria-label="Đóng">✕</button>' +
      "</div>" +
      gridHtml +
      renderPracticeLegend() +
      "</aside>";

    container.innerHTML =
      headerHtml +
      optionsBarHtml +
      '<div class="quiz-layout"><div class="quiz-main">' +
      mainHtml +
      "</div>" +
      sidebarHtml +
      "</div>";
  }

  function answerDrillQuestion(option) {
    var ui = state.mistakesUI;
    var qId = ui.drillIds[ui.drillIndex];
    var q = QUESTION_MAP[qId];
    if (!q || ui.drillAnswers[qId]) return;

    ui.drillAnswers[qId] = option;
    var isCorrect = option === q.answer;
    var mastered = recordAnswerStat(qId, isCorrect, {
      autoMaster: ui.autoMasterOnCorrect
    });

    if (mastered) {
      showToast("Đã đánh dấu đã thuộc & gỡ khỏi danh sách ôn lại.", "success");
    }

    saveState();
    updateMistakesBadge();
    renderMistakesView();
  }

  function navigateDrill(delta) {
    var ui = state.mistakesUI;
    var next = ui.drillIndex + delta;
    if (next < 0 || next >= ui.drillIds.length) return;
    ui.drillIndex = next;
    saveState();
    renderMistakesView();
  }

  // Render dispatch
  function renderActiveView() {
    if (state.activeTab === "lessons") renderLessonsView();
    else if (state.activeTab === "random30") renderRandom30View();
    else if (state.activeTab === "exam") renderExamView();
    else if (state.activeTab === "mistakes") renderMistakesView();
  }

  function renderAll() {
    updateHeaderNickname();
    updateNavTabs();
    updateMistakesBadge();
    renderActiveView();
  }

  // Delegated Click Handling
  function handleDelegatedClick(e) {
    var btn = e.target.closest("[data-action]");
    if (!btn) return;

    var action = btn.getAttribute("data-action");
    if (!action || action === "noop") return;

    switch (action) {
      case "open-drawer":
        openDrawer();
        break;
      case "close-drawer":
        closeDrawer();
        break;

      // Lessons
      case "select-lesson": {
        var lessonKey = btn.getAttribute("data-lesson");
        if (LESSON_MAP[lessonKey]) {
          state.lessons.activeLesson = lessonKey;
          stickyQuestionByScope.lessons = null;
          closeDrawer();
          saveState();
          renderLessonsView();
        }
        break;
      }
      case "lesson-filter": {
        var lFilter = btn.getAttribute("data-filter");
        if (["all", "unanswered", "wrong"].indexOf(lFilter) !== -1) {
          var ls = state.lessons[state.lessons.activeLesson];
          ls.filter = lFilter;
          stickyQuestionByScope.lessons = null;
          saveState();
          renderLessonsView();
        }
        break;
      }
      case "lesson-answer": {
        var lOpt = btn.getAttribute("data-option");
        if (LETTERS.indexOf(lOpt) !== -1) answerLessonQuestion(lOpt);
        break;
      }
      case "lesson-prev":
        navigateLesson(-1);
        break;
      case "lesson-next":
        navigateLesson(1);
        break;
      case "lesson-jump": {
        var lIdx = parseInt(btn.getAttribute("data-index"), 10);
        var lState = state.lessons[state.lessons.activeLesson];
        var lQs = getActiveLessonQuestions();
        if (!isNaN(lIdx) && lIdx >= 0 && lIdx < lQs.length) {
          lState.currentIndex = lIdx;
          if (lState.filter !== "all") {
            lState.filter = "all";
          }
          stickyQuestionByScope.lessons = null;
          closeDrawer();
          saveState();
          renderLessonsView();
        }
        break;
      }
      case "reset-lesson": {
        var curKey = state.lessons.activeLesson;
        var meta = LESSON_MAP[curKey];
        openConfirmModal({
          title: "Làm lại " + meta.code,
          message:
            "Thao tác này sẽ xóa toàn bộ câu trả lời hiện tại của " +
            meta.code +
            " để bạn làm lại từ đầu. Thống kê câu hay sai vẫn được giữ nguyên.",
          okText: "Làm lại bài này",
          okClass: "btn-danger",
          onConfirm: function () {
            state.lessons[curKey] = {
              answers: {},
              currentIndex: 0,
              filter: "all"
            };
            stickyQuestionByScope.lessons = null;
            saveState();
            renderLessonsView();
            showToast("Đã đặt lại " + meta.code + ".", "info");
          }
        });
        break;
      }

      // Random 30
      case "new-random30": {
        var rQs = getRandom30Questions();
        var rCounts = computeFilterCounts(rQs, state.random30.answers);
        var doGenerate = function () {
          createNewRandom30();
          saveState();
          renderRandom30View();
          showToast("Đã tạo bộ 30 câu ngẫu nhiên mới (10 câu/bài).", "success");
        };
        if (rCounts.answered > 0 && rCounts.answered < rCounts.all) {
          openConfirmModal({
            title: "Tạo bộ 30 câu mới?",
            message:
              "Bạn đã làm " +
              rCounts.answered +
              "/" +
              rCounts.all +
              " câu trong bộ hiện tại. Tạo bộ mới sẽ thay thế bộ câu này (thống kê câu hay sai vẫn được lưu).",
            okText: "Tạo bộ mới",
            okClass: "btn-primary",
            onConfirm: doGenerate
          });
        } else {
          doGenerate();
        }
        break;
      }
      case "rand-filter": {
        var rFilter = btn.getAttribute("data-filter");
        if (["all", "unanswered", "wrong"].indexOf(rFilter) !== -1) {
          state.random30.filter = rFilter;
          stickyQuestionByScope.random30 = null;
          saveState();
          renderRandom30View();
        }
        break;
      }
      case "rand-answer": {
        var rOpt = btn.getAttribute("data-option");
        if (LETTERS.indexOf(rOpt) !== -1) answerRandom30Question(rOpt);
        break;
      }
      case "rand-prev":
        navigateRandom30(-1);
        break;
      case "rand-next":
        navigateRandom30(1);
        break;
      case "rand-jump": {
        var rIdx = parseInt(btn.getAttribute("data-index"), 10);
        if (!isNaN(rIdx) && rIdx >= 0 && rIdx < state.random30.questionIds.length) {
          state.random30.currentIndex = rIdx;
          if (state.random30.filter !== "all") {
            state.random30.filter = "all";
          }
          stickyQuestionByScope.random30 = null;
          closeDrawer();
          saveState();
          renderRandom30View();
        }
        break;
      }

      // Exam
      case "exam-set-count": {
        var cnt = parseInt(btn.getAttribute("data-count"), 10);
        if (EXAM_PRESETS[cnt]) {
          state.exam.config.count = cnt;
          state.exam.config.durationSec = EXAM_PRESETS[cnt].durationSec;
          saveState();
          renderExamView();
        }
        break;
      }
      case "exam-start":
        startNewExam();
        break;
      case "exam-answer": {
        if (state.exam.phase !== "active") return;
        var eOpt = btn.getAttribute("data-option");
        var eQs = getExamQuestions();
        var eq = eQs[state.exam.currentIndex];
        if (eq && LETTERS.indexOf(eOpt) !== -1) {
          state.exam.answers[eq.id] = eOpt;
          saveState();
          renderExamView();
        }
        break;
      }
      case "exam-toggle-flag":
        toggleExamFlag();
        break;
      case "exam-prev":
        navigateExam(-1);
        break;
      case "exam-next":
        navigateExam(1);
        break;
      case "exam-jump": {
        var eIdx = parseInt(btn.getAttribute("data-index"), 10);
        if (!isNaN(eIdx) && eIdx >= 0 && eIdx < state.exam.questionIds.length) {
          state.exam.currentIndex = eIdx;
          if (state.exam.phase === "review" && state.exam.reviewFilter !== "all") {
            state.exam.reviewFilter = "all";
          }
          closeDrawer();
          saveState();
          renderExamView();
        }
        break;
      }
      case "exam-submit-prompt":
        promptSubmitExam();
        break;
      case "exam-review-filter": {
        var revFilter = btn.getAttribute("data-filter");
        state.exam.reviewFilter = revFilter === "wrong" ? "wrong" : "all";
        saveState();
        renderExamView();
        break;
      }
      case "exam-new": {
        stopExamTimer();
        state.exam.phase = "setup";
        state.exam.questionIds = [];
        state.exam.answers = {};
        state.exam.flagged = {};
        state.exam.currentIndex = 0;
        state.exam.reviewFilter = "all";
        state.exam.startedAt = null;
        state.exam.endsAt = null;
        state.exam.submittedAt = null;
        state.exam.graded = false;
        state.exam.lastResult = null;
        saveState();
        renderExamView();
        break;
      }

      // Mistakes & Drill
      case "mistake-filter": {
        var mf = btn.getAttribute("data-filter");
        if (mf === "all" || LESSON_MAP[mf]) {
          state.mistakesUI.filterLesson = mf;
          saveState();
          renderMistakesView();
        }
        break;
      }
      case "mistake-toggle-detail": {
        var detailQid = btn.getAttribute("data-qid");
        if (detailQid && QUESTION_MAP[detailQid]) {
          if (state.mistakesUI.expandedIds[detailQid]) {
            delete state.mistakesUI.expandedIds[detailQid];
          } else {
            state.mistakesUI.expandedIds[detailQid] = true;
          }
          saveState();
          renderMistakesView();
        }
        break;
      }
      case "mistake-remove-one": {
        var remQid = btn.getAttribute("data-qid");
        if (remQid && state.mistakeStats[remQid]) {
          state.mistakeStats[remQid].inReviewList = false;
          delete state.mistakesUI.expandedIds[remQid];
          saveState();
          updateMistakesBadge();
          renderMistakesView();
          showToast("Đã gỡ câu hỏi khỏi danh sách cần ôn lại.", "info");
        }
        break;
      }
      case "reset-mistakes":
        openConfirmModal({
          title: "Đặt lại danh sách câu sai",
          message:
            "Thao tác này sẽ gỡ tất cả câu khỏi danh sách cần ôn lại (inReviewList = false). Tổng số lượt trả lời và tỷ lệ chính xác lịch sử vẫn được giữ nguyên.",
          okText: "Đặt lại danh sách",
          okClass: "btn-danger",
          onConfirm: function () {
            Object.keys(state.mistakeStats).forEach(function (qId) {
              state.mistakeStats[qId].inReviewList = false;
            });
            state.mistakesUI.expandedIds = {};
            saveState();
            updateMistakesBadge();
            renderMistakesView();
            showToast("Đã đặt lại danh sách câu cần ôn lại.", "info");
          }
        });
        break;
      case "start-drill": {
        var ids = getActiveReviewIds(state.mistakesUI.filterLesson);
        if (ids.length === 0) return;
        state.mistakesUI.drillActive = true;
        state.mistakesUI.drillIds = ids;
        state.mistakesUI.drillAnswers = {};
        state.mistakesUI.drillIndex = 0;
        saveState();
        renderMistakesView();
        break;
      }
      case "exit-drill":
        state.mistakesUI.drillActive = false;
        closeDrawer();
        saveState();
        renderMistakesView();
        break;
      case "drill-answer": {
        var dOpt = btn.getAttribute("data-option");
        if (LETTERS.indexOf(dOpt) !== -1) answerDrillQuestion(dOpt);
        break;
      }
      case "drill-prev":
        navigateDrill(-1);
        break;
      case "drill-next":
        navigateDrill(1);
        break;
      case "drill-jump": {
        var dIdx = parseInt(btn.getAttribute("data-index"), 10);
        if (!isNaN(dIdx) && dIdx >= 0 && dIdx < state.mistakesUI.drillIds.length) {
          state.mistakesUI.drillIndex = dIdx;
          closeDrawer();
          saveState();
          renderMistakesView();
        }
        break;
      }
      default:
        break;
    }
  }

  function handleDelegatedChange(e) {
    var target = e.target;
    if (!target) return;

    if (target.id === "exam-timed-toggle") {
      state.exam.config.timed = Boolean(target.checked);
      saveState();
      return;
    }
    if (target.id === "drill-auto-master") {
      state.mistakesUI.autoMasterOnCorrect = Boolean(target.checked);
      saveState();
      return;
    }
  }

  // Global Keyboard Shortcuts
  function handleGlobalKeydown(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    var key = e.key;

    // Escape closes top-most dismissible overlay
    if (key === "Escape") {
      if (isModalOpen(dom.confirmModal)) {
        e.preventDefault();
        closeConfirmModal();
        return;
      }
      if (isModalOpen(dom.shortcutsModal)) {
        e.preventDefault();
        closeShortcutsModal();
        return;
      }
      if (isModalOpen(dom.nicknameModal)) {
        if (nicknameModalMode === "rename" && state.nickname) {
          e.preventDefault();
          closeNicknameModal();
        }
        return;
      }
      if (isDrawerOpen) {
        e.preventDefault();
        closeDrawer();
        return;
      }
      return;
    }

    // Strict input safety
    var target = e.target;
    if (
      target &&
      target.closest &&
      target.closest('input, textarea, select, [contenteditable="true"]')
    ) {
      return;
    }

    // Do not run shortcuts while nickname or confirm modal is open
    if (isModalOpen(dom.nicknameModal) || isModalOpen(dom.confirmModal)) {
      return;
    }

    // Toggle shortcuts modal with ?
    if (key === "?") {
      e.preventDefault();
      toggleShortcutsModal();
      return;
    }

    if (isModalOpen(dom.shortcutsModal)) {
      return;
    }

    // Map option key (A-D / 1-4)
    var optionMap = {
      a: "A",
      A: "A",
      "1": "A",
      b: "B",
      B: "B",
      "2": "B",
      c: "C",
      C: "C",
      "3": "C",
      d: "D",
      D: "D",
      "4": "D"
    };

    var tab = state.activeTab;

    // F toggles flag in Exam Active mode
    if (key === "f" || key === "F") {
      if (tab === "exam" && state.exam.phase === "active") {
        e.preventDefault();
        toggleExamFlag();
      }
      return;
    }

    // Option shortcuts
    if (optionMap[key]) {
      var letter = optionMap[key];
      if (tab === "lessons") {
        var lQs = getActiveLessonQuestions();
        var lState = state.lessons[state.lessons.activeLesson];
        var lq = lQs[lState.currentIndex];
        if (lq && !lState.answers[lq.id]) {
          e.preventDefault();
          answerLessonQuestion(letter);
        }
      } else if (tab === "random30") {
        var rQs = getRandom30Questions();
        var rq = rQs[state.random30.currentIndex];
        if (rq && !state.random30.answers[rq.id]) {
          e.preventDefault();
          answerRandom30Question(letter);
        }
      } else if (tab === "exam" && state.exam.phase === "active") {
        var eQs = getExamQuestions();
        var eq = eQs[state.exam.currentIndex];
        if (eq) {
          e.preventDefault();
          state.exam.answers[eq.id] = letter;
          saveState();
          renderExamView();
        }
      } else if (tab === "mistakes" && state.mistakesUI.drillActive) {
        var dQid = state.mistakesUI.drillIds[state.mistakesUI.drillIndex];
        if (dQid && !state.mistakesUI.drillAnswers[dQid]) {
          e.preventDefault();
          answerDrillQuestion(letter);
        }
      }
      return;
    }

    // Prev / Next arrows
    if (key === "ArrowLeft" || key === "ArrowRight") {
      var delta = key === "ArrowLeft" ? -1 : 1;
      if (tab === "lessons") {
        e.preventDefault();
        navigateLesson(delta);
      } else if (tab === "random30") {
        e.preventDefault();
        navigateRandom30(delta);
      } else if (tab === "exam" && (state.exam.phase === "active" || state.exam.phase === "review")) {
        e.preventDefault();
        navigateExam(delta);
      } else if (tab === "mistakes" && state.mistakesUI.drillActive) {
        e.preventDefault();
        navigateDrill(delta);
      }
      return;
    }

    // Enter / Space advance
    if (key === "Enter" || key === " ") {
      // Allow native click on focused non-option buttons (nav tabs, submit, reset, modals, etc.)
      if (target && target.closest) {
        var focusedBtn = target.closest("button, a");
        if (focusedBtn && !focusedBtn.classList.contains("option-btn")) {
          return;
        }
      }

      if (tab === "lessons") {
        var ls2 = state.lessons[state.lessons.activeLesson];
        var lq2 = getActiveLessonQuestions()[ls2.currentIndex];
        if (lq2 && ls2.answers[lq2.id]) {
          e.preventDefault();
          navigateLesson(1);
        }
      } else if (tab === "random30") {
        var rq2 = getRandom30Questions()[state.random30.currentIndex];
        if (rq2 && state.random30.answers[rq2.id]) {
          e.preventDefault();
          navigateRandom30(1);
        }
      } else if (tab === "exam" && (state.exam.phase === "active" || state.exam.phase === "review")) {
        e.preventDefault();
        navigateExam(1);
      } else if (tab === "mistakes" && state.mistakesUI.drillActive) {
        var dq2 = state.mistakesUI.drillIds[state.mistakesUI.drillIndex];
        if (dq2 && state.mistakesUI.drillAnswers[dq2]) {
          e.preventDefault();
          navigateDrill(1);
        }
      }
    }
  }

  // Initialization
  function bindStaticEvents() {
    if (dom.btnThemeToggle) {
      dom.btnThemeToggle.addEventListener("click", toggleTheme);
    }
    if (dom.btnShortcuts) {
      dom.btnShortcuts.addEventListener("click", openShortcutsModal);
    }
    if (dom.btnShortcutsClose) {
      dom.btnShortcutsClose.addEventListener("click", closeShortcutsModal);
    }
    if (dom.shortcutsModal) {
      dom.shortcutsModal.addEventListener("click", function (e) {
        if (e.target === dom.shortcutsModal) closeShortcutsModal();
      });
    }

    if (dom.btnChangeName) {
      dom.btnChangeName.addEventListener("click", function () {
        openNicknameModal("rename");
      });
    }
    if (dom.btnNicknameCancel) {
      dom.btnNicknameCancel.addEventListener("click", closeNicknameModal);
    }
    if (dom.nicknameModal) {
      dom.nicknameModal.addEventListener("click", function (e) {
        if (e.target === dom.nicknameModal && nicknameModalMode === "rename" && state.nickname) {
          closeNicknameModal();
        }
      });
    }
    if (dom.nicknameForm) {
      dom.nicknameForm.addEventListener("submit", handleNicknameSubmit);
    }
    if (dom.btnResetBack) {
      dom.btnResetBack.addEventListener("click", function () {
        dom.nicknameResetConfirm.classList.add("hidden");
        dom.nicknameForm.classList.remove("hidden");
        dom.nicknameInput.focus();
      });
    }
    if (dom.btnResetConfirm) {
      dom.btnResetConfirm.addEventListener("click", handleResetConfirm);
    }

    if (dom.btnConfirmCancel) {
      dom.btnConfirmCancel.addEventListener("click", closeConfirmModal);
    }
    if (dom.btnConfirmOk) {
      dom.btnConfirmOk.addEventListener("click", function () {
        var cb = confirmCallback;
        closeConfirmModal();
        if (cb) cb();
      });
    }
    if (dom.confirmModal) {
      dom.confirmModal.addEventListener("click", function (e) {
        if (e.target === dom.confirmModal) closeConfirmModal();
      });
    }

    dom.navTabs.forEach(function (tabBtn) {
      tabBtn.addEventListener("click", function () {
        var tab = tabBtn.getAttribute("data-tab");
        if (tab) switchTab(tab);
      });
    });

    if (dom.drawerBackdrop) {
      dom.drawerBackdrop.addEventListener("click", closeDrawer);
    }

    Object.keys(dom.views).forEach(function (key) {
      if (dom.views[key]) {
        dom.views[key].addEventListener("click", handleDelegatedClick);
        dom.views[key].addEventListener("change", handleDelegatedChange);
      }
    });

    document.addEventListener("keydown", handleGlobalKeydown);
  }

  function init() {
    cacheDom();
    applyTheme(getInitialTheme());
    state = loadState();

    // Auto-generate random30 if user starts on that tab with empty set
    if (state.activeTab === "random30" && state.random30.questionIds.length !== 30) {
      createNewRandom30();
      saveState();
    }

    bindStaticEvents();
    renderAll();

    // Resume exam timer if an exam is in progress (auto-submits if expired)
    if (state.exam.phase === "active") {
      startExamTimer();
    }

    // Require nickname on first visit
    if (!state.nickname) {
      openNicknameModal("welcome");
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
