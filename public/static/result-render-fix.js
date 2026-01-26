/* =========================================================
   PATCH B: Result View 렌더링 단일화
   - 간단/표준/상세가 한 페이지에 같이 뜨는 문제 제거
   - summaryLevel 1개 + displayMode 1개만 렌더
   - 구조화/마인드맵 데이터가 없으면 "없음"이 아니라 자동 fallback 생성(임시)
   ========================================================= */
(function MS_RESULT_RENDER_FIX() {
  if (window.__MS_RESULT_RENDER_FIX__) return;
  window.__MS_RESULT_RENDER_FIX__ = true;

  const log = (...a) => console.log('[RESULT-RENDER-FIX]', ...a);

  function pickSummary(summary, level) {
    if (!summary) return '';
    if (level === 'brief') return summary.simple || '';
    if (level === 'standard') return summary.detailed || '';
    if (level === 'detail') return summary.technical || '';
    return summary.detailed || summary.simple || summary.technical || '';
  }

  // 구조화 fallback: summary 텍스트에서 라인 기반 불릿 생성
  function fallbackStructureFromText(text) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    const chunks = clean.split(/(?<=[.!?])\s+/).slice(0, 10);
    const bullets = chunks.filter(Boolean).map(s => s.length > 80 ? s.slice(0, 80) + '…' : s);
    return {
      title: '구조화 요약',
      bullets: bullets.length ? bullets : ['핵심 포인트를 추출하지 못했습니다.'],
      terms: []
    };
  }

  // 마인드맵 fallback: bullets를 노드로 변환
  function fallbackMindmapFromStructure(structure) {
    const root = (structure && structure.title) ? structure.title : '핵심 개념';
    const bullets = (structure && Array.isArray(structure.bullets)) ? structure.bullets : [];
    const nodes = bullets.slice(0, 12).map((b, i) => ({ id: `n${i+1}`, label: b, group: 'A' }));
    const edges = nodes.map(n => ({ from: 'root', to: n.id, label: '' }));
    return { root, nodes: [{ id: 'root', label: root, group: 'ROOT' }, ...nodes], edges };
  }

  // 결과 화면 렌더 함수 (단일 모드만)
  window.__renderResultContent = function __renderResultContent(data) {
    const level = (window.appState && window.appState.summaryLevel) || 'standard';
    const mode  = (window.appState && window.appState.displayMode)  || 'summary';

    const summaryObj = data && data.summary ? data.summary : null;
    const summaryText = pickSummary(summaryObj, level);

    // ✅ 상세 요약 미생성 방지: technical이 없으면 detailed로라도 채움
    if (summaryObj) {
      if (!summaryObj.detailed) summaryObj.detailed = summaryObj.simple || '';
      if (!summaryObj.technical) summaryObj.technical = summaryObj.detailed || summaryObj.simple || '';
      if (!summaryObj.simple) summaryObj.simple = summaryObj.detailed || '';
    }

    // structure/mindmap 확보(없으면 fallback)
    const structure = (data && data.structure) ? data.structure : fallbackStructureFromText(summaryText);
    const mindmap   = (data && data.mindmap) ? data.mindmap : fallbackMindmapFromStructure(structure);

    log('level/mode:', level, mode, {
      hasSummary: !!data?.summary,
      hasStructure: !!data?.structure,
      hasMindmap: !!data?.mindmap
    });

    // 렌더: summary only
    if (mode === 'summary') {
      return `
        <div class="space-y-4">
          <div class="p-5 bg-white rounded-xl border">
            <div class="text-xs text-gray-500 mb-2">서술 요약 (${level})</div>
            <div class="whitespace-pre-wrap leading-relaxed text-gray-900">${(summaryText || '').replace(/</g,'&lt;')}</div>
          </div>
        </div>
      `;
    }

    // 렌더: structure only
    if (mode === 'structure') {
      const bullets = Array.isArray(structure.bullets) ? structure.bullets : [];
      const terms = Array.isArray(structure.terms) ? structure.terms : [];
      return `
        <div class="space-y-4">
          <div class="p-5 bg-white rounded-xl border">
            <div class="text-xs text-gray-500 mb-2">구조화 요약 (${level})</div>
            <div class="text-lg font-semibold mb-3">${(structure.title || '구조화 요약').replace(/</g,'&lt;')}</div>
            <ul class="list-disc pl-6 space-y-2">
              ${bullets.map(b => `<li class="text-gray-900">${String(b).replace(/</g,'&lt;')}</li>`).join('')}
            </ul>
          </div>

          ${terms.length ? `
          <div class="p-5 bg-white rounded-xl border">
            <div class="text-xs text-gray-500 mb-2">핵심 용어</div>
            <div class="space-y-3">
              ${terms.map(t => `
                <div class="p-3 rounded-lg bg-gray-50 border">
                  <div class="font-semibold">${String(t.term||'').replace(/</g,'&lt;')}</div>
                  <div class="text-sm text-gray-800 mt-1">${String(t.definition||'').replace(/</g,'&lt;')}</div>
                  ${t.example ? `<div class="text-xs text-gray-500 mt-1">예: ${String(t.example).replace(/</g,'&lt;')}</div>` : ''}
                </div>
              `).join('')}
            </div>
          </div>` : ''}
        </div>
      `;
    }

    // 렌더: mindmap only (기존 SVG 엔진이 있으면 그걸 우선 사용)
    if (mode === 'mindmap') {
      // 기존 엔진 함수명 추정: buildMindmapGraph / renderMindmapSVG 등이 있을 수 있음
      try {
        if (typeof window.buildMindmapGraph === 'function' && typeof window.renderMindmapSVG === 'function') {
          const graph = window.buildMindmapGraph({ mindmap }, level);
          return window.renderMindmapSVG(graph);
        }
      } catch (e) {
        console.warn('[RESULT-RENDER-FIX] mindmap engine failed, fallback list used', e);
      }

      // fallback: 리스트로라도 표시
      const nodes = Array.isArray(mindmap.nodes) ? mindmap.nodes : [];
      return `
        <div class="space-y-4">
          <div class="p-5 bg-white rounded-xl border">
            <div class="text-xs text-gray-500 mb-2">마인드맵 (${level})</div>
            <div class="text-lg font-semibold mb-3">${String(mindmap.root||'핵심 개념').replace(/</g,'&lt;')}</div>
            <ul class="list-disc pl-6 space-y-2">
              ${nodes.filter(n => n.id !== 'root').map(n => `<li class="text-gray-900">${String(n.label||'').replace(/</g,'&lt;')}</li>`).join('')}
            </ul>
          </div>
        </div>
      `;
    }

    return `<div class="text-gray-500">표시할 내용이 없습니다.</div>`;
  };

  /* ✅ Result View 내부에서 contentHTML을 만들 때
     기존에 "간단+표준+상세를 한번에 이어붙이는" 로직이 있으면 전부 제거하고
     아래 1줄로 교체하세요:

     contentHTML = window.__renderResultContent(appState.matrixData);

  */
  log('✅ Patch loaded: use __renderResultContent(appState.matrixData)');
})();
