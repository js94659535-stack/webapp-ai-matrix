/* =========================================================
   STT MANAGER COMPAT LAYER (V1)
   목적:
   - app.js가 기대하는 window.sttManager API를 제공
   - 기존 STTManagerV2(window.STTManagerV2 또는 window.STTManager 등)와 연결
   - isSupported is not a function 오류를 완전히 제거
   ========================================================= */
(function () {
  if (window.__STT_MANAGER_COMPAT__) return;
  window.__STT_MANAGER_COMPAT__ = true;

  function pickNative() {
    return (
      window.sttManager ||
      window.STTManagerV2 ||
      window.STTManager ||
      window.__STT_MANAGER__ ||
      null
    );
  }

  function bool(v) { return !!v; }

  function detectSupport() {
    // 가장 보수적으로 WebSpeech 지원 체크
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    return !!SR;
  }

  // app.js 호환용 facade
  const facade = {
    // ✅ app.js에서 window.sttManager.isSupported()를 호출해도 안전
    isSupported() {
      const native = pickNative();
      // native에 함수가 있으면 우선
      if (native && typeof native.isSupported === 'function') {
        try { return bool(native.isSupported()); } catch (e) { return detectSupport(); }
      }
      // native에 boolean이 있으면 흡수
      if (native && typeof native.isSupported === 'boolean') return bool(native.isSupported);
      if (native && typeof native.supported === 'boolean') return bool(native.supported);
      return detectSupport();
    },

    // 아래는 있으면 연결, 없으면 no-op (절대 크래시 금지)
    async start() {
      const native = pickNative();
      if (native && typeof native.start === 'function') return native.start();
      if (native && typeof native.toggle === 'function') return native.toggle(true);
      return false;
    },
    async stop() {
      const native = pickNative();
      if (native && typeof native.stop === 'function') return native.stop();
      if (native && typeof native.toggle === 'function') return native.toggle(false);
      return false;
    },
    async toggle(force) {
      const native = pickNative();
      if (native && typeof native.toggle === 'function') return native.toggle(force);
      // fallback
      if (force === true) return facade.start();
      if (force === false) return facade.stop();
      return facade.start();
    },

    connectInputCore(core) {
      const native = pickNative();
      if (native && typeof native.connectInputCore === 'function') return native.connectInputCore(core);
      if (native && typeof native.setInputCore === 'function') return native.setInputCore(core);
      return null;
    },
  };

  // ✅ window.sttManager가 없거나, 있어도 isSupported가 함수가 아니면 교체/보강
  const existing = window.sttManager;
  if (!existing) {
    window.sttManager = facade;
  } else {
    // 기존 객체를 살리되, 누락된 것만 보강
    if (typeof existing.isSupported !== 'function') existing.isSupported = facade.isSupported;
    if (typeof existing.start !== 'function') existing.start = facade.start;
    if (typeof existing.stop !== 'function') existing.stop = facade.stop;
    if (typeof existing.toggle !== 'function') existing.toggle = facade.toggle;
    if (typeof existing.connectInputCore !== 'function') existing.connectInputCore = facade.connectInputCore;
  }

  console.log('[STT-COMPAT] ✅ loaded: window.sttManager.isSupported() safe');
})();
