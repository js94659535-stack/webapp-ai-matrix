/* =========================================================
   [ONE-BLOCK FRONT PATCH] /api/matrix 중복 호출 차단 + 429 안전 처리
   - 탭/렌더/입력/STT 이벤트에서 자동 분석 호출을 막고
   - 버튼 클릭(또는 명시 호출)만 허용
   - console.trace()로 중복 호출 범인 함수 추적
   ========================================================= */

(function () {
  'use strict';

  const SEL = {
    textarea: '#input-text',       // 원문 textarea
    btnAnalyze: '#btn-analyze',    // "AI 분석" 버튼 id
    result: '#ai-result',          // 결과 컨테이너 (없어도 됨)
    status: '#ai-status',          // 상태 라벨 (없으면 자동 생성)
  };

  const GUARD = {
    busy: false,
    inflightKey: null,
    inflightPromise: null,
    abort: null,
    bound: false,
    debug: true,
    lastCallAt: 0,
  };

  const $ = (s) => document.querySelector(s);

  function log(...a) { if (GUARD.debug) console.log('[MATRIX-DEDUPE]', ...a); }
  function warn(...a) { console.warn('[MATRIX-DEDUPE]', ...a); }

  function ensureStatus() {
    let el = $(SEL.status);
    if (!el) {
      const host = $(SEL.result) || document.body;
      el = document.createElement('div');
      el.id = SEL.status.replace('#', '');
      el.style.cssText = 'margin:8px 0;font-size:12px;opacity:0.9;';
      host.prepend(el);
    }
    return el;
  }

  function setUI(busy, msg) {
    const btn = $(SEL.btnAnalyze);
    const st = ensureStatus();
    if (btn) btn.disabled = !!busy;
    if (st && msg) st.textContent = msg;
    if (btn && msg && !busy) btn.textContent = 'AI 분석';
  }

  function getUserId() {
    return localStorage.getItem('userId') || 'anonymous';
  }

  function getText() {
    // 1) textarea 우선
    const ta = $(SEL.textarea);
    if (ta && typeof ta.value === 'string') return ta.value.trim();

    // 2) appState fallback
    if (window.appState && typeof window.appState.inputText === 'string') {
      return window.appState.inputText.trim();
    }

    return '';
  }

  function keyOf(userId, text) {
    // 동일 텍스트 연타/중복 호출 dedupe
    return userId + '|' + text.replace(/\s+/g, ' ').trim();
  }

  async function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

  async function requestMatrix() {
    const userId = getUserId();
    const text = getText();

    if (!text || text.length < 2) {
      setUI(false, '분석할 텍스트가 너무 짧습니다.');
      return null;
    }

    const k = keyOf(userId, text);

    // ✅ 동일 요청 in-flight 재사용
    if (GUARD.inflightKey === k && GUARD.inflightPromise) {
      log('✅ DEDUPE HIT: Reusing in-flight promise');
      return GUARD.inflightPromise;
    }

    // ✅ 중복 요청 폭주 차단
    if (GUARD.busy) {
      warn('⚠️ BUSY: Aborting previous request');
      try { GUARD.abort?.abort(); } catch {}
    }

    GUARD.busy = true;
    GUARD.inflightKey = k;
    setUI(true, '분석 중…');

    try { GUARD.abort?.abort(); } catch {}
    GUARD.abort = new AbortController();

    const run = async (retryOnce) => {
      // ✅ 호출 스택 추적: "누가 중복 호출하는지" 콘솔에서 바로 확인
      console.groupCollapsed('%c[MATRIX-DEDUPE] POST /api/matrix call', 'color:orange;font-weight:bold;font-size:14px;');
      console.log('Time:', new Date().toISOString());
      console.log('UserId:', userId);
      console.log('Text length:', text.length);
      console.log('Text preview:', text.slice(0, 100) + '...');
      console.trace('Call stack:');
      console.groupEnd();

      const res = await fetch('/api/matrix', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: GUARD.abort.signal,
        body: JSON.stringify({ text, userId })
      });

      if (res.status === 429) {
        // ✅ 서버가 내려준 Retry-After 우선
        const ra = Number(res.headers.get('Retry-After') || '0') || 60;
        const msg = `요청 제한. ${ra}s 후 재시도…`;
        log('429 Rate Limit:', ra, 'seconds');
        setUI(true, msg);
        await sleep(ra * 1000);

        if (!retryOnce) {
          log('Retrying after cooldown...');
          return run(true); // 딱 1번만 재시도
        }
        throw new Error('RATE_LIMIT(429) - Max retries exceeded');
      }

      if (!res.ok) {
        const t = await res.text().catch(() => '');
        throw new Error(`HTTP ${res.status}: ${t.slice(0, 200)}`);
      }

      return res.json();
    };

    GUARD.inflightPromise = (async () => {
      try {
        const out = await run(false);
        if (!out?.ok) {
          throw new Error(out?.error?.message || 'AI 분석 실패');
        }
        
        // ✅ 결과를 appState에 저장 (기존 로직과 동일)
        if (window.appState) {
          window.appState.matrixData = out.data;
        }
        
        setUI(false, 'AI 분석');
        log('✅ Analysis complete');
        return out.data;
      } catch (e) {
        if (String(e).includes('AbortError')) {
          log('Request aborted');
          setUI(false, 'AI 분석');
          return null;
        }
        warn('❌ Error:', e);
        setUI(false, 'AI 분석');
        throw e; // 에러를 상위로 전파 (기존 에러 처리 로직 유지)
      } finally {
        GUARD.busy = false;
        GUARD.inflightKey = null;
        GUARD.inflightPromise = null;
      }
    })();

    return GUARD.inflightPromise;
  }

  // ✅ 기존 callMatrixAPI를 requestMatrix로 교체
  // (기존 코드가 callMatrixAPI를 호출하면 자동으로 중복 차단됨)
  const originalCallMatrixAPI = window.callMatrixAPI;
  
  window.callMatrixAPI = async function(text, retryCount) {
    log('🔄 callMatrixAPI intercepted -> requestMatrix');
    // text 파라미터가 있으면 appState에 임시 저장
    if (text && window.appState) {
      window.appState.inputText = text;
    }
    return requestMatrix();
  };

  // ✅ 전역 노출 (디버깅용)
  window.requestMatrix = requestMatrix;
  window.MATRIX_GUARD = GUARD;

  log('✅ ONE-BLOCK PATCH loaded successfully');
  log('📌 Original callMatrixAPI backed up at:', originalCallMatrixAPI ? 'FOUND' : 'NOT_FOUND');
  log('📌 Intercept enabled: callMatrixAPI -> requestMatrix (with dedupe)');

})(); // end IIFE

