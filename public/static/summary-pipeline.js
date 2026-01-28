/**********************************************************************
 * ✅ SUMMARY PIPELINE V2.1: cache + inflight + debounce + 429 backoff
 * - 캐시(레벨+뷰타입+텍스트해시)
 * - 인플라잇 중복 방지
 * - 디바운스(탭 전환 180ms)
 * - 429 백오프(지수: 400→800→1600ms) + retry-after 존중
 * - UX 우선 구현(캐시/인플라이트 우선, 탭전환 cooldown 완화)
 **********************************************************************/
(function(){
  if (window.__SUMMARY_PIPELINE_V2_1__) return;
  window.__SUMMARY_PIPELINE_V2_1__ = true;

  const sleep = (ms) => new Promise(r => setTimeout(r, ms));

  const SummaryPipelineV2_1 = (() => {
    const cache = new Map();      // key -> result
    const inflight = new Map();   // key -> promise
    const cooldown = new Map();   // key -> timestamp (3초 쿨다운)
    let debounceTimer = null;
    let debounceToken = 0;        // ✅ 디바운스 토큰(이전 Promise pending 방지)

    // ✅ 키 생성: level + viewType + textHash
    function makeKey(level, viewType, textHash) {
      return `${level}|${viewType}|${textHash}`;
    }

    // ✅ 이중 해시(FNV-1a + 단순 해시) + 길이 포함 - 충돌 확률 감소
    function hashText(s){
      if (typeof s !== 'string') {
        console.error('[hashText] Invalid input:', typeof s, s);
        return '00000000';
      }
      
      // FNV-1a 해시
      let h1 = 2166136261;
      for (let i=0; i<s.length; i++){
        h1 ^= s.charCodeAt(i);
        h1 = Math.imul(h1, 16777619);
      }
      
      // 단순 해시
      let h2 = 0;
      for (let i=0; i<s.length; i++) {
        h2 = ((h2 << 5) - h2) + s.charCodeAt(i);
        h2 |= 0;
      }
      
      // 길이 포함 (충돌 방지)
      const len = s.length.toString(36);
      return `${(h1>>>0).toString(16)}-${(h2>>>0).toString(16)}-${len}`;
    }

    // ✅ 텍스트 복구: 입력 텍스트를 textarea 또는 window.InputCore에서 확실히 확보
    function recoverText(passedText) {
      if (typeof passedText === 'string' && passedText.trim()) {
        return passedText;
      }
      
      // ✅ 오타 수정: window.inputCore -> window.InputCore
      const fromCore = window.InputCore?.getText?.();
      if (fromCore && fromCore.trim()) {
        console.warn('[recoverText] Recovered from InputCore:', fromCore.length, 'chars');
        return fromCore;
      }
      
      // textarea에서 시도
      const ta = document.querySelector('textarea');
      const fromTA = ta?.value || '';
      if (fromTA.trim()) {
        console.warn('[recoverText] Recovered from textarea:', fromTA.length, 'chars');
        return fromTA;
      }
      
      console.error('[recoverText] Failed to recover text');
      return '';
    }

    // ✅ 쿨다운 체크: 과도한 호출 방지 (탭전환 시 완화)
    function cooldownAllowed(key, windowMs = 3000) {
      const last = cooldown.get(key);
      if (!last) return true;
      const elapsed = Date.now() - last;
      return elapsed >= windowMs;
    }

    // ✅ 429 백오프: 최대 3회 재시도, 서버의 retryAfterSec 우선 반영
    async function callWithBackoff(kind, text, options){
      const maxRetry = 3;
      
      // ✅ 핵심 수정: 실제 입력 텍스트 강제 추출
      const inputText =
        options?.text ||
        window.appState?.inputText ||
        document.querySelector('#user-input')?.value ||
        text ||
        '';
      
      // ✅ 방어 코드: inputText 검증 (사고 방지)
      if (!inputText || typeof inputText !== 'string') {
        console.error('[SummaryPipeline] ❌ inputText invalid:', {
          type: typeof inputText,
          value: inputText,
          options_text: options?.text,
          appState_text: window.appState?.inputText
        });
        throw new Error('[SummaryPipeline] inputText invalid: must be non-empty string');
      }
      
      // ✅ 디버그 로그 (당분간 유지 - 안정화 후 제거)
      console.log('[SummaryPipeline] callWithBackoff - inputText length:', inputText.length);
      
      for (let attempt=0; attempt<maxRetry; attempt++){
        // ✅ 핵심: inputText를 첫 번째 인자로 전달
        // ⚠️ 규칙: callEngineAPI(text, options)
        //    → text는 절대 options 안에서 다시 만들지 않는다
        const res = await window.callEngineAPI(inputText, options);
        if (res?.ok) return res;

        const status = res?.status || res?.httpStatus || res?.code;
        const msg = String(res?.error || res?.message || '');

        if (status === 429 || msg.includes('429')) {
          // 서버가 제공한 retryAfterSec 우선 사용
          const retryAfterSec = res?.error?.retryAfterSec || res?.retryAfterSec || 0;
          const wait = retryAfterSec > 0 
            ? retryAfterSec * 1000 
            : 400 * Math.pow(2, attempt); // 400, 800, 1600ms (지수 백오프)
          
          console.warn(`[SummaryPipeline] 429 retry ${attempt+1}/${maxRetry} after ${wait}ms`);
          await sleep(wait);
          continue;
        }
        return res; // 429 이외는 즉시 반환
      }
      return { ok:false, error:'RATE_LIMIT', message:'429 rate limited after 3 retries' };
    }

    // ✅ 생성: 캐시/인플라이트/쿨다운 관리
    async function generate({ text, level, viewType, userId }){
      text = recoverText(text); // 텍스트 복구
      if (!text || text.length < 5) {
        return { ok:false, error:'NO_TEXT', message:'입력 텍스트가 없습니다.' };
      }

      const textHash = hashText(text);
      const key = makeKey(level, viewType, textHash);

      // ✅ 캐시 있으면 즉시 반환
      if (cache.has(key)) {
        console.log('[SummaryPipeline] Cache hit:', key);
        return cache.get(key);
      }

      // ✅ 이미 진행 중이면 그 promise 공유
      if (inflight.has(key)) {
        console.log('[SummaryPipeline] Inflight shared:', key);
        return inflight.get(key);
      }

      // ✅ 쿨다운 체크 (3초)
      if (!cooldownAllowed(key, 3000)) {
        console.log('[SummaryPipeline] Cooldown active:', key);
        return { ok:false, error:'COOLDOWN', message:'잠시 후 다시 시도하세요.' };
      }

      console.log('[SummaryPipeline] New request:', key);
      cooldown.set(key, Date.now());

      const p = (async () => {
        try{
          // ✅ 핵심 수정: text를 options에 명시적으로 포함
          const options = { text, mode: level, viewType, userId };
          const res = await callWithBackoff('summary', text, options);
          if (res?.ok) {
            cache.set(key, res);
          }
          return res;
        } finally {
          inflight.delete(key);
        }
      })();

      inflight.set(key, p);
      return p;
    }

    // ✅ 디바운스 생성: 탭 전환용
    async function generateDebounced({ text, level, viewType, userId, debounceMs = 180 }){
      const token = ++debounceToken; // 토큰 증가

      return new Promise((resolve, reject) => {
        if (debounceTimer) clearTimeout(debounceTimer);
        
        debounceTimer = setTimeout(async () => {
          // 토큰이 다르면 취소됨 (다른 요청이 들어옴)
          if (token !== debounceToken) {
            console.log('[SummaryPipeline] Debounced request canceled (token mismatch)');
            reject(new Error('DEBOUNCE_CANCELED'));
            return;
          }

          try {
            const res = await generate({ text, level, viewType, userId });
            resolve(res);
          } catch (err) {
            reject(err);
          }
        }, debounceMs);
      });
    }

    function renderFromCache({ text, level, viewType }){
      text = recoverText(text);
      const textHash = hashText(text);
      const key = makeKey(level, viewType, textHash);
      return cache.get(key) || null;
    }

    // ✅ 탭 변경에서 호출: 연타 디바운스 + 캐시 우선
    function requestOnTabChange({ text, level, viewType, userId }, onResult){
      text = recoverText(text);
      if (!text || text.length < 5) return;

      const textHash = hashText(text);
      const key = makeKey(level, viewType, textHash);

      // ✅ 캐시 먼저 확인 (디바운스 없이 즉시 반환)
      const cached = cache.get(key);
      if (cached?.ok) {
        console.log('[SummaryPipeline] Tab change - cache hit:', key);
        onResult(cached);
        return;
      }

      // ✅ 인플라이트 확인 (진행 중이면 대기)
      if (inflight.has(key)) {
        console.log('[SummaryPipeline] Tab change - inflight wait:', key);
        inflight.get(key).then(onResult).catch(err => {
          console.error('[SummaryPipeline] Tab change - inflight error:', err);
        });
        return;
      }

      // ✅ 쿨다운 완화: 탭 전환은 250ms만 대기 (3초 아님)
      const lastTime = cooldown.get(key);
      if (lastTime && (Date.now() - lastTime) < 250) {
        console.log('[SummaryPipeline] Tab change - cooldown skip (too soon)');
        return;
      }

      // ✅ 디바운스 생성 (180ms)
      generateDebounced({ text, level, viewType, userId, debounceMs: 180 })
        .then(onResult)
        .catch(err => {
          if (err.message !== 'DEBOUNCE_CANCELED') {
            console.error('[SummaryPipeline] Tab change - debounce error:', err);
          }
        });
    }

    function resetCache(){
      cache.clear();
      inflight.clear();
      cooldown.clear();
      debounceToken = 0;
      console.log('[SummaryPipeline] Cache reset');
    }

    function getState(){
      return {
        cacheSize: cache.size,
        inflightSize: inflight.size,
        cooldownSize: cooldown.size,
        debounceToken
      };
    }

    // ✅ 기존 API 호환
    return {
      async runSummaryOnce(text, level='standard', viewType='narrative', userId){
        return generate({ text, level, viewType, userId });
      },
      requestOnTabChange,
      renderFromCache,
      resetCache,
      getState
    };
  })();

  window.SummaryPipeline = SummaryPipelineV2_1;
  console.log('[SUMMARY-PIPELINE] ✅ V2.1 loaded (cache + inflight + debounce + 429 backoff)');
})();
