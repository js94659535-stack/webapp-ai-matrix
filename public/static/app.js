/* =========================================================
   APP.JS V2: 메인 애플리케이션 로직
   목표:
   - 분석 버튼 → SummaryPipeline → MS_renderResultBody → ResultUI V2
   - appState.displayMode(summary/structure/mindmap/selftest) → viewType(narrative/structured/mindmap/selftest) 변환
   - ResultUI V2가 탭 UI를 자체 생성하므로 레거시 탭 버튼(tab-brief...) 의존 제거
   - InputCore 우선으로 텍스트 안전 획득
   ========================================================= */

(function() {
  if (window.__APP_JS_V2__) return;
  window.__APP_JS_V2__ = true;

  // ==================== Global State ====================
  window.appState = window.appState || {
    currentView: 'home',              // home | processing | result
    summaryLevel: 'standard',         // brief | standard | detail
    displayMode: 'summary',           // summary | structure | mindmap | selftest  (내부 상태용)
    inputText: '',
    resultData: null
  };

  // ==================== Mapping ====================
  function mapDisplayModeToViewType(displayMode) {
    const m = (displayMode || '').toLowerCase().trim();
    if (m === 'summary') return 'narrative';
    if (m === 'structure' || m === 'structured') return 'structured';
    if (m === 'mindmap' || m === 'mind-map') return 'mindmap';
    if (m === 'selftest' || m === 'self-test') return 'selftest';
    // 이미 viewType 형태면 그대로
    if (m === 'narrative' || m === 'structured' || m === 'mindmap' || m === 'selftest') return m;
    return 'narrative';
  }

  // ==================== User ID Helper ====================
  function getUserIdSafe() {
    try {
      let userId = localStorage.getItem('genspark_userId');
      if (userId) return userId;

      userId = sessionStorage.getItem('genspark_userId');
      if (userId) return userId;

      userId = 'user_' + Date.now() + '_' + Math.random().toString(36).slice(2, 9);
      try { localStorage.setItem('genspark_userId', userId); }
      catch (e) { sessionStorage.setItem('genspark_userId', userId); }
      return userId;
    } catch (error) {
      console.error('[getUserIdSafe] Error:', error);
      return 'anonymous_' + Date.now();
    }
  }

  // ==================== Safe Text Getter ====================
  function getInputTextSafe() {
    // 1) InputCore가 있으면 최우선
    const fromCore = window.inputCore?.getText?.();
    if (typeof fromCore === 'string' && fromCore.trim().length) return fromCore.trim();

    // 2) textarea
    const ta = document.querySelector('textarea#user-input') || document.querySelector('textarea');
    const v = ta?.value || '';
    return (typeof v === 'string') ? v.trim() : '';
  }

  // ==================== View Management ====================
  function showView(viewName) {
    const homeView = document.getElementById('home-view');
    const processingView = document.getElementById('processing-view');
    const resultView = document.getElementById('result-view');

    if (homeView) homeView.classList.add('hidden');
    if (processingView) processingView.classList.add('hidden');
    if (resultView) resultView.classList.add('hidden');

    if (viewName === 'home' && homeView) {
      homeView.classList.remove('hidden');
      appState.currentView = 'home';
    } else if (viewName === 'processing' && processingView) {
      processingView.classList.remove('hidden');
      appState.currentView = 'processing';
    } else if (viewName === 'result' && resultView) {
      resultView.classList.remove('hidden');
      appState.currentView = 'result';
    }

    console.log('[AppV2] View changed to:', viewName);
  }

  // ==================== Analyze Handler ====================
  async function handleAnalyze() {
    try {
      console.log('[AppV2] Analyze button clicked');

      // 1) 입력 텍스트 안전 획득
      const text = getInputTextSafe();
      if (!text || text.length < 10) {
        alert('최소 10자 이상 입력해주세요.');
        return;
      }

      appState.inputText = text;
      console.log('[AppV2] Input text length:', text.length);

      // 2) Processing 화면
      showView('processing');
      const statusText = document.getElementById('processing-status-text');
      if (statusText) statusText.textContent = 'Gemini AI가 분석 중입니다...';

      // 3) Pipeline 존재 체크
      if (!window.SummaryPipeline?.runSummaryOnce) {
        throw new Error('SUMMARY_PIPELINE_MISSING');
      }

      const userId = getUserIdSafe();

      // ✅ 핵심: displayMode(summary/structure/..) -> viewType(narrative/structured/..)
      const viewType = mapDisplayModeToViewType(appState.displayMode);

      console.log('[AppV2] Calling SummaryPipeline.runSummaryOnce with:', {
        textLength: text.length,
        level: appState.summaryLevel,
        viewType,
        userId
      });

      const result = await window.SummaryPipeline.runSummaryOnce(
        text,
        appState.summaryLevel,   // brief|standard|detail
        viewType,                // narrative|structured|mindmap|selftest
        userId
      );

      if (!result?.ok) {
        const msg = result?.error?.message || 'Summary pipeline failed';
        const code = result?.error?.code || '';
        const status = result?.meta?.status || '';
        throw new Error(`${code}${status ? `(${status})` : ''}: ${msg}`);
      }

      const matrixData = result.data;
      if (!matrixData) throw new Error('MATRIX_NULL');

      appState.resultData = matrixData;

      // 4) Result 화면
      showView('result');

      // 5) 렌더링: ResultContent V2.1이 appState 탭을 우선 반영
      if (window.MS_renderResultBody) {
        window.MS_renderResultBody(matrixData);
      } else if (window.__renderResultContent) {
        window.__renderResultContent(matrixData);
      } else if (window.resultUI?.render) {
        // 최후 fallback: ResultUI V2 직접
        window.resultUI.render(matrixData);
      } else {
        console.error('[AppV2] No render function available');
      }

      console.log('[AppV2] ✅ Analyze complete');

    } catch (error) {
      console.error('[AppV2] Analyze error:', error);

      showView('home');

      let errorMsg = '분석 중 오류가 발생했습니다.';
      const em = (error && error.message) ? error.message : '';

      if (em === 'SUMMARY_PIPELINE_MISSING') {
        errorMsg = 'SummaryPipeline이 로드되지 않았습니다.';
      } else if (em === 'MATRIX_NULL') {
        errorMsg = '서버로부터 응답을 받지 못했습니다.';
      } else if (em.includes('429') || em.includes('RATE_LIMIT') || em.includes('GEMINI_RATE_LIMIT')) {
        errorMsg = 'API 요청 한도를 초과했습니다. 잠시 후 다시 시도해주세요.';
      }

      alert(errorMsg + (em ? `\n\n상세: ${em}` : ''));
    }
  }

  // ==================== init ====================
  function init() {
    console.log('[AppV2] Initializing...');

    // 분석 버튼
    const analyzeBtn = document.getElementById('analyze-btn');
    if (analyzeBtn) {
      analyzeBtn.addEventListener('click', handleAnalyze);
      console.log('[AppV2] Analyze button event attached');
    } else {
      console.warn('[AppV2] analyze-btn not found');
    }

    // ✅ 레거시 탭(tab-brief/tab-standard/tab-detail)은 ResultUI V2에서 대체됨
    // 여기서는 붙이지 않음 (중복 탭/상태 충돌 방지)

    showView('home');
    console.log('[AppV2] ✅ Initialized');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  console.log('[AppV2] Script loaded');
})();
