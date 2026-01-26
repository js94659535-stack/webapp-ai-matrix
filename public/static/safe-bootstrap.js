/**
 * SAFE BOOTSTRAP PATTERN
 * 
 * Purpose: init 실패 시에도 버튼 동작 보장
 * 
 * 핵심 원리:
 * 1. app.js보다 먼저 로드되어 최소한의 핸들러 준비
 * 2. data-action 기반 전역 이벤트 위임
 * 3. init 성공 여부와 무관하게 핵심 기능 보장
 * 4. PATCH 충돌 시에도 앱 멈춤 방지
 */

(function() {
  'use strict';
  
  console.log('[SAFE-BOOTSTRAP] ✅ Initializing safe bootstrap pattern');

  // ============================================
  // 1. 전역 액션 핸들러
  // ============================================
  window.handleAction = function(action, event) {
    console.log('[SAFE-BOOTSTRAP] Action triggered:', action);
    
    try {
      switch (action) {
        // ✅ 학습 시작
        case 'start-study':
          if (window.navManager) {
            window.navManager.navTo('home');
          } else {
            console.warn('[SAFE-BOOTSTRAP] navManager not ready, fallback to reload');
            window.location.reload();
          }
          break;

        // ✅ 분석 시작
        case 'analyze':
          if (window.startAnalysis) {
            window.startAnalysis();
          } else if (window.navManager) {
            window.navManager.navTo('processing');
          } else {
            console.warn('[SAFE-BOOTSTRAP] Analysis handler not ready');
            alert('앱이 아직 준비되지 않았습니다. 페이지를 새로고침해주세요.');
          }
          break;

        // ✅ 홈으로
        case 'go-home':
          if (window.navManager) {
            window.navManager.navHome();
          } else {
            window.location.href = '/';
          }
          break;

        // ✅ 뒤로가기
        case 'go-back':
          if (window.navManager) {
            window.navManager.navBack();
          } else {
            window.history.back();
          }
          break;

        // ✅ 앞으로가기
        case 'go-forward':
          if (window.navManager) {
            window.navManager.navForward();
          } else {
            window.history.forward();
          }
          break;

        // ✅ 결과 저장
        case 'save-result':
          if (window.saveResult) {
            window.saveResult();
          } else {
            console.warn('[SAFE-BOOTSTRAP] Save handler not ready');
            alert('저장 기능이 준비되지 않았습니다.');
          }
          break;

        // ✅ 도움말
        case 'show-help':
          if (window.showHelp) {
            window.showHelp();
          } else {
            alert('사용법:\n1. 텍스트를 입력하거나 음성으로 녹음합니다\n2. "분석하기" 버튼을 클릭합니다\n3. 요약, 구조, 마인드맵 결과를 확인합니다');
          }
          break;

        default:
          console.warn('[SAFE-BOOTSTRAP] Unknown action:', action);
      }
    } catch (error) {
      console.error('[SAFE-BOOTSTRAP] Action handler error:', error);
      alert('오류가 발생했습니다: ' + error.message);
    }
  };

  // ============================================
  // 2. 이벤트 위임 (document 레벨)
  // ============================================
  document.addEventListener('click', function(event) {
    // data-action 속성이 있는 요소 찾기 (버블링 활용)
    let target = event.target;
    while (target && target !== document) {
      if (target.dataset && target.dataset.action) {
        event.preventDefault();
        window.handleAction(target.dataset.action, event);
        return;
      }
      target = target.parentElement;
    }
  }, true); // capture phase에서 실행 (최우선)

  // ============================================
  // 3. 강제 부트스트랩 (DOMContentLoaded 타임아웃)
  // ============================================
  let bootstrapTimeout = setTimeout(function() {
    console.warn('[SAFE-BOOTSTRAP] ⚠️ Bootstrap timeout - forcing emergency init');
    
    // app.js의 bootstrapApp이 실행 안 됐으면 강제 실행
    if (!window.__BOOTSTRAPPED__ && typeof window.bootstrapApp === 'function') {
      console.log('[SAFE-BOOTSTRAP] Forcing bootstrapApp...');
      try {
        window.bootstrapApp();
      } catch (e) {
        console.error('[SAFE-BOOTSTRAP] Force bootstrap failed:', e);
      }
    }
  }, 3000); // 3초 내에 부트스트랩 안 되면 강제 실행

  // DOMContentLoaded 시 타임아웃 취소
  document.addEventListener('DOMContentLoaded', function() {
    clearTimeout(bootstrapTimeout);
    console.log('[SAFE-BOOTSTRAP] ✅ DOMContentLoaded - bootstrap timeout cleared');
  });

  // ============================================
  // 4. 에러 전역 캐치 (JS 에러로 앱 멈춤 방지)
  // ============================================
  window.addEventListener('error', function(event) {
    console.error('[SAFE-BOOTSTRAP] Global error caught:', event.error);
    
    // PATCH 스크립트 에러는 무시하고 계속 진행
    if (event.filename && (
      event.filename.includes('matrix-dedupe-patch') ||
      event.filename.includes('ms-session-patch') ||
      event.filename.includes('mode-switch-monitor')
    )) {
      console.warn('[SAFE-BOOTSTRAP] PATCH script error - continuing anyway');
      event.preventDefault(); // 에러 전파 중단
      return false;
    }
  });

  // ============================================
  // 5. 초기화 상태 모니터링
  // ============================================
  window.SAFE_BOOTSTRAP = {
    isReady: function() {
      return !!(window.navManager && window.appState);
    },
    
    getStatus: function() {
      return {
        bootstrapped: window.__BOOTSTRAPPED__ || false,
        navManager: !!window.navManager,
        appState: !!window.appState,
        matrixDedupe: typeof window.MATRIX_DEDUPE !== 'undefined',
        modeMonitor: typeof window.MODE_MONITOR !== 'undefined',
        timestamp: new Date().toISOString()
      };
    },
    
    forceInit: function() {
      console.log('[SAFE-BOOTSTRAP] Force init requested by user');
      if (typeof window.bootstrapApp === 'function') {
        window.bootstrapApp();
      } else {
        console.error('[SAFE-BOOTSTRAP] bootstrapApp function not found');
      }
    }
  };

  console.log('[SAFE-BOOTSTRAP] ✅ Safe bootstrap pattern ready');
  console.log('[SAFE-BOOTSTRAP] Status:', window.SAFE_BOOTSTRAP.getStatus());
})();
