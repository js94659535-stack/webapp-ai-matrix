/* =========================================================
   ONE-BLOCK PATCH: SUMMARY PIPELINE
   목표: 요약 실행을 단일 파이프라인으로 통합
   ========================================================= */
(function() {
  if (window.__SUMMARY_PIPELINE__) return;
  window.__SUMMARY_PIPELINE__ = true;

  /**
   * SummaryPipeline 클래스
   * - 요약 실행을 단일 진입점으로 통합
   * - 캐시 기반 렌더링 지원
   * - EngineRouter 통합
   */
  class SummaryPipeline {
    constructor() {
      this.cache = null;
      this.state = 'idle'; // 'idle' | 'running' | 'success' | 'error'
      this.lastError = null;
    }

    /**
     * 요약 실행 (한 번만)
     * @returns {Promise<{ok: boolean, data?: any, error?: any}>}
     */
    async runSummaryOnce() {
      if (this.state === 'running') {
        console.warn('[SummaryPipeline] Already running, returning cache');
        return this.cache || { ok: false, error: { message: 'Pipeline is running' } };
      }

      this.state = 'running';
      this.lastError = null;

      try {
        console.log('[SummaryPipeline] Starting summary pipeline...');

        // 1) 텍스트 가져오기
        const text = this._getInputText();
        if (!text || !text.trim()) {
          throw new Error('EMPTY_INPUT: 텍스트를 입력해주세요');
        }

        console.log('[SummaryPipeline] Input text length:', text.length);

        // 2) EngineRouter를 통한 summary 엔진 호출
        if (!window.engineRouter) {
          throw new Error('ENGINE_ROUTER_MISSING: engineRouter가 로드되지 않았습니다');
        }

        const response = await window.engineRouter.runSummary(text, 'standard', {
          // userId는 EngineRouter.run()에서 자동 주입됨
        });

        console.log('[SummaryPipeline] Response:', {
          ok: response.ok,
          hasData: !!response.data,
          error: response.error
        });

        if (!response.ok) {
          throw new Error(response.error?.message || 'Summary engine failed');
        }

        if (!response.data) {
          throw new Error('MATRIX_NULL: 응답 데이터가 없습니다');
        }

        // 3) 캐시 저장
        this.cache = {
          ok: true,
          data: response.data,
          meta: response.meta || {},
          timestamp: Date.now()
        };

        this.state = 'success';
        console.log('[SummaryPipeline] ✅ Summary pipeline complete');

        return this.cache;

      } catch (error) {
        console.error('[SummaryPipeline] ❌ Pipeline error:', error);
        
        this.lastError = error;
        this.state = 'error';

        const errorResult = {
          ok: false,
          error: {
            code: error.code || 'PIPELINE_ERROR',
            message: error.message || '알 수 없는 오류'
          }
        };

        this.cache = errorResult;
        return errorResult;

      } finally {
        // state는 success/error로 이미 설정됨
      }
    }

    /**
     * 캐시에서 렌더링
     */
    renderFromCache() {
      if (!this.cache || !this.cache.ok) {
        console.warn('[SummaryPipeline] No valid cache to render');
        return;
      }

      console.log('[SummaryPipeline] Rendering from cache...');

      // ResultUI를 통한 렌더링
      if (typeof window.MS_renderResultBody === 'function') {
        const html = window.MS_renderResultBody(this.cache.data);
        
        // 결과 컨테이너에 삽입
        const resultContainer = document.querySelector('#result-content') 
                             || document.querySelector('#ai-result')
                             || document.querySelector('[data-view="result"] .engine-card');
        
        if (resultContainer) {
          resultContainer.innerHTML = html;
          console.log('[SummaryPipeline] ✅ Rendered to container');
        } else {
          console.warn('[SummaryPipeline] Result container not found');
        }
      } else {
        console.error('[SummaryPipeline] MS_renderResultBody not available');
      }
    }

    /**
     * 입력 텍스트 가져오기 (우선순위: InputCore > appState > textarea)
     */
    _getInputText() {
      // 1) InputCore 우선
      if (window.inputCore && typeof window.inputCore.getText === 'function') {
        const text = window.inputCore.getText();
        console.log('[SummaryPipeline] Text from InputCore:', text.length);
        return text;
      }

      // 2) appState 폴백
      if (window.appState?.inputText) {
        const text = window.appState.inputText;
        console.log('[SummaryPipeline] Text from appState:', text.length);
        return text;
      }

      // 3) textarea 직접 읽기 (최후 폴백)
      const textarea = document.querySelector('#input-text') 
                    || document.querySelector('textarea');
      if (textarea && textarea.value) {
        const text = textarea.value;
        console.log('[SummaryPipeline] Text from textarea:', text.length);
        return text;
      }

      console.error('[SummaryPipeline] No input text found');
      return '';
    }

    /**
     * 캐시 초기화
     */
    resetCache() {
      this.cache = null;
      this.state = 'idle';
      this.lastError = null;
      console.log('[SummaryPipeline] Cache reset');
    }

    /**
     * 상태 조회
     */
    getState() {
      return {
        state: this.state,
        hasCache: !!this.cache,
        lastError: this.lastError,
        timestamp: this.cache?.timestamp
      };
    }
  }

  // 전역 인스턴스 생성
  window.SummaryPipeline = new SummaryPipeline();
  
  console.log('[SUMMARY-PIPELINE] Loaded - window.SummaryPipeline available');
  console.log('[SUMMARY-PIPELINE] Available methods:');
  console.log('  - SummaryPipeline.runSummaryOnce()');
  console.log('  - SummaryPipeline.renderFromCache()');
  console.log('  - SummaryPipeline.resetCache()');
  console.log('  - SummaryPipeline.getState()');
})();
