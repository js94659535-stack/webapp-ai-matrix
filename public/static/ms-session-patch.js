/* =========================================================
   MindStory Session Save Patch (Adapted for Learn Matrix App)
   - localStorage 기반 세션 저장/불러오기
   - 홈 화면 최근 3개 표시
   - 세션 상세 + 복원 기능
   - STT/interim-final 로직 건드리지 않음
   - 기존 히스토리 네비게이션 유지
   ========================================================= */

/** [0] 전역 가드: 기존 앱 네비게이션과 충돌 방지 */
window.MS = window.MS || {};
MS.storage = MS.storage || {};
MS.ui = MS.ui || {};
MS.nav = MS.nav || {};

/** [1] 저장소 스키마 (localStorage)
 *  key: ms_sessions_v1
 *  value: { items: Array<Session> }
 *  Session: {
 *    id, createdAt, updatedAt,
 *    title, inputText,
 *    results: { matrixData, quizData, summaryLevel, displayMode },
 *    meta: { wordCount, charCount }
 *  }
 */
MS.storage.KEY = "ms_sessions_v1";

MS.storage._read = function () {
  try {
    const raw = localStorage.getItem(MS.storage.KEY);
    if (!raw) return { items: [] };
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.items)) return { items: [] };
    return parsed;
  } catch (e) {
    console.warn('[MS] localStorage read error:', e);
    return { items: [] };
  }
};

MS.storage._write = function (data) {
  try {
    localStorage.setItem(MS.storage.KEY, JSON.stringify(data));
  } catch (e) {
    console.error('[MS] localStorage write error:', e);
  }
};

MS.storage.list = function () {
  const db = MS.storage._read();
  // 최신순
  return db.items.slice().sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt));
};

MS.storage.get = function (id) {
  return MS.storage.list().find(x => x.id === id) || null;
};

MS.storage.upsert = function (session) {
  const db = MS.storage._read();
  const idx = db.items.findIndex(x => x.id === session.id);
  if (idx >= 0) db.items[idx] = session;
  else db.items.push(session);

  // 저장 용량 안전장치: 최대 50개만 유지
  db.items = db.items
    .sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt))
    .slice(0, 50);

  MS.storage._write(db);
  return session;
};

MS.storage.delete = function (id) {
  const db = MS.storage._read();
  db.items = db.items.filter(x => x.id !== id);
  MS.storage._write(db);
};

/** [2] 현재 앱 상태에서 저장할 데이터 추출 (기존 appState 매핑) */
MS.getCurrentSnapshot = function () {
  // [2-1] 입력 텍스트 소스 우선순위:
  //  1) window.appState.inputText (기존 앱 전역 상태)
  //  2) textarea#input-text (입력 화면의 실제 textarea)
  const ta = document.querySelector("#input-text") || document.querySelector("textarea");
  const inputText =
    (window.appState && typeof window.appState.inputText === "string" ? window.appState.inputText : null) ??
    (ta ? ta.value : "");

  // [2-2] 결과 탭 데이터: 기존 앱의 결과 저장 위치를 최대한 안전하게 탐색
  const results = {
    matrixData: (window.appState && window.appState.matrixData) || null,
    quizData: (window.appState && window.appState.quizData) || null,
    summaryLevel: (window.appState && window.appState.summaryLevel) || 'standard',
    displayMode: (window.appState && window.appState.displayMode) || 'summary',
    quizAnswers: (window.appState && window.appState.quizAnswers) || [],
    currentQuizIndex: (window.appState && window.appState.currentQuizIndex) || 0
  };

  const charCount = inputText.length;
  const wordCount = inputText.trim() ? inputText.trim().split(/\s+/).length : 0;

  return { inputText, results, meta: { charCount, wordCount } };
};

