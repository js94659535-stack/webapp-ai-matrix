/**
 * MODE SWITCH MONITOR PATCH
 * 
 * Purpose: mode 변경 시 API 재호출 방지 검증
 * 
 * 작동 방식:
 * 1. /api/matrix 호출 감지 및 카운팅
 * 2. mode 변경(summaryLevel/displayMode) 감지 및 로깅
 * 3. 콘솔에서 window.MODE_MONITOR로 통계 확인
 * 
 * 기대 동작:
 * - 최초 분석 버튼 클릭: 1회 API 호출 ✅
 * - mode 탭 변경(간단/표준/상세): 0회 API 호출 ✅
 * - displayMode 변경(요약/구조/마인드맵): 0회 API 호출 ✅
 */

(function() {
  'use strict';

  const MONITOR = {
    apiCallCount: 0,
    modeChangeCount: 0,
    lastApiCall: null,
    lastModeChange: null,
    history: []
  };

  // 1) /api/matrix 호출 감지
  const originalFetch = window.fetch;
  window.fetch = function(...args) {
    const url = args[0];
    
    if (typeof url === 'string' && url.includes('/api/matrix')) {
      MONITOR.apiCallCount++;
      MONITOR.lastApiCall = Date.now();
      MONITOR.history.push({
        type: 'API_CALL',
        endpoint: '/api/matrix',
        timestamp: Date.now(),
        callStack: new Error().stack.split('\n').slice(2, 5).join('\n')
      });
      
      console.log(
        '%c[MODE-MONITOR] 🌐 API 호출',
        'background: #1e40af; color: white; padding: 2px 6px; border-radius: 3px;',
        `호출 횟수: ${MONITOR.apiCallCount}`
      );
      console.trace('[MODE-MONITOR] API 호출 스택:');
    }
    
    return originalFetch.apply(this, args);
  };

  // 2) appState 변경 감지 (Proxy)
  let appStateProxy = null;
  
  function wrapAppState() {
    if (typeof window.appState !== 'object' || !window.appState) {
      setTimeout(wrapAppState, 100);
      return;
    }
    
    if (appStateProxy) return; // 이미 래핑됨
    
    const originalAppState = window.appState;
    let currentSummaryLevel = originalAppState.summaryLevel;
    let currentDisplayMode = originalAppState.displayMode;
    
    appStateProxy = new Proxy(originalAppState, {
      set(target, property, value) {
        const oldValue = target[property];
        target[property] = value;
        
        if (property === 'summaryLevel' && value !== oldValue) {
          MONITOR.modeChangeCount++;
          MONITOR.lastModeChange = Date.now();
          MONITOR.history.push({
            type: 'MODE_CHANGE',
            property: 'summaryLevel',
            oldValue,
            newValue: value,
            timestamp: Date.now()
          });
          
          console.log(
            '%c[MODE-MONITOR] 🔄 요약 수준 변경',
            'background: #059669; color: white; padding: 2px 6px; border-radius: 3px;',
            `${oldValue} → ${value}`,
            `(총 ${MONITOR.modeChangeCount}회 변경)`
          );
          
          // ✅ 검증: mode 변경 후 5초 이내 API 호출이 없어야 정상
          setTimeout(() => {
            const timeSinceChange = Date.now() - MONITOR.lastModeChange;
            const timeSinceApi = MONITOR.lastApiCall ? Date.now() - MONITOR.lastApiCall : Infinity;
            
            if (timeSinceApi < 5000 && timeSinceApi < timeSinceChange) {
              console.error(
                '%c[MODE-MONITOR] ❌ 경고: mode 변경 후 API 재호출 감지!',
                'background: #dc2626; color: white; padding: 2px 6px; border-radius: 3px; font-weight: bold;',
                `mode 변경 후 ${timeSinceApi}ms 만에 API 호출됨`
              );
            } else {
              console.log(
                '%c[MODE-MONITOR] ✅ 정상: mode 변경 시 API 재호출 없음',
                'background: #059669; color: white; padding: 2px 6px; border-radius: 3px;'
              );
            }
          }, 5000);
        }
        
        if (property === 'displayMode' && value !== oldValue) {
          MONITOR.modeChangeCount++;
          MONITOR.lastModeChange = Date.now();
          MONITOR.history.push({
            type: 'MODE_CHANGE',
            property: 'displayMode',
            oldValue,
            newValue: value,
            timestamp: Date.now()
          });
          
          console.log(
            '%c[MODE-MONITOR] 🔄 표시 모드 변경',
            'background: #7c3aed; color: white; padding: 2px 6px; border-radius: 3px;',
            `${oldValue} → ${value}`,
            `(총 ${MONITOR.modeChangeCount}회 변경)`
          );
        }
        
        return true;
      }
    });
    
    window.appState = appStateProxy;
    console.log('%c[MODE-MONITOR] ✅ 초기화 완료', 'background: #10b981; color: white; padding: 4px 8px; border-radius: 3px; font-weight: bold;');
  }
  
  wrapAppState();

  // 3) 전역 API 노출
  window.MODE_MONITOR = {
    getStats() {
      return {
        apiCallCount: MONITOR.apiCallCount,
        modeChangeCount: MONITOR.modeChangeCount,
        lastApiCall: MONITOR.lastApiCall ? new Date(MONITOR.lastApiCall).toISOString() : null,
        lastModeChange: MONITOR.lastModeChange ? new Date(MONITOR.lastModeChange).toISOString() : null
      };
    },
    
    getHistory() {
      return MONITOR.history.map(entry => ({
        ...entry,
        timestamp: new Date(entry.timestamp).toISOString()
      }));
    },
    
    reset() {
      MONITOR.apiCallCount = 0;
      MONITOR.modeChangeCount = 0;
      MONITOR.lastApiCall = null;
      MONITOR.lastModeChange = null;
      MONITOR.history = [];
      console.log('%c[MODE-MONITOR] 🔄 통계 초기화 완료', 'background: #3b82f6; color: white; padding: 2px 6px; border-radius: 3px;');
    },
    
    report() {
      console.group('%c[MODE-MONITOR] 📊 전체 리포트', 'background: #1e40af; color: white; padding: 4px 8px; border-radius: 3px; font-weight: bold;');
      console.log('API 호출 횟수:', MONITOR.apiCallCount);
      console.log('Mode 변경 횟수:', MONITOR.modeChangeCount);
      console.log('마지막 API 호출:', MONITOR.lastApiCall ? new Date(MONITOR.lastApiCall).toLocaleString() : '없음');
      console.log('마지막 Mode 변경:', MONITOR.lastModeChange ? new Date(MONITOR.lastModeChange).toLocaleString() : '없음');
      console.log('전체 히스토리:', MONITOR.history);
      console.groupEnd();
      
      // ✅ 검증 결과
      const apiPerModeChange = MONITOR.modeChangeCount > 0 ? MONITOR.apiCallCount / MONITOR.modeChangeCount : 0;
      
      if (MONITOR.modeChangeCount > 0 && apiPerModeChange <= 0.5) {
        console.log(
          '%c✅ 정상: mode 변경 시 API 재호출 없음 (효율적)',
          'background: #059669; color: white; padding: 4px 8px; border-radius: 3px; font-weight: bold;',
          `API 호출/Mode 변경 비율: ${apiPerModeChange.toFixed(2)}`
        );
      } else if (MONITOR.modeChangeCount > 0) {
        console.warn(
          '%c⚠️ 경고: mode 변경 시 API 재호출 발생 (비효율적)',
          'background: #dc2626; color: white; padding: 4px 8px; border-radius: 3px; font-weight: bold;',
          `API 호출/Mode 변경 비율: ${apiPerModeChange.toFixed(2)}`
        );
      }
    }
  };

  console.log('%c[MODE-MONITOR] 🚀 패치 로드 완료', 'background: #10b981; color: white; padding: 4px 8px; border-radius: 3px; font-weight: bold;');
  console.log('%cwindow.MODE_MONITOR.report()로 통계 확인', 'color: #3b82f6; font-weight: bold;');
})();
