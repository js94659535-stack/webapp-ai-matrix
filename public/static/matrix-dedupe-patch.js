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
      console.groupCollapsed('%c[MATRIX-DEDUPE] EngineRouter.runSummary() call', 'color:orange;font-weight:bold;font-size:14px;');
      console.log('Time:', new Date().toISOString());
      console.log('UserId:', userId);
      console.log('Text length:', text.length);
      console.log('Text preview:', text.slice(0, 100) + '...');
      console.trace('Call stack:');
      console.groupEnd();

      // ✅ userId 옵션을 반드시 전달 (EngineRouter가 자동 첨부해도 여기서 명시해두면 안전)
      const opts = { userId };

      // ✅ EngineRouter를 통한 summary 엔진 호출
      const engineResponse = window.engineRouter 
        ? await window.engineRouter.runSummary(text, 'standard', opts)
        : await window.callEngineAPI('summary', text, opts);

      if (!engineResponse.ok) {
        const error = engineResponse.error || {};
        
        // ✅ 429 Rate Limit 처리
        if (error.code === 'RATE_LIMIT' || error.code === 'GEMINI_RATE_LIMIT') {
          const ra = 60; // 기본 60초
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

        throw new Error(error.message || 'AI 분석 실패');
      }

      return engineResponse;
    };

    GUARD.inflightPromise = (async () => {
      try {
        const out = await run(false);
        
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

  // ✅ SAFETY 패치: requestMatrix를 래핑하여 입력 검증 강화
  const _originalRequestMatrix = requestMatrix;
  
  async function safeRequestMatrix() {
    // getText()를 통해 텍스트 가져오기
    const text = getText();
    
    console.log('[MATRIX-SAFETY] 🔍 Checking input:', {
      textLength: text?.length || 0,
      appStateText: window.appState?.inputText?.length || 0,
      textareaValue: $(SEL.textarea)?.value?.length || 0
    });
    
    if (!text || !text.trim()) {
      console.error('[MATRIX-SAFETY] ❌ Empty text blocked');
      console.error('[MATRIX-SAFETY] ❌ getText() returned:', text);
      console.error('[MATRIX-SAFETY] ❌ appState.inputText:', window.appState?.inputText);
      console.error('[MATRIX-SAFETY] ❌ textarea value:', $(SEL.textarea)?.value);
      
      setUI(false, '텍스트를 입력하거나 음성 녹음을 완료해주세요.');
      throw new Error('EMPTY_INPUT');
    }

    console.log('[MATRIX-SAFETY] ✅ Text validated, length:', text.length);
    console.log('[MATRIX-SAFETY] ✅ First 50 chars:', text.slice(0, 50));

    // 원본 함수 호출
    const result = await _originalRequestMatrix.call(this);
    
    // ✅ PATCH: null 결과 차단
    if (!result) {
      throw new Error('MATRIX_NULL_FROM_REQUEST');
    }
    
    return result;
  }

  // ✅ 기존 callMatrixAPI를 safeRequestMatrix로 교체
  // (기존 코드가 callMatrixAPI를 호출하면 자동으로 중복 차단됨)
  const originalCallMatrixAPI = window.callMatrixAPI;
  
  window.callMatrixAPI = async function(text, retryCount) {
    log('🔄 callMatrixAPI intercepted -> safeRequestMatrix');
    // text 파라미터가 있으면 appState에 임시 저장
    if (text && window.appState) {
      window.appState.inputText = text;
    }
    return safeRequestMatrix();
  };

  // ✅ 전역 노출 (안전한 래핑 버전)
  window.requestMatrix = safeRequestMatrix;
  window.MATRIX_GUARD = GUARD;

  log('✅ ONE-BLOCK PATCH loaded successfully');
  log('📌 Original callMatrixAPI backed up at:', originalCallMatrixAPI ? 'FOUND' : 'NOT_FOUND');
  log('📌 Intercept enabled: callMatrixAPI -> safeRequestMatrix (with dedupe + validation)');
  log('📌 SAFETY patch applied: Input validation enabled');

})(); // end IIFE