/** [3] UI 요소 자동 주입 */
MS.ui.ensureContainers = function () {
  // Save button: 기존 fixed-result-controls 옆에 배치
  let saveBtn = document.querySelector("#msSaveBtn");
  if (!saveBtn) {
    saveBtn = document.createElement("button");
    saveBtn.id = "msSaveBtn";
    saveBtn.type = "button";
    saveBtn.innerHTML = '💾 저장';
    saveBtn.className = 'ms-save-btn';
    saveBtn.style.cssText = `
      position: fixed; top: 12px; right: 12px; z-index: 9999;
      padding: 10px 16px; border-radius: 12px; 
      border: 2px solid #3b82f6;
      background: linear-gradient(135deg, #3b82f6 0%, #8b5cf6 100%);
      color: white;
      cursor: pointer; font-weight: 700; font-size: 14px;
      box-shadow: 0 4px 12px rgba(59, 130, 246, 0.3);
      transition: all 0.2s ease;
    `;
    saveBtn.onmouseenter = function() {
      this.style.transform = 'scale(1.05)';
      this.style.boxShadow = '0 6px 16px rgba(59, 130, 246, 0.4)';
    };
    saveBtn.onmouseleave = function() {
      this.style.transform = 'scale(1)';
      this.style.boxShadow = '0 4px 12px rgba(59, 130, 246, 0.3)';
    };
    document.body.appendChild(saveBtn);
  }

  // Home recent sessions container: 홈 화면에 추가
  let recent = document.querySelector("#msRecentSessions");
  if (!recent) {
    recent = document.createElement("div");
    recent.id = "msRecentSessions";
    recent.style.cssText = `margin-top: 24px;`;
  }

  // Session detail container
  let detail = document.querySelector("#msSessionDetail");
  if (!detail) {
    detail = document.createElement("div");
    detail.id = "msSessionDetail";
    detail.style.cssText = `display:none; margin-top: 12px;`;
    const appRoot = document.querySelector("#view-container") || document.body;
    appRoot.appendChild(detail);
  }

  return { saveBtn, recent, detail };
};

/** [4] 저장 로직 */
MS.saveCurrentSession = function () {
  const snap = MS.getCurrentSnapshot();
  
  // 빈 입력 체크
  if (!snap.inputText.trim()) {
    MS.ui.toast('⚠️ 저장할 내용이 없습니다');
    return;
  }
  
  const now = Date.now();

  // 제목 자동: 앞 18자 + 글자수
  const titleBase = snap.inputText.trim().replace(/\s+/g, " ");
  const title = titleBase
    ? (titleBase.length > 18 ? titleBase.slice(0, 18) + "…" : titleBase)
    : "빈 입력";

  // 현재 세션 id가 있으면 update, 없으면 new
  const currentId = (window.appState && window.appState.currentSessionId) || null;

  const session = {
    id: currentId || `sess_${now}_${Math.random().toString(36).slice(2, 8)}`,
    createdAt: currentId ? (MS.storage.get(currentId)?.createdAt || now) : now,
    updatedAt: now,
    title,
    inputText: snap.inputText,
    results: snap.results,
    meta: snap.meta
  };

  MS.storage.upsert(session);

  // appState 업데이트
  if (window.appState) {
    window.appState.currentSessionId = session.id;
    window.appState.currentSession = session;
    window.appState._lastSavedManualAt = now;
  }

  // 홈 최근3 갱신 (홈 화면이면)
  if (MS.ui.isHomeView()) {
    MS.ui.renderHomeRecent();
  }

  MS.ui.toast(`✅ 저장 완료: ${session.title}`);
  
  console.log('[MS] Session saved:', session.id);
};

