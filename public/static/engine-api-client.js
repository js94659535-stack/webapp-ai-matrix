/* =========================================================
   ONE-BLOCK PATCH: ENGINE API CLIENT
   목표: summary/concept/exam 엔진을 통합 호출
   ========================================================= */
(function() {
  if (window.__ENGINE_API_CLIENT__) return;
  window.__ENGINE_API_CLIENT__ = true;

  /**
   * 통합 엔진 API 클라이언트
   * @param {string} kind - 엔진 종류 ('summary' | 'concept' | 'exam')
   * @param {string} text - 입력 텍스트
   * @param {object} options - 추가 옵션 { mode, viewType, userId, ... }
   * @returns {Promise<object>} - EngineResponse
   */
  window.callEngineAPI = async function(kind, text, options = {}) {
    const startTime = Date.now();
    
    // ✅ ONE-CHUNK PATCH: 표준화
    const mode = options.mode || options.level || 'standard';
    const viewType = options.viewType || options.displayMode || 'narrative';
    const userId = options.userId || options.options?.userId;
    
    console.log(`[ENGINE-API] Calling ${kind} engine...`, {
      textLength: text.length,
      mode,
      viewType,
      options
    });

    try {
      const response = await fetch('/api/engine', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          kind,
          text,
          mode,
          viewType,
          options: {
            userId,
            ...(options.options || {})
          }
        })
      });

      const data = await response.json();
      const elapsedMs = Date.now() - startTime;

      if (!response.ok) {
        console.error(`[ENGINE-API] ${kind} engine failed:`, data.error);
        return {
          ok: false,
          error: data.error,
          meta: {
            ...data.meta,
            elapsedMs
          }
        };
      }

      console.log(`[ENGINE-API] ${kind} engine success:`, {
        elapsedMs,
        cached: data.meta?.cached,
        mock: data.meta?.mock
      });

      return {
        ok: true,
        data: data.data,
        meta: {
          ...data.meta,
          elapsedMs
        }
      };

    } catch (error) {
      console.error(`[ENGINE-API] ${kind} engine exception:`, error);
      return {
        ok: false,
        error: {
          code: 'NETWORK_ERROR',
          message: error instanceof Error ? error.message : '네트워크 오류'
        },
        meta: {
          elapsedMs: Date.now() - startTime
        }
      };
    }
  };

  /**
   * Summary 엔진 전용 래퍼 (기존 코드 호환)
   * @param {string} text - 입력 텍스트
   * @returns {Promise<object>}
   */
  window.callSummaryEngine = async function(text) {
    return await window.callEngineAPI('summary', text, {});
  };

  /**
   * Concept 엔진 전용 래퍼
   * @param {string} text - 입력 텍스트
   * @returns {Promise<object>}
   */
  window.callConceptEngine = async function(text) {
    return await window.callEngineAPI('concept', text, {});
  };

  /**
   * Exam 엔진 전용 래퍼
   * @param {string} text - 입력 텍스트
   * @returns {Promise<object>}
   */
  window.callExamEngine = async function(text) {
    return await window.callEngineAPI('exam', text, {});
  };

  console.log('[ENGINE-API-CLIENT] Loaded - callEngineAPI / callSummaryEngine / callConceptEngine / callExamEngine');
})();
