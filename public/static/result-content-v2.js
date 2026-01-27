(function() {
  if (window.__MS_RESULT_RENDER_V3__) return;
  window.__MS_RESULT_RENDER_V3__ = true;

  // ✅ state 키 통일
  // appState.summaryLevel: brief | standard | detail
  // ResultUI.mode: simple | standard | detail
  function mapLevelToMode(levelKey) {
    const map = { brief: 'simple', standard: 'standard', detail: 'detail' };
    return map[levelKey] || 'standard';
  }

  // ✅ viewType 통일
  // appState.displayMode: summary | structure | mindmap | selftest
  // ResultUI.viewType: narrative | structured | mindmap | selftest
  function mapDisplayToView(displayMode) {
    const map = { summary: 'narrative', structure: 'structured', mindmap: 'mindmap', selftest: 'selftest' };
    return map[displayMode] || 'narrative';
  }

  // ✅ (중요) 데이터 pack 키도 simple/standard/detail로 통일해서 ResultUI에서 선택 가능하게
  // 과거 키(detailed/technical) 방어용 alias를 여기서만 처리(내부 표준은 simple/standard/detail)
  function normalizeSummaryKeys(summary) {
    const s = summary || {};
    const out = {
      simple: s.simple || s.brief || '',
      standard: s.standard || s.detailed || '',
      detail: s.detail || s.technical || ''
    };
    // 비어있으면 단계별 fallback
    if (!out.standard) out.standard = out.simple || '';
    if (!out.detail) out.detail = out.standard || out.simple || '';
    return out;
  }

  // ✅ ONE-CHUNK PATCH: 서버 스키마 → ResultUI 매핑
  window.__mapSummaryForResultUI = function(engineResponse) {
    // engineResponse: { ok, kind:'summary', mode, viewType, data:{...} }
    const data = engineResponse?.data || {};
    const vt = data?.meta?.viewType || engineResponse?.viewType || 'narrative';

    return {
      ok: true,
      kind: 'summary',
      meta: data.meta,
      // ResultUI가 사용하는 통일 필드
      narrative: data.narrative,
      structured: data.structured,
      mindmap: data.mindmap,
      // 현재 선택된 viewType의 주 컨텐츠를 쉽게 뽑기
      primary: (vt === 'structured') ? data.structured
              : (vt === 'mindmap') ? data.mindmap
              : data.narrative
    };
  };

  window.MS_renderResultBody = function(data) {
    if (!window.resultUI) {
      console.error('[MS_RENDER_V3] ResultUI not available');
      return '<div class="text-center py-12 text-red-500">ResultUI가 로드되지 않았습니다</div>';
    }

    const levelKey = window.appState?.summaryLevel || 'standard';
    const displayMode = window.appState?.displayMode || 'summary';
    const mode = mapLevelToMode(levelKey);
    const viewType = mapDisplayToView(displayMode);

    console.log('[MS_RENDER_V3] Rendering with:', { 
      levelKey,
      displayMode,
      mode, 
      viewType,
      dataExists: !!data
    });

    // ✅ 데이터 키 표준화(한 곳에서만 alias 처리)
    if (data && data.summary) {
      data.summary = normalizeSummaryKeys(data.summary);
    }

    window.resultUI.setMode(mode);
    window.resultUI.setViewType(viewType);
    return window.resultUI.render(data);
  };

  // ✅ 렌더 엔트리포인트 1개 원칙: __renderResultContent는 alias로만 남김
  if (!window.__renderResultContent) {
    window.__renderResultContent = (data) => window.MS_renderResultBody(data);
  }

  console.log('[MS_RESULT_RENDER_V3] Loaded - using ResultUI');
})();