/** [5] 홈 최근 3 렌더링 */
MS.ui.renderHomeRecent = function () {
  const { recent } = MS.ui.ensureContainers();
  const items = MS.storage.list().slice(0, 3);

  recent.innerHTML = `
    <div class="mb-6">
      <h2 class="text-xl font-bold text-gray-800 mb-4">📚 최근 저장된 세션</h2>
    </div>
  `;

  if (!items.length) {
    const empty = document.createElement("div");
    empty.className = 'text-center py-8 text-gray-500';
    empty.innerHTML = `
      <div class="text-4xl mb-2">📭</div>
      <div>아직 저장된 세션이 없습니다</div>
    `;
    recent.appendChild(empty);
    return;
  }

  const grid = document.createElement("div");
  grid.style.cssText = `display: grid; gap: 12px;`;

  items.forEach(sess => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = 'ms-session-card';
    card.style.cssText = `
      text-align: left; padding: 16px; border-radius: 16px;
      border: 2px solid rgba(0,0,0,.08);
      background: white;
      cursor: pointer;
      transition: all 0.2s ease;
      box-shadow: 0 2px 8px rgba(0,0,0,.05);
    `;
    card.onmouseenter = function() {
      this.style.transform = 'translateY(-2px)';
      this.style.boxShadow = '0 4px 16px rgba(0,0,0,.1)';
      this.style.borderColor = '#3b82f6';
    };
    card.onmouseleave = function() {
      this.style.transform = 'translateY(0)';
      this.style.boxShadow = '0 2px 8px rgba(0,0,0,.05)';
      this.style.borderColor = 'rgba(0,0,0,.08)';
    };

    const dt = new Date(sess.updatedAt || sess.createdAt);
    const hasResults = sess.results && (sess.results.matrixData || sess.results.quizData);
    
    card.innerHTML = `
      <div style="display: flex; justify-content: space-between; align-items: start; margin-bottom: 8px;">
        <div style="font-weight: 700; font-size: 15px; color: #1f2937; flex: 1;">
          ${MS.ui.escapeHtml(sess.title)}
        </div>
        ${hasResults ? '<div style="background: #10b981; color: white; padding: 4px 8px; border-radius: 8px; font-size: 11px; font-weight: 700;">분석 완료</div>' : ''}
      </div>
      <div style="font-size: 12px; color: #6b7280; margin-bottom: 4px;">
        🕐 ${dt.toLocaleString('ko-KR', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
      </div>
      <div style="font-size: 12px; color: #9ca3af;">
        📝 ${sess.meta?.charCount ?? 0}자 · ${sess.meta?.wordCount ?? 0}단어
      </div>
    `;

    card.addEventListener("click", () => {
      MS.openSessionDetail(sess.id);
    });

    grid.appendChild(card);
  });

  recent.appendChild(grid);
};

/** [6] 세션 상세 열기 */
MS.openSessionDetail = function (id) {
  const sess = MS.storage.get(id);
  if (!sess) {
    MS.ui.toast('❌ 세션을 찾을 수 없습니다');
    return;
  }

  // appState 업데이트
  if (window.appState) {
    window.appState.currentSessionId = sess.id;
    window.appState.currentSession = sess;
  }

  // 상세 화면 렌더
  MS.ui.renderSessionDetail(sess);
  
  console.log('[MS] Session opened:', sess.id);
};

