(function () {
  /* =========================================================
   ONE-BLOCK PATCH: ENGINE ROUTER (Frontend)
   목표: 백엔드 EngineRouter와 동일한 인터페이스 제공
   ========================================================= */

  // ✅ 유저ID 공급원 통일 (세션 패치가 있으면 그걸 우선)
  function getUserIdSafe() {
    // 1) msSession에서 userId 가져오기 (세션 우선)
    if (window.msSession?.getUserId) {
      const sessionId = window.msSession.getUserId();
      if (sessionId) return sessionId;
    }

    // 2) appState에서 userId 가져오기
    if (window.appState?.userId) {
      return window.appState.userId;
    }

    // 3) localStorage 폴백 (프로젝트 내 키 혼재 대비: 여러 키 검사)
    try {
      const candidates = ['ms_userId', 'userId', 'mindstory_userId'];
      for (const k of candidates) {
        const v = localStorage.getItem(k);
        if (v) return v;
      }
    } catch (e) {}

    // 4) 비로그인 기본값: "anonymous" 금지(데이터 섞임 방지)
    // 브라우저 단위로 고정되는 익명 ID 생성
    try {
      const key = 'ms_anon_userId';
      let anon = localStorage.getItem(key);
      if (!anon) {
        anon = 'ms_anon_' + Math.random().toString(36).slice(2) + '_' + Date.now();
        localStorage.setItem(key, anon);
      }
      return anon;
    } catch (e) {}

    // 최후의 fallback
    return 'ms_anon_fallback';
  }

  class EngineRouter {
    constructor() {}

    async run(req) {
      if (!req?.kind || !req?.text) {
        return {
          ok: false,
          error: { message: 'Invalid engine request' }
        };
      }

      // ✅ userId 자동 첨부 (없으면 getUserIdSafe로 획득)
      // (중요) 원본 options 오염 방지: 복사본 사용
      const options = { ...(req.options || {}) };
      if (!options.userId) options.userId = getUserIdSafe();

      console.log('[EngineRouter] Running engine:', req.kind, {
        textLength: req.text?.length,
        mode: req.mode,
        viewType: req.viewType,
        userId: options.userId
      });

      // ✅ mode, viewType, options를 명시적으로 분리하여 전달
      return window.callEngineAPI(req.kind, req.text, {
        mode: req.mode || options.mode,
        viewType: req.viewType || options.viewType,
        userId: options.userId
      });
    }

    // ✅ mode는 서버가 "항상 3레벨 생성"이면 사실상 렌더 선택용.
    // 여기서는 options에 유지하되, 프론트는 재호출 없이 탭 전환이 원칙.
    async runSummary(text, mode, options) {
      return this.run({ kind: 'summary', text, options: { ...(options || {}), mode: mode || 'standard' } });
    }

    async runConcept(text, options) {
      return this.run({ kind: 'concept', text, options: options || {} });
    }

    async runExam(text, options) {
      return this.run({ kind: 'exam', text, options: options || {} });
    }

    async runMultiple(text, engines) {
      const out = [];
      for (const kind of engines) {
        if (kind === 'summary') out.push({ kind, result: await this.runSummary(text, 'standard') });
        else if (kind === 'concept') out.push({ kind, result: await this.runConcept(text) });
        else if (kind === 'exam') out.push({ kind, result: await this.runExam(text) });
        else out.push({ kind, result: { ok: false, error: { message: 'Unknown engine kind' } } });
      }
      return out;
    }

    async runParallel(text, engines) {
      const tasks = engines.map((kind) => {
        if (kind === 'summary') return Promise.resolve(this.runSummary(text, 'standard')).then((r) => ({ kind, result: r }));
        if (kind === 'concept') return Promise.resolve(this.runConcept(text)).then((r) => ({ kind, result: r }));
        if (kind === 'exam') return Promise.resolve(this.runExam(text)).then((r) => ({ kind, result: r }));
        return Promise.resolve({ kind, result: { ok: false, error: { message: 'Unknown engine kind' } } });
      });
      return Promise.all(tasks);
    }
  }

  window.engineRouter = new EngineRouter();
  console.log('[ENGINE-ROUTER] Loaded - window.engineRouter available');
})();
