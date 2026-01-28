/* =========================================================
   RESULT CONTENT V2 (Patch)
   목표:
   - /api/engine -> matrix normalized(data.summary.simple/standard/detail, mindmap, selfTest)
   - level(simple|standard|detail) + viewType(narrative|structured|mindmap|selftest) 조합에 따라
     "딱 하나"의 콘텐츠만 결과 영역에 렌더
   - 간단/표준이 한 화면에 같이 뜨는 문제 차단
   ========================================================= */
(function () {
  if (window.__RESULT_CONTENT_V2_PATCH__) return;
  window.__RESULT_CONTENT_V2_PATCH__ = true;

  console.log('[ResultContentV2] patch loaded');

  /* =========================================================
     PATCH: Result 렌더링에서 [object Object] 방지
     - narrative/structured/mindmap/selfTest 어떤 값이 와도 안전 표시
     - string / array / object 모두 처리
     적용 위치: public/static/result-content-v2.js
     - MS_renderResultBody 내부에서 "서술 요약" 출력하는 부분에 사용
  ========================================================= */
  function MS_toDisplayText(v) {
    if (v == null) return '';
    if (typeof v === 'string') return v;

    // 배열이면 줄바꿈 조합
    if (Array.isArray(v)) {
      return v.map(x => (typeof x === 'string' ? x : JSON.stringify(x))).join('\n');
    }

    // 객체면 자주 쓰는 필드 우선
    if (typeof v === 'object') {
      if (typeof v.text === 'string') return v.text;
      if (typeof v.narrative === 'string') return v.narrative;
      if (typeof v.content === 'string') return v.content;
      if (typeof v.value === 'string') return v.value;
      try {
        return JSON.stringify(v, null, 2);
      } catch (_) {
        return String(v);
      }
    }

    return String(v);
  }

  // ✅ 전역으로도 노출(디버깅 편의)
  window.MS_toDisplayText = MS_toDisplayText;

  // === DOM targets (필요시 id만 맞추면 됨) ===
  function $(id) {
    return document.getElementById(id);
  }

  // 결과가 표시될 컨테이너: 프로젝트마다 다를 수 있어 가장 흔한 후보를 순서대로 찾음
  function getResultContainer() {
    return (
      $('result-body') ||
      $('resultBody') ||
      $('result-content') ||
      $('resultContent') ||
      $('ms-result-body') ||
      $('msResultBody') ||
      $('output') ||
      $('output-area') ||
      $('result-area') ||
      null
    );
  }

  function escapeHtml(str) {
    return String(str || '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#039;');
  }

  function normalizeLevel(level) {
    const v = String(level || '').trim().toLowerCase();
    if (v === 'simple' || v === 'standard' || v === 'detail') return v;
    return 'standard';
  }

  function normalizeViewType(viewType) {
    const v = String(viewType || '').trim().toLowerCase();
    if (v === 'narrative' || v === 'structured' || v === 'mindmap' || v === 'selftest') return v;
    if (v === 'mind-map') return 'mindmap';
    return 'narrative';
  }

  function pickTextByLevel(matrixData, level) {
    const s = matrixData?.summary || {};
    let levelData = null;
    
    if (level === 'simple') levelData = s.simple;
    else if (level === 'detail') levelData = s.detail;
    else levelData = s.standard;
    
    // ✅ MS_toDisplayText로 안전 변환
    return MS_toDisplayText(levelData?.narrative || levelData || '');
  }

  function toStructuredBlocks(text) {
    // 아주 단순한 구조화: 줄/문장 단위로 bullet화 (서버가 structured를 따로 안 주는 상황 대비)
    const raw = String(text || '').trim();
    if (!raw) return [];
    const lines = raw
      .split(/\n+/)
      .map((l) => l.trim())
      .filter(Boolean);

    // 줄이 없으면 문장 단위로
    if (lines.length <= 1) {
      return raw
        .split(/(?<=[\.!\?])\s+/)
        .map((s) => s.trim())
        .filter(Boolean);
    }
    return lines;
  }

  function renderNarrative(container, text) {
    // ✅ MS_toDisplayText로 안전 변환
    const displayText = MS_toDisplayText(text) || '요약 내용이 없습니다.';
    
    container.innerHTML = `
      <div class="p-4 bg-white rounded-xl border border-gray-200 shadow-sm">
        <div class="text-sm text-gray-500 mb-2">서술 요약</div>
        <div class="text-gray-800 leading-relaxed whitespace-pre-wrap">${escapeHtml(displayText)}</div>
      </div>
    `;
  }

  function renderStructured(container, text) {
    // ✅ MS_toDisplayText로 안전 변환
    const displayText = MS_toDisplayText(text);
    
    const blocks = toStructuredBlocks(displayText);
    const lis = blocks.map((b) => `<li class="mb-2">${escapeHtml(b)}</li>`).join('');
    container.innerHTML = `
      <div class="p-4 bg-white rounded-xl border border-gray-200 shadow-sm">
        <div class="text-sm text-gray-500 mb-2">구조화 요약</div>
        <ul class="list-disc pl-5 text-gray-800 leading-relaxed">${lis || '<li>내용이 없습니다.</li>'}</ul>
      </div>
    `;
  }

  function renderMindmap(container, mindmap) {
    // 여기서는 "최소 표시"만 보장. (SVG/캔버스 마인드맵은 별도 컴포넌트에서 확장)
    const central = mindmap?.central?.label || '중심 주제';
    const branches = Array.isArray(mindmap?.branches) ? mindmap.branches : [];
    const branchHtml = branches
      .map((b) => {
        const label = b?.label || '';
        const children = Array.isArray(b?.children) ? b.children : [];
        const childHtml = children
          .map((c) => `<li class="text-sm text-gray-700">${escapeHtml(c?.label || '')}</li>`)
          .join('');
        return `
          <div class="p-3 rounded-lg border border-gray-100 bg-gray-50">
            <div class="font-medium text-gray-800">${escapeHtml(label)}</div>
            ${children.length ? `<ul class="mt-2 pl-4 list-disc">${childHtml}</ul>` : ''}
          </div>
        `;
      })
      .join('');

    container.innerHTML = `
      <div class="p-4 bg-white rounded-xl border border-gray-200 shadow-sm">
        <div class="text-sm text-gray-500 mb-2">마인드맵</div>
        <div class="mb-3">
          <span class="inline-flex items-center px-3 py-1 rounded-full bg-blue-50 text-blue-700 text-sm font-medium">
            ${escapeHtml(central)}
          </span>
        </div>
        <div class="grid gap-3 md:grid-cols-2">
          ${branchHtml || '<div class="text-gray-500 text-sm">브랜치가 없습니다.</div>'}
        </div>
      </div>
    `;
  }

  function renderSelfTest(container, selfTest) {
    const qs = Array.isArray(selfTest?.questions) ? selfTest.questions : [];
    const items = qs
      .map((q, idx) => {
        const type = q?.type || 'short';
        const qText = q?.question || '';
        const opts = Array.isArray(q?.options) ? q.options : [];
        const answer = q?.answer;

        const optHtml =
          type === 'choice' && opts.length
            ? `<ul class="mt-2 pl-4 list-disc text-sm text-gray-700">${opts
                .map((o) => `<li>${escapeHtml(o)}</li>`)
                .join('')}</ul>`
            : '';

        const ansHtml =
          answer != null
            ? `<div class="mt-2 text-sm"><span class="text-gray-500">정답:</span> <span class="font-medium text-gray-800">${escapeHtml(answer)}</span></div>`
            : '';

        return `
          <div class="p-3 rounded-lg border border-gray-100 bg-gray-50">
            <div class="text-sm text-gray-500 mb-1">문항 ${idx + 1} · ${escapeHtml(type)}</div>
            <div class="text-gray-800 font-medium">${escapeHtml(qText)}</div>
            ${optHtml}
            ${ansHtml}
          </div>
        `;
      })
      .join('');

    container.innerHTML = `
      <div class="p-4 bg-white rounded-xl border border-gray-200 shadow-sm">
        <div class="text-sm text-gray-500 mb-2">셀프 테스트</div>
        <div class="grid gap-3">
          ${items || '<div class="text-gray-500 text-sm">문항이 없습니다.</div>'}
        </div>
      </div>
    `;
  }

  // === 핵심: level/viewType에 따라 "딱 하나만" 렌더 ===
  window.MS_renderResultBody = function (matrixData, level, viewType) {
    const container = getResultContainer();
    if (!container) {
      console.warn('[MS_renderResultBody] 결과 컨테이너를 찾을 수 없습니다. id를 확인하세요.');
      return;
    }

    const L = normalizeLevel(level);
    const V = normalizeViewType(viewType);

    console.log('[MS_renderResultBody] render:', { level: L, viewType: V });

    // 매번 기존 내용 제거 → "섞여 뜸" 차단
    container.innerHTML = '';

    if (!matrixData || typeof matrixData !== 'object') {
      container.innerHTML = `<div class="p-4 text-sm text-red-600">결과 데이터가 비정상입니다.</div>`;
      return;
    }

    if (V === 'mindmap') {
      return renderMindmap(container, matrixData.mindmap || matrixData.summary?.mindmap);
    }

    if (V === 'selftest') {
      return renderSelfTest(container, matrixData.selfTest || matrixData.summary?.selfTest);
    }

    const text = pickTextByLevel(matrixData, L);

    if (V === 'structured') {
      return renderStructured(container, text);
    }

    // default narrative
    return renderNarrative(container, text);
  };

  console.log('[ResultContentV2] ✅ MS_renderResultBody ready');
  console.log('[ResultContentV2] ✅ MS_toDisplayText ready (전역 노출)');
})();