/* ===============================
 * MATRIX INPUT SAFETY PATCH
 * =============================== */

(function MATRIX_INPUT_SAFETY() {
  console.log('[MATRIX-SAFETY] ✅ Initializing input safety patch');
  
  // 원본 requestMatrix 백업
  const _requestMatrix = window.requestMatrix;
  
  if (!_requestMatrix) {
    console.warn('[MATRIX-SAFETY] ⚠️ window.requestMatrix not found, patch deferred');
    // DOMContentLoaded 후 다시 시도
    document.addEventListener('DOMContentLoaded', function() {
      setTimeout(function() {
        if (window.requestMatrix) {
          console.log('[MATRIX-SAFETY] ✅ Retrying patch after DOMContentLoaded');
          MATRIX_INPUT_SAFETY();
        }
      }, 100);
    });
    return;
  }

  // requestMatrix 래핑
  window.requestMatrix = async function patchedRequestMatrix(payload = {}) {
    console.log('[MATRIX-SAFETY] 🔍 Checking payload:', {
      hasText: !!payload.text,
      textLength: payload.text?.length || 0,
      appStateText: window.appState?.inputText?.length || 0
    });
    
    // 1️⃣ payload.text 보정 (appState에서 가져오기)
    if (!payload.text || !payload.text.trim()) {
      if (window.appState?.inputText && window.appState.inputText.trim()) {
        console.log('[MATRIX-SAFETY] 🔧 Patching payload.text from appState.inputText');
        payload.text = window.appState.inputText;
      }
    }

    // 2️⃣ 여전히 비어 있으면 즉시 중단
    if (!payload.text || !payload.text.trim()) {
      console.error('[MATRIX-SAFETY] ❌ Empty text blocked - no valid input found');
      console.error('[MATRIX-SAFETY] ❌ payload.text:', payload.text);
      console.error('[MATRIX-SAFETY] ❌ appState.inputText:', window.appState?.inputText);
      
      // UI 피드백 (가능하면)
      if (window.alert) {
        alert('텍스트를 입력하거나 음성 녹음을 완료해주세요.');
      }
      
      return null;
    }

    console.log('[MATRIX-SAFETY] ✅ Text validated, length:', payload.text.length);
    console.log('[MATRIX-SAFETY] ✅ First 50 chars:', payload.text.slice(0, 50));

    // 원본 함수 호출
    return _requestMatrix.call(this, payload);
  };
  
  console.log('[MATRIX-SAFETY] ✅ Input safety patch applied');
})();

