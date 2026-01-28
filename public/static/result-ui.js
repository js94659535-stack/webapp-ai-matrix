/* =========================================================
   BLOCK 8/12: RESULT UI CORE
   목표: mode(level) × viewType 렌더링 전용
   ========================================================= */
(function() {
  if (window.__RESULT_UI_V2__) {
    console.log('[RESULT-UI] already loaded, skip');
    return;
  }
  window.__RESULT_UI_V2__ = true;

  /**
   * ResultUI 클래스
   * - 결과 화면의 상태 관리 + 렌더링 전용
   * - 엔진 호출 금지, textarea 직접 수정 금지
   */
  class ResultUI {
    constructor() {
      this.mode = 'standard';      // brief | standard | detail
      this.viewType = 'narrative'; // narrative | structured | mindmap | selftest
      this.onStateChange = null;
      
      console.log('[ResultUI] Initialized - mode:', this.mode, 'viewType:', this.viewType);
    }

    setMode(m) {
      if (this.mode === m) return;
      console.log('[ResultUI] Mode changed:', this.mode, '→', m);
      this.mode = m;
      this.notifyStateChange();
    }

    setViewType(v) {
      if (this.viewType === v) return;
      console.log('[ResultUI] ViewType changed:', this.viewType, '→', v);
      this.viewType = v;
      this.notifyStateChange();
    }

    getState() {
      return {
        mode: this.mode,
        viewType: this.viewType
      };
    }

    onStateChanged(callback) {
      this.onStateChange = callback;
    }

    notifyStateChange() {
      if (this.onStateChange) {
        this.onStateChange(this.getState());
      }
    }

    /**
     * 결과 렌더링 (엔진 호출/textarea 수정 금지)
     */
    render(data) {
      const { mode, viewType } = this.getState();
      console.log('[ResultUI] Rendering:', { mode, viewType, dataExists: !!data });

      if (!data) {
        return this.renderEmpty();
      }

      // ✅ 단일 level + 단일 viewType 데이터 처리
      // 서버가 { level, viewType, narrative/structured/mindmap } 형태로 전달
      const actualLevel = data.level || mode;
      const actualViewType = data.viewType || viewType;

      console.log('[ResultUI] Actual:', { actualLevel, actualViewType });

      // ✅ viewType에 따라 렌더링
      switch (actualViewType) {
        case 'narrative':
          return this.renderNarrative(data.narrative || data);
        case 'structured':
          return this.renderStructured(data.structured || data);
        case 'mindmap':
          return this.renderMindmap(data.mindmap || data);
        case 'selftest':
          return this.renderSelfTest(data.selfTest || data);
        default:
          return this.renderError('지원하지 않는 뷰 타입입니다');
      }
    }

    /**
     * 서술형 렌더링
     */
    renderNarrative(pack) {
      const title = pack?.title || '요약';
      const summary = pack?.summary || pack || '';
      const keyPoints = pack?.keyPoints || [];
      const examHints = pack?.examHints || [];

      if (!summary && !keyPoints.length) {
        return this.renderError('서술형 내용이 없습니다');
      }

      return `
        <div class="bg-white rounded-xl p-6 shadow-sm border border-gray-200">
          <h3 class="text-xl font-bold text-gray-800 mb-4">
            <i class="fas fa-file-alt mr-2 text-blue-500"></i>
            ${this.escapeHtml(title)}
          </h3>
          <div class="prose max-w-none text-gray-700 leading-relaxed whitespace-pre-wrap mb-4">
            ${this.escapeHtml(summary)}
          </div>
          ${keyPoints.length ? `
            <div class="mt-4">
              <div class="text-sm font-semibold text-gray-700 mb-2">핵심 포인트</div>
              <ul class="list-disc list-inside space-y-1">
                ${keyPoints.map(p => `<li class="text-gray-700">${this.escapeHtml(p)}</li>`).join('')}
              </ul>
            </div>
          ` : ''}
          ${examHints.length ? `
            <div class="mt-4">
              <div class="text-sm font-semibold text-yellow-700 mb-2">시험 포인트</div>
              <ul class="list-disc list-inside space-y-1">
                ${examHints.map(h => `<li class="text-yellow-700">${this.escapeHtml(h)}</li>`).join('')}
              </ul>
            </div>
          ` : ''}
        </div>
      `;
    }

    /**
     * 구조화 렌더링
     */
    renderStructured(pack) {
      const outline = pack?.outline || [];
      const terms = pack?.terms || [];
      const examHints = pack?.examHints || [];

      if (!outline.length && !terms.length) {
        return this.renderError('구조화 내용이 없습니다');
      }

      const renderOutline = (items, depth = 0) => {
        if (!items || !items.length) return '';
        
        return items.map(item => {
          const indent = depth * 16;
          let html = '';
          
          if (item.h1) {
            html += `<div class="font-bold text-gray-900 mt-4" style="margin-left:${indent}px">${this.escapeHtml(item.h1)}</div>`;
          } else if (item.h2) {
            html += `<div class="font-semibold text-gray-800 mt-3" style="margin-left:${indent}px">${this.escapeHtml(item.h2)}</div>`;
          } else if (item.h3) {
            html += `<div class="font-medium text-gray-700 mt-2" style="margin-left:${indent}px">${this.escapeHtml(item.h3)}</div>`;
          }
          
          if (item.bullets && item.bullets.length) {
            html += `<ul class="list-disc list-inside space-y-1 mt-1" style="margin-left:${indent + 16}px">`;
            html += item.bullets.map(b => `<li class="text-gray-700">${this.escapeHtml(b)}</li>`).join('');
            html += `</ul>`;
          }
          
          if (item.children) {
            html += renderOutline(item.children, depth + 1);
          }
          
          return html;
        }).join('');
      };

      return `
        <div class="bg-white rounded-xl p-6 shadow-sm border border-gray-200">
          <h3 class="text-xl font-bold text-gray-800 mb-4">
            <i class="fas fa-sitemap mr-2 text-green-500"></i>
            구조화된 내용
          </h3>
          ${outline.length ? `
            <div class="space-y-1">
              ${renderOutline(outline)}
            </div>
          ` : ''}
          ${terms.length ? `
            <div class="mt-6 p-4 bg-gray-50 rounded-lg">
              <div class="text-sm font-bold text-gray-800 mb-3">용어 정리</div>
              <div class="space-y-2">
                ${terms.map(t => `
                  <div class="text-sm">
                    <span class="font-semibold text-gray-900">${this.escapeHtml(t.term)}:</span>
                    <span class="text-gray-700 ml-1">${this.escapeHtml(t.def)}</span>
                  </div>
                `).join('')}
              </div>
            </div>
          ` : ''}
          ${examHints.length ? `
            <div class="mt-4">
              <div class="text-sm font-semibold text-yellow-700 mb-2">시험 포인트</div>
              <ul class="list-disc list-inside space-y-1">
                ${examHints.map(h => `<li class="text-yellow-700">${this.escapeHtml(h)}</li>`).join('')}
              </ul>
            </div>
          ` : ''}
        </div>
      `;
    }

    /**
     * 마인드맵 렌더링
     */
    renderMindmap(pack) {
      const centerNode = pack?.centerNode || { label: '핵심' };
      const nodes = pack?.nodes || [];
      const edges = pack?.edges || [];

      if (!nodes.length && !centerNode.label) {
        return this.renderError('마인드맵 데이터가 없습니다');
      }

      const allNodes = [centerNode, ...nodes];
      const nodeHTML = allNodes.map(n => {
        const typeClass = n.type === 'claim' ? 'bg-blue-100 text-blue-900' 
                        : n.type === 'evidence' ? 'bg-green-100 text-green-900'
                        : n.type === 'detail' ? 'bg-purple-100 text-purple-900'
                        : 'bg-gray-100 text-gray-900';
        return `<div class="${typeClass} rounded-lg px-4 py-2 text-sm font-medium inline-block m-2">${this.escapeHtml(n.label || n.id)}</div>`;
      }).join('');

      return `
        <div class="bg-white rounded-xl p-6 shadow-sm border border-gray-200">
          <h3 class="text-xl font-bold text-gray-800 mb-4">
            <i class="fas fa-project-diagram mr-2 text-purple-500"></i>
            마인드맵
          </h3>
          <div class="flex flex-wrap">${nodeHTML}</div>
          <div class="mt-4 text-xs text-gray-500">
            노드 ${allNodes.length}개, 에지 ${edges.length}개
          </div>
          ${pack?.quizSeeds?.length ? `
            <div class="mt-4 text-xs text-gray-600">
              퀴즈 시드: ${pack.quizSeeds.length}개
            </div>
          ` : ''}
        </div>
      `;
    }

    /**
     * 셀프테스트 렌더링
     */
    renderSelfTest(pack) {
      const questions = pack?.questions || [];
      const passScore = pack?.passScore || 80;

      if (!questions.length) {
        return this.renderError('셀프테스트 문항이 없습니다');
      }

      const qHTML = questions.map((q, idx) => {
        return `
          <div class="bg-white rounded-lg p-4 shadow-sm border border-gray-200 mb-3">
            <div class="font-semibold text-gray-800 mb-2">${idx + 1}. ${this.escapeHtml(q.q)}</div>
            <div class="text-sm text-gray-600 bg-gray-50 p-3 rounded">답: ${this.escapeHtml(q.a)}</div>
          </div>
        `;
      }).join('');

      return `
        <div class="bg-white rounded-xl p-6 shadow-sm border border-gray-200">
          <h3 class="text-xl font-bold text-gray-800 mb-4">
            <i class="fas fa-question-circle mr-2 text-orange-500"></i>
            셀프테스트 (합격 점수: ${passScore}점)
          </h3>
          <div>${qHTML}</div>
        </div>
      `;
    }

    renderEmpty() {
      return `
        <div class="text-center py-12">
          <i class="fas fa-inbox text-6xl text-gray-300 mb-4"></i>
          <p class="text-gray-500">결과 데이터가 없습니다</p>
        </div>
      `;
    }

    renderError(message) {
      return `
        <div class="text-center py-12">
          <i class="fas fa-exclamation-triangle text-6xl text-yellow-500 mb-4"></i>
          <p class="text-gray-600">${this.escapeHtml(message)}</p>
        </div>
      `;
    }

    escapeHtml(str) {
      if (!str) return '';
      const div = document.createElement('div');
      div.textContent = str;
      return div.innerHTML;
    }
  }

  // 전역 인스턴스 생성
  window.ResultUI = ResultUI;

  if (!window.resultUI) {
    window.resultUI = new ResultUI();
    console.log('[RESULT-UI] ✅ window.resultUI created');
  } else {
    console.log('[RESULT-UI] window.resultUI already exists');
  }
  
  console.log('[RESULT-UI] Loaded - Available methods:');
  console.log('  - resultUI.setMode(mode)');
  console.log('  - resultUI.setViewType(viewType)');
  console.log('  - resultUI.getState()');
  console.log('  - resultUI.render(data)');
  console.log('  - resultUI.onStateChanged(callback)');
})();