/** [7] 상세 화면 렌더링 */
MS.ui.renderSessionDetail = function (sess) {
  const { detail } = MS.ui.ensureContainers();

  const dt = new Date(sess.updatedAt || sess.createdAt);
  const hasMatrix = sess.results && sess.results.matrixData;
  const hasQuiz = sess.results && sess.results.quizData;

  detail.style.display = "block";
  detail.innerHTML = `
    <div style="padding: 24px; border: 2px solid rgba(0,0,0,.08); border-radius: 20px; background: white; box-shadow: 0 4px 16px rgba(0,0,0,.08);">
      <!-- Header -->
      <div style="display: flex; gap: 12px; align-items: start; justify-content: space-between; margin-bottom: 20px;">
        <div style="flex: 1;">
          <div style="font-weight: 800; font-size: 20px; color: #1f2937; margin-bottom: 8px;">
            ${MS.ui.escapeHtml(sess.title)}
          </div>
          <div style="font-size: 13px; color: #6b7280;">
            🕐 ${dt.toLocaleString('ko-KR')} · 
            📝 ${sess.meta?.charCount ?? 0}자 · 
            ${sess.meta?.wordCount ?? 0}단어
          </div>
        </div>
        <button id="msCloseDetailBtn" type="button" style="padding: 10px 16px; border-radius: 12px; border: 2px solid rgba(0,0,0,.1); background: white; cursor: pointer; font-weight: 700; transition: all 0.2s;">
          ✕ 닫기
        </button>
      </div>

      <hr style="border: none; border-top: 2px solid rgba(0,0,0,.05); margin: 20px 0;" />

      <!-- Content -->
      <div style="margin-bottom: 20px;">
        <div style="font-weight: 700; font-size: 15px; color: #374151; margin-bottom: 10px;">📄 원문</div>
        <div style="max-height: 200px; overflow-y: auto; white-space: pre-wrap; word-break: break-word; padding: 16px; border-radius: 12px; background: #f9fafb; border: 2px solid #e5e7eb; font-size: 14px; line-height: 1.6;">
${MS.ui.escapeHtml(sess.inputText || "")}
        </div>
      </div>

      <!-- Status -->
      <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin-bottom: 20px;">
        <div style="padding: 12px; border-radius: 12px; background: ${hasMatrix ? '#dcfce7' : '#fee2e2'}; border: 2px solid ${hasMatrix ? '#86efac' : '#fca5a5'};">
          <div style="font-size: 12px; color: ${hasMatrix ? '#166534' : '#991b1b'}; font-weight: 700;">
            ${hasMatrix ? '✅' : '❌'} 매트릭스 분석
          </div>
        </div>
        <div style="padding: 12px; border-radius: 12px; background: ${hasQuiz ? '#dbeafe' : '#fee2e2'}; border: 2px solid ${hasQuiz ? '#93c5fd' : '#fca5a5'};">
          <div style="font-size: 12px; color: ${hasQuiz ? '#1e40af' : '#991b1b'}; font-weight: 700;">
            ${hasQuiz ? '✅' : '❌'} 퀴즈 생성
          </div>
        </div>
      </div>

      <!-- Actions -->
      <div style="display: flex; gap: 12px;">
        <button id="msRestoreBtn" type="button" style="flex: 1; padding: 14px; border-radius: 12px; border: 2px solid #3b82f6; background: linear-gradient(135deg, #3b82f6 0%, #8b5cf6 100%); color: white; cursor: pointer; font-weight: 700; font-size: 14px; transition: all 0.2s;">
          🔄 입력 복원
        </button>
        ${hasMatrix ? `
          <button id="msViewResultsBtn" type="button" style="flex: 1; padding: 14px; border-radius: 12px; border: 2px solid #10b981; background: linear-gradient(135deg, #10b981 0%, #059669 100%); color: white; cursor: pointer; font-weight: 700; font-size: 14px; transition: all 0.2s;">
            📊 결과 보기
          </button>
        ` : ''}
        <button id="msDeleteBtn" type="button" style="padding: 14px 20px; border-radius: 12px; border: 2px solid #ef4444; background: white; color: #ef4444; cursor: pointer; font-weight: 700; transition: all 0.2s;">
          🗑️
        </button>
      </div>

      <div style="font-size: 12px; color: #9ca3af; margin-top: 16px; padding: 12px; background: #f9fafb; border-radius: 8px; border-left: 3px solid #3b82f6;">
        💡 <strong>안전 원칙:</strong> STT 녹음 중에는 입력 복원이 차단됩니다.
      </div>
    </div>
  `;

  // 닫기
  detail.querySelector("#msCloseDetailBtn").addEventListener("click", () => {
    detail.style.display = "none";
  });

  // 입력 복원
  detail.querySelector("#msRestoreBtn").addEventListener("click", () => {
    // STT 녹음 중 체크
    const sttManager = window.sttManager;
    if (sttManager && sttManager.isRecording) {
      MS.ui.toast('⚠️ 녹음 중에는 입력 복원을 할 수 없습니다. 녹음을 종료한 뒤 다시 시도해주세요.');
      return;
    }

    // appState 복원
    if (window.appState) {
      window.appState.inputText = sess.inputText || '';
      
      // textarea 동기화 (input 뷰가 활성화되어 있을 때만)
      const ta = document.querySelector("#input-text");
      if (ta) {
        ta.value = sess.inputText || '';
      }
    }

    // input 뷰로 이동
    if (window.navManager) {
      window.navManager.navTo('input');
    }

    detail.style.display = "none";
    MS.ui.toast('✅ 입력 복원 완료');
  });

  // 결과 보기
  const viewResultsBtn = detail.querySelector("#msViewResultsBtn");
  if (viewResultsBtn) {
    viewResultsBtn.addEventListener("click", () => {
      if (!window.appState) return;

      // 결과 데이터 복원
      window.appState.matrixData = sess.results.matrixData || null;
      window.appState.quizData = sess.results.quizData || null;
      window.appState.summaryLevel = sess.results.summaryLevel || 'standard';
      window.appState.displayMode = sess.results.displayMode || 'summary';

      // result 뷰로 이동
      if (window.navManager) {
        window.navManager.navTo('result');
      }

      detail.style.display = "none";
      MS.ui.toast('✅ 결과 복원 완료');
    });
  }

  // 삭제
  detail.querySelector("#msDeleteBtn").addEventListener("click", () => {
    if (!confirm(`"${sess.title}" 세션을 삭제하시겠습니까?`)) return;

    MS.storage.delete(sess.id);
    detail.style.display = "none";
    
    // 홈 화면 갱신
    if (MS.ui.isHomeView()) {
      MS.ui.renderHomeRecent();
    }

    MS.ui.toast('✅ 세션 삭제 완료');
  });
};

