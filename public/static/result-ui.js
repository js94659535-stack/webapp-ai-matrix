/* =========================================================
   ONE-BLOCK PATCH: RESULT UI (Frontend)
   목표: 탭 구조(상단: 모드 / 하단: 표현)만 담당
   ========================================================= */
(function() {
  // ✅ 중복 로드 방지
  if (window.__MS_RESULT_UI__) {
    console.log('[RESULT-UI] already loaded, skip');
    return;
  }
  window.__MS_RESULT_UI__ = true;

  /**
   * ResultUI 클래스 (JavaScript 버전)
   * - 결과 화면의 상태 관리 전용
   * - 엔진 호출 금지
   * - textarea 직접 수정 금지
   * - 순수 렌더링만 담당
   */
  class ResultUI {
    constructor() {
      this.mode = 'standard';      // 'simple' | 'standard' | 'detail'
      this.viewType = 'narrative'; // 'narrative' | 'structured' | 'mindmap' | 'selftest'
      this.onStateChange = null;
      
      console.log('[ResultUI] Initialized with mode:', this.mode, 'viewType:', this.viewType);
    }

    /**
     * 요약 모드 설정
     */
    setMode(m) {
      if (this.mode === m) return;
      
      console.log('[ResultUI] Mode changed:', this.mode, '→', m);
      this.mode = m;
      this.notifyStateChange();
    }

    /**
     * 뷰 타입 설정
     */
    setViewType(v) {
      if (this.viewType === v) return;
      
      console.log('[ResultUI] ViewType changed:', this.viewType, '→', v);
      this.viewType = v;
      this.notifyStateChange();
    }

    /**
     * 현재 상태 가져오기
     */
    getState() {
      return {
        mode: this.mode,
        viewType: this.viewType
      };
    }

    /**
     * 상태 변경 콜백 설정
     */
    onStateChanged(callback) {
      this.onStateChange = callback;
    }

    /**
     * 상태 변경 알림
     */
    notifyStateChange() {
      if (this.onStateChange) {
        this.onStateChange(this.getState());
      }
    }

    /**
     * 결과 렌더링
     * - 주의: 이 메서드는 렌더링만 수행 (엔진 호출/textarea 수정 금지)
     */
    render(result) {
      const { mode, viewType } = this.getState();
      
      console.log('[ResultUI] Rendering:', { mode, viewType });

      if (!result) {
        return this.renderEmpty();
      }

      // 결과 데이터에서 해당 모드의 패키지 선택
      const pack = this.selectPack(result, mode);
      
      if (!pack) {
        return this.renderError('선택한 모드의 데이터가 없습니다');
      }

      // 뷰 타입에 따라 렌더링
      switch (viewType) {
        case 'narrative':
          return this.renderNarrative(pack);
        case 'structured':
          return this.renderStructured(pack);
        case 'mindmap':
          return this.renderMindmap(pack);
        case 'selftest':
          return this.renderSelfTest(pack);
        default:
          return this.renderError('지원하지 않는 뷰 타입입니다');
      }
    }

    /**
     * 모드에 맞는 데이터 패키지 선택
     */
    selectPack(result, mode) {
      const modeMap = {
        simple: 'simple',
        standard: 'standard',
        detail: 'detailed'
      };
      
      const key = modeMap[mode];
      return result?.summary?.[key];
    }

    /**
     * 서술형 렌더링
     */
    renderNarrative(pack) {
      const text = pack.narrative || '';
      
      if (!text) {
        return this.renderError('서술형 내용이 없습니다');
      }

      return `
        <div class="bg-white rounded-xl p-6 shadow-sm border border-gray-200">
          <h3 class="text-xl font-bold text-gray-800 mb-4">
            <i class="fas fa-file-alt mr-2 text-blue-500"></i>
            서술형 요약
          </h3>
          <div class="prose max-w-none text-gray-700 leading-relaxed whitespace-pre-wrap">
            ${text}
          </div>
        </div>
      `;
    }

    /**
     * 구조화 렌더링
     */
    renderStructured(pack) {
      const text = pack.structured || '';
      
      if (!text) {
        return this.renderError('구조화 내용이 없습니다');
      }

      const lines = text.split('\n').filter(l => l.trim());
      const html = lines.map(l => {
        if (l.trim().startsWith('-')) {
          return `<li class="text-gray-700">${l.trim().slice(1).trim()}</li>`;
        }
        return `<div class="font-semibold text-gray-800 mt-3 mb-1">${l}</div>`;
      }).join('');

      return `
        <div class="bg-white rounded-xl p-6 shadow-sm border border-gray-200">
          <h3 class="text-xl font-bold text-gray-800 mb-4">
            <i class="fas fa-sitemap mr-2 text-green-500"></i>
            구조화된 내용
          </h3>
          <ul class="list-disc list-inside space-y-1">${html}</ul>
        </div>
      `;
    }

    /**
     * 마인드맵 렌더링
     */
    renderMindmap(pack) {
      const mm = pack.mindmap || {};
      const nodes = mm.nodes || [];
      const edges = mm.edges || [];

      if (!nodes.length) {
        return this.renderError('마인드맵 데이터가 없습니다');
      }

      const nodeHTML = nodes.map(n => {
        return `<div class="bg-indigo-100 rounded-lg px-4 py-2 text-sm font-medium text-indigo-900 inline-block m-2">${n.label || n.id}</div>`;
      }).join('');

      return `
        <div class="bg-white rounded-xl p-6 shadow-sm border border-gray-200">
          <h3 class="text-xl font-bold text-gray-800 mb-4">
            <i class="fas fa-project-diagram mr-2 text-purple-500"></i>
            ${mm.title || '마인드맵'}
          </h3>
          <div class="flex flex-wrap">${nodeHTML}</div>
          <div class="mt-4 text-xs text-gray-500">
            노드 ${nodes.length}개, 에지 ${edges.length}개
          </div>
        </div>
      `;
    }

    /**
     * 셀프테스트 렌더링
     */
    renderSelfTest(pack) {
      const st = pack.selfTest || {};
      const questions = st.questions || [];

      if (!questions.length) {
        return this.renderError('셀프테스트 문항이 없습니다');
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
          <h3 class="text-xl font-bold text-gray-800 mb-4">
            <i class="fas fa-question-circle mr-2 text-orange-500"></i>
            셀프테스트 (합격 점수: ${st.passScore || 80}점)
          </h3>
          <div>${qHTML}</div>
        </div>
      `;
    }

    /**
     * 빈 결과 렌더링
     */
    renderEmpty() {
      return `
        <div class="text-center py-12">
          <i class="fas fa-inbox text-6xl text-gray-300 mb-4"></i>
          <p class="text-gray-500">결과 데이터가 없습니다</p>
        </div>
      `;
    }

    /**
     * 에러 렌더링
     */
    renderError(message) {
      return `
        <div class="text-center py-12">
          <i class="fas fa-exclamation-triangle text-6xl text-yellow-500 mb-4"></i>
          <p class="text-gray-600">${message}</p>
        </div>
      `;
    }
  }

  // 전역 인스턴스 생성
  window.ResultUI = ResultUI;

  // ✅ 전역 인스턴스 생성 보장 (MS_renderResultBody가 즉시 사용)
  if (!window.resultUI) {
    window.resultUI = new ResultUI();
    console.log('[RESULT-UI] ✅ window.resultUI created');
  } else {
    console.log('[RESULT-UI] window.resultUI already exists');
  }
  
  console.log('[RESULT-UI] Loaded - window.resultUI available');
  console.log('[RESULT-UI] Available methods:');
  console.log('  - resultUI.setMode(mode)');
  console.log('  - resultUI.setViewType(viewType)');
  console.log('  - resultUI.getState()');
  console.log('  - resultUI.render(result)');
  console.log('  - resultUI.onStateChanged(callback)');
})();
