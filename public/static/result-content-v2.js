/* =========================================================
   ONE-BLOCK PATCH: SUMMARY ENGINE FINAL v2 - Frontend Render
   목표:
   - appState.summaryLevel (simple/standard/detailed) × appState.displayMode (summary/structure/mindmap/selftest)
   - 한 화면에 1개 패널만 렌더
   - 최소 개수 보장
   ========================================================= */
(function() {
  if (window.__MS_RESULT_RENDER_V2__) return;
  window.__MS_RESULT_RENDER_V2__ = true;

  // ✅ 헬퍼: 레벨 키 매핑
  const MS_levelKey = (level) => {
    const map = { brief: 'simple', standard: 'standard', detail: 'detailed' };
    return map[level] || 'standard';
  };

  // ✅ 헬퍼: 모드 키 매핑
  const MS_modeKey = (mode) => {
    const map = { summary: 'narrative', structure: 'structured', mindmap: 'mindmap', selftest: 'selfTest' };
    return map[mode] || 'narrative';
  };

  // ✅ 패키지 선택
  const MS_pickPack = (data) => {
    const level = MS_levelKey(window.appState?.summaryLevel || 'standard');
    return data?.summary?.[level] || data?.summary?.standard || {};
  };

  // ✅ 마인드맵 렌더링
  const MS_renderMindmap = (pack) => {
    const mm = pack.mindmap || {};
    const nodes = mm.nodes || [];
    const edges = mm.edges || [];

    if (!nodes.length) {
      return '<div class="text-gray-500 text-center p-8">마인드맵 데이터가 없습니다</div>';
    }

    const nodeHTML = nodes.map(n => {
      return `<div class="bg-indigo-100 rounded-lg px-4 py-2 text-sm font-medium text-indigo-900 inline-block m-2">${n.label || n.id}</div>`;
    }).join('');

    return `
      <div class="bg-white rounded-xl p-6 shadow-sm border border-gray-200">
        <h3 class="text-xl font-bold text-gray-800 mb-4">${mm.title || '마인드맵'}</h3>
        <div class="flex flex-wrap">${nodeHTML}</div>
        <div class="mt-4 text-xs text-gray-500">
          노드 ${nodes.length}개, 에지 ${edges.length}개
        </div>
      </div>
    `;
  };

  // ✅ 셀프테스트 렌더링
  const MS_renderSelfTest = (pack) => {
    const st = pack.selfTest || {};
    const questions = st.questions || [];

    if (!questions.length) {
      return '<div class="text-gray-500 text-center p-8">셀프테스트 문항이 없습니다</div>';
    }

    const qHTML = questions.map((q, idx) => {
      return `
        <div class="bg-white rounded-lg p-4 shadow-sm border border-gray-200 mb-3">
          <div class="font-semibold text-gray-800 mb-2">${idx + 1}. ${q.q}</div>
          <div class="text-sm text-gray-600 bg-gray-50 p-3 rounded">답: ${q.a}</div>
        </div>
      `;
    }).join('');

    return `
      <div class="bg-white rounded-xl p-6 shadow-sm border border-gray-200">
        <h3 class="text-xl font-bold text-gray-800 mb-4">셀프테스트 (합격 점수: ${st.passScore || 80}점)</h3>
        <div>${qHTML}</div>
      </div>
    `;
  };

  // ✅ 메인 렌더 함수
  window.MS_renderResultBody = function(data) {
    const pack = MS_pickPack(data);
    const modeKey = MS_modeKey(window.appState?.displayMode || 'summary');
    const level = MS_levelKey(window.appState?.summaryLevel || 'standard');

    console.log('[MS_RENDER_V2]', { level, mode: modeKey, pack });

    // ✅ 모드별 단일 패널 렌더
    if (modeKey === 'narrative') {
      const text = pack.narrative || '';
      if (!text) return '<div class="text-gray-500 text-center p-8">요약 데이터가 없습니다</div>';
      return `
        <div class="bg-white rounded-xl p-6 shadow-sm border border-gray-200">
          <h3 class="text-xl font-bold text-gray-800 mb-4">서술형 요약</h3>
          <div class="prose max-w-none text-gray-700 leading-relaxed whitespace-pre-wrap">${text}</div>
        </div>
      `;
    }

    if (modeKey === 'structured') {
      const text = pack.structured || '';
      if (!text) return '<div class="text-gray-500 text-center p-8">구조화 데이터가 없습니다</div>';
      const lines = text.split('\n').filter(l => l.trim());
      const html = lines.map(l => {
        if (l.trim().startsWith('-')) {
          return `<li class="text-gray-700">${l.trim().slice(1).trim()}</li>`;
        }
        return `<div class="font-semibold text-gray-800 mt-3 mb-1">${l}</div>`;
      }).join('');
      return `
        <div class="bg-white rounded-xl p-6 shadow-sm border border-gray-200">
          <h3 class="text-xl font-bold text-gray-800 mb-4">구조화된 내용</h3>
          <ul class="list-disc list-inside space-y-1">${html}</ul>
        </div>
      `;
    }

    if (modeKey === 'mindmap') {
      return MS_renderMindmap(pack);
    }

    if (modeKey === 'selfTest') {
      return MS_renderSelfTest(pack);
    }

    return '<div class="text-gray-500 text-center p-8">지원하지 않는 모드입니다</div>';
  };

  console.log('[MS_RESULT_RENDER_V2] Loaded');
})();