/** [8] 토스트 */
MS.ui.toast = function (msg) {
  let t = document.querySelector("#msToast");
  if (!t) {
    t = document.createElement("div");
    t.id = "msToast";
    t.style.cssText = `
      position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%);
      background: rgba(0,0,0,.85); color: #fff; padding: 12px 20px;
      border-radius: 12px; font-size: 14px; font-weight: 600; z-index: 9999;
      opacity: 0; transition: opacity .2s ease;
      pointer-events: none;
      box-shadow: 0 4px 16px rgba(0,0,0,.3);
    `;
    document.body.appendChild(t);
  }
  t.textContent = msg;
  t.style.opacity = "1";
  clearTimeout(MS.ui._toastTimer);
  MS.ui._toastTimer = setTimeout(() => { t.style.opacity = "0"; }, 2000);
};

/** [9] HTML escape */
MS.ui.escapeHtml = function(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
};

/** [10] 현재 뷰 체크 */
MS.ui.isHomeView = function() {
  if (window.navManager && window.navManager.getCurrentView) {
    return window.navManager.getCurrentView() === 'home';
  }
  return false;
};

/** [11] 홈 뷰에 세션 리스트 주입 */
MS.ui.injectHomeRecent = function() {
  // 홈 화면의 적절한 위치를 찾아 recent sessions를 주입
  const homeContainer = document.querySelector("#view-container");
  if (!homeContainer) return;

  // 이미 주입되어 있으면 스킵
  if (document.querySelector("#msRecentSessions")) return;

  const { recent } = MS.ui.ensureContainers();
  
  // 홈 화면 내용 다음에 삽입
  const homeContent = homeContainer.querySelector('.max-w-4xl');
  if (homeContent) {
    homeContent.appendChild(recent);
  } else {
    homeContainer.appendChild(recent);
  }
};

/** [12] 초기화 */
MS.initSessionPatch = function () {
  console.log('[MS] Session patch initializing...');
  
  const { saveBtn } = MS.ui.ensureContainers();
  
  // 저장 버튼 이벤트
  saveBtn.addEventListener("click", () => {
    console.log('[MS] Save button clicked');
    MS.saveCurrentSession();
  });

  // 홈 화면 감지 및 자동 렌더링
  if (window.navManager) {
    const originalRender = window.navManager.render;
    window.navManager.render = function() {
      originalRender.call(this);
      
      // 홈 화면이면 세션 리스트 주입 및 렌더
      if (MS.ui.isHomeView()) {
        setTimeout(() => {
          MS.ui.injectHomeRecent();
          MS.ui.renderHomeRecent();
        }, 50);
      }
    };
  }

  console.log('[MS] Session patch initialized ✓');
};

// 앱 초기화 후 실행
if (typeof window.appInitialized !== 'undefined') {
  // 이미 초기화 완료된 경우
  MS.initSessionPatch();
} else {
  // DOMContentLoaded 대기
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      setTimeout(MS.initSessionPatch, 100);
    });
  } else {
    setTimeout(MS.initSessionPatch, 100);
  }
}

console.log('[MS] Session Save Patch loaded ✓');
