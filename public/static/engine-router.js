/* =========================================================
   ONE-BLOCK PATCH: ENGINE ROUTER (Frontend)
   목표: 백엔드 EngineRouter와 동일한 인터페이스 제공
   ========================================================= */
(function() {
  if (window.__ENGINE_ROUTER__) return;
  window.__ENGINE_ROUTER__ = true;

  /**
   * EngineRouter 클래스 (Frontend)
   * - 요약/개념/평가 엔진을 동일한 호출 방식으로 연결
   * - callEngineAPI를 래핑하여 편의 메서드 제공
   */
  class EngineRouter {
    constructor() {
      if (!window.callEngineAPI) {
        console.error('[EngineRouter] callEngineAPI not found');
      }
    }

    /**
     * 엔진 실행
     * @param {object} req - EngineRequest { kind, text, mode?, viewType?, options? }
     * @returns {Promise<object>} - EngineResponse
     */
    async run(req) {
      if (!window.callEngineAPI) {
        return {
          ok: false,
          error: {
            code: 'ENGINE_API_NOT_AVAILABLE',
            message: 'callEngineAPI가 로드되지 않았습니다'
          }
        };
      }

      console.log('[EngineRouter] Running engine:', req.kind, {
        textLength: req.text?.length,
        mode: req.mode,
        viewType: req.viewType
      });

      const startTime = Date.now();

      try {
        const response = await window.callEngineAPI(req.kind, req.text, {
          mode: req.mode,
          viewType: req.viewType,
          ...req.options
        });

        const elapsedMs = Date.now() - startTime;

        console.log('[EngineRouter] Engine response:', {
          ok: response.ok,
          elapsedMs,
          cached: response.meta?.cached,
          mock: response.meta?.mock
        });

        return response;
      } catch (error) {
        console.error('[EngineRouter] Engine error:', error);

        return {
          ok: false,
          error: {
            code: 'ENGINE_EXECUTION_ERROR',
            message: error instanceof Error ? error.message : '알 수 없는 오류'
          },
          meta: {
            elapsedMs: Date.now() - startTime
          }
        };
      }
    }

    /**
     * Summary 엔진 실행
     * @param {string} text - 입력 텍스트
     * @param {string} mode - 요약 모드 ('simple' | 'standard' | 'detail')
     * @returns {Promise<object>}
     */
    async runSummary(text, mode = 'standard') {
      return this.run({
        kind: 'summary',
        text,
        mode,
        options: {}
      });
    }

    /**
     * Concept 엔진 실행
     * @param {string} text - 입력 텍스트
     * @returns {Promise<object>}
     */
    async runConcept(text) {
      return this.run({
        kind: 'concept',
        text,
        options: {}
      });
    }

    /**
     * Exam 엔진 실행
     * @param {string} text - 입력 텍스트
     * @returns {Promise<object>}
     */
    async runExam(text) {
      return this.run({
        kind: 'exam',
        text,
        options: {}
      });
    }

    /**
     * 여러 엔진 순차 실행
     * @param {string} text - 입력 텍스트
     * @param {string[]} engines - 엔진 종류 배열 ['summary', 'concept', 'exam']
     * @returns {Promise<object[]>} - 각 엔진의 응답 배열
     */
    async runMultiple(text, engines) {
      console.log('[EngineRouter] Running multiple engines:', engines);
      
      const results = [];
      for (const kind of engines) {
        const result = await this.run({ kind, text, options: {} });
        results.push({ kind, result });
      }
      
      return results;
    }

    /**
     * 여러 엔진 병렬 실행
     * @param {string} text - 입력 텍스트
     * @param {string[]} engines - 엔진 종류 배열
     * @returns {Promise<object[]>} - 각 엔진의 응답 배열
     */
    async runParallel(text, engines) {
      console.log('[EngineRouter] Running parallel engines:', engines);
      
      const promises = engines.map(kind => 
        this.run({ kind, text, options: {} })
          .then(result => ({ kind, result }))
      );
      
      return Promise.all(promises);
    }
  }

  // 전역 인스턴스 생성
  window.engineRouter = new EngineRouter();
  
  console.log('[ENGINE-ROUTER] Loaded - window.engineRouter available');
  console.log('[ENGINE-ROUTER] Available methods:');
  console.log('  - engineRouter.run(req)');
  console.log('  - engineRouter.runSummary(text, mode?)');
  console.log('  - engineRouter.runConcept(text)');
  console.log('  - engineRouter.runExam(text)');
  console.log('  - engineRouter.runMultiple(text, engines[])');
  console.log('  - engineRouter.runParallel(text, engines[])');
})();
