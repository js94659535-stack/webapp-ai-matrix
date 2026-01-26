(function () {
  /* =========================================================
   ONE-BLOCK PATCH: ENGINE ROUTER (Frontend)
   목표: 백엔드 EngineRouter와 동일한 인터페이스 제공
   ========================================================= */

  // ✅ 유저ID 공급원 통일 (세션 패치가 있으면 그걸 우선)
  function getUserIdSafe() {
    try {
      if (window.msSession && typeof window.msSession.getUserId === 'function') {
        return window.msSession.getUserId();
      }
    } catch (e) {}
    try {
      if (window.appState && window.appState.userId) return window.appState.userId;
    } catch (e) {}
    // fallback: localStorage
    try {
      return localStorage.getItem('ms_userId') || '';
    } catch (e) {}
    return '';
  }

  class EngineRouter {
    constructor() {}

    async run(req) {
      // req: { kind, text, options }
      const options = req.options || {};
      // ✅ userId 자동 첨부 (호출자에서 안 넣어도 안전)
      if (!options.userId) options.userId = getUserIdSafe();
      return window.callEngineAPI(req.kind, req.text, options);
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