/* =========================================================
   PATCH: Result 렌더링에서 [object Object] 방지
   - narrative/structured/mindmap/selfTest 어떤 값이 와도 안전 표시
   - string / array / object 모두 처리
   적용 위치: /home/user/webapp/public/static/result-content-v2.js
   적용 방식: 파일 맨 아래에 이 블록 전체를 그대로 추가
========================================================= */
(function () {
  function MS_toDisplayText(v) {
    if (v == null) return '';
    if (typeof v === 'string') return v;

    if (Array.isArray(v)) {
      return v
        .map((x) => (typeof x === 'string' ? x : safeJson(x)))
        .join('\n');
    }

    if (typeof v === 'object') {
      if (typeof v.text === 'string') return v.text;
      if (typeof v.narrative === 'string') return v.narrative;
      if (typeof v.content === 'string') return v.content;
      if (typeof v.value === 'string') return v.value;
      return safeJson(v);
    }

    return String(v);
  }

  function safeJson(x) {
    try {
      return JSON.stringify(x, null, 2);
    } catch (_) {
      return String(x);
    }
  }

  window.MS_toDisplayText = MS_toDisplayText;

  const old = window.MS_renderResultBody;
  if (typeof old !== 'function') {
    console.warn('[ResultPatch] MS_renderResultBody not found (skip)');
    return;
  }

  window.MS_renderResultBody = function patchedRender(data, state) {
    try {
      const mode = state?.mode || 'standard';
      const viewType = state?.viewType || 'narrative';

      // 깊은 복사로 원본 보호
      const cloned = data ? JSON.parse(JSON.stringify(data)) : data;

      const target =
        cloned?.summary?.[mode] ? cloned.summary[mode][viewType] : null;

      // ✅ 핵심: 서술/구조화 등 출력 값이 object면 문자열로 강제 변환
      if (target != null && typeof target !== 'string') {
        cloned.summary = cloned.summary || {};
        cloned.summary[mode] = cloned.summary[mode] || {};
        cloned.summary[mode][viewType] = MS_toDisplayText(target);
      }

      return old(cloned, state);
    } catch (e) {
      console.error('[ResultPatch] render patch failed:', e);
      return old(data, state);
    }
  };

  console.log('[ResultPatch] ✅ [object Object] 방지 패치 적용 완료');
})();
