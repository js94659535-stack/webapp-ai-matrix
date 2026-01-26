/* =========================================================
   ONE-BLOCK PATCH: RESULT CONTENT v3 (ResultUI 통합)
   목표: ResultUI 클래스 기반으로 렌더링
   ========================================================= */
(function() {
  if (window.__MS_RESULT_RENDER_V3__) return;
  window.__MS_RESULT_RENDER_V3__ = true;

  /**
   * MS_renderResultBody - ResultUI 기반 렌더링
   * - appState에서 mode/viewType 읽어서 ResultUI에 설정
   * - ResultUI.render()로 렌더링
   */
  window.MS_renderResultBody = function(data) {
    if (!window.resultUI) {
      console.error('[MS_RENDER_V3] ResultUI not available');
      return '<div class="text-center py-12 text-red-500">ResultUI가 로드되지 않았습니다</div>';
    }

    // appState에서 현재 상태 가져오기
    const levelKey = window.appState?.summaryLevel || 'standard'; // 'brief' | 'standard' | 'detail'
    const modeKey = window.appState?.displayMode || 'summary';    // 'summary' | 'structure' | 'mindmap' | 'selftest'

    // levelKey 매핑 (brief → simple, detail → detail)
    const modeMap = {
      brief: 'simple',
      standard: 'standard',
      detail: 'detail'
    };

    // modeKey 매핑 (summary → narrative, structure → structured, etc)
    const viewTypeMap = {
      summary: 'narrative',
      structure: 'structured',
      mindmap: 'mindmap',
      selftest: 'selftest'
    };

    const mode = modeMap[levelKey] || 'standard';
    const viewType = viewTypeMap[modeKey] || 'narrative';

    console.log('[MS_RENDER_V3] Rendering with:', { 
      levelKey, 
      modeKey, 
      mode, 
      viewType,
      dataExists: !!data
    });

    // ResultUI에 상태 설정
    window.resultUI.setMode(mode);
    window.resultUI.setViewType(viewType);

    // 렌더링
    return window.resultUI.render(data);
  };

  console.log('[MS_RESULT_RENDER_V3] Loaded - using ResultUI');
})();
