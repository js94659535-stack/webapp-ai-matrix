/**********************************************************************
 * ✅ PATCH: SUMMARY PIPELINE V2 (CACHE + SINGLE INFLIGHT + DEBOUNCE + 429 BACKOFF)
 * - (level, viewType) 조합당 1회만 호출
 * - 진행 중(inflight) 중복 호출 금지
 * - 탭 전환 연타 디바운스
 * - 429는 2~3회 지수 백오프 후 중단(무한 재시도 금지)
 **********************************************************************/
(function(){
  if (window.__SUMMARY_PIPELINE_V2__) return;
  window.__SUMMARY_PIPELINE_V2__ = true;

  const sleep = (ms) => new Promise(r => setTimeout(r, ms));

  const SummaryPipelineV2 = (() => {
    const cache = new Map();      // key -> result
    const inflight = new Map();   // key -> promise
    let lastKey = null;
    let debounceTimer = null;

    function makeKey({ level, viewType, textHash }) {
      return `${level}::${viewType}::${textHash}`;
    }

    // 가벼운 해시(프론트 캐시 키용)
    function hashText(s){
      // ✅ HOTFIX: undefined 방어
      if (typeof s !== 'string') {
        console.error('[hashText] Invalid input:', typeof s, s);
        return '00000000';
      }
      let h = 2166136261;
      for (let i=0;i<s.length;i++){
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      return (h>>>0).toString(16);
    }

    async function callWithBackoff(kind, text, options){
      // 429 only: retry 2~3 times
      const maxRetry = 3;
      for (let attempt=0; attempt<maxRetry; attempt++){
        const res = await window.callEngineAPI(kind, text, options);
        if (res?.ok) return res;

        const status = res?.status || res?.httpStatus || res?.code;
        // 엔진 클라이언트가 status를 담지 않는 경우 대비: 메시지에 429 포함 체크
        const msg = String(res?.error || res?.message || '');

        if (status === 429 || msg.includes('429')) {
          const wait = 400 * Math.pow(2, attempt); // 400, 800, 1600ms
          console.warn('[SummaryPipelineV2] 429 retry after', wait, 'ms');
          await sleep(wait);
          continue;
        }
        return res; // 429 이외는 즉시 반환
      }
      return { ok:false, error:'RATE_LIMIT', message:'429 rate limited' };
    }

    async function generate({ text, level, viewType, userId }){
      const textHash = hashText(text);
      const key = makeKey({ level, viewType, textHash });

      // ✅ 캐시 있으면 즉시 반환
      if (cache.has(key)) {
        console.log('[SummaryPipelineV2] Cache hit:', key);
        return cache.get(key);
      }

      // ✅ 이미 진행 중이면 그 promise 공유
      if (inflight.has(key)) {
        console.log('[SummaryPipelineV2] Inflight shared:', key);
        return inflight.get(key);
      }

      console.log('[SummaryPipelineV2] New request:', key);

      const p = (async () => {
        try{
          const options = { mode: level, viewType, userId };
          const res = await callWithBackoff('summary', text, options);
          if (res?.ok) cache.set(key, res);
          return res;
        } finally {
          inflight.delete(key);
        }
      })();

      inflight.set(key, p);
      return p;
    }

    function renderFromCache({ text, level, viewType }){
      const textHash = hashText(text);
      const key = makeKey({ level, viewType, textHash });
      return cache.get(key) || null;
    }

    // ✅ 탭 변경에서 호출: 연타 디바운스 + 캐시 우선
    function requestOnTabChange({ text, level, viewType, userId }, onResult){
      if (!text || text.length < 5) return;

      const textHash = hashText(text);
      const key = makeKey({ level, viewType, textHash });
      lastKey = key;

      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(async () => {
        // 다른 탭으로 또 바뀌었으면 이전 요청 무시
        if (lastKey !== key) {
          console.log('[SummaryPipelineV2] Tab switched, canceling:', key);
          return;
        }

        // 캐시 먼저
        const cached = cache.get(key);
        if (cached?.ok) {
          console.log('[SummaryPipelineV2] Rendering from cache:', key);
          return onResult(cached);
        }

        // 없으면 생성
        const res = await generate({ text, level, viewType, userId });
        if (lastKey !== key) {
          console.log('[SummaryPipelineV2] Tab switched during generate, ignoring:', key);
          return;
        }
        onResult(res);
      }, 180); // 180ms 디바운스
    }

    function resetCache(){
      cache.clear();
      inflight.clear();
      console.log('[SummaryPipelineV2] Cache reset');
    }

    function getState(){
      return {
        cacheSize: cache.size,
        inflightSize: inflight.size,
        lastKey
      };
    }

    // ✅ 기존 API 호환
    return {
      async runSummaryOnce(text, level='standard', viewType='narrative', userId){
        // ✅ HOTFIX: text가 없으면 InputCore/textarea에서 강제 획득
        if (typeof text !== 'string' || !text) {
          const fromCore = window.inputCore?.getText?.();
          const fromTA = document.querySelector('textarea')?.value;
          text = (fromCore || fromTA || '');
          console.warn('[SummaryPipeline] text was undefined -> recovered:', text.length, 'chars');
        }

        if (!text || text.length < 5) {
          return { ok:false, error:'NO_TEXT', message:'입력 텍스트가 없습니다.' };
        }

        return generate({ text, level, viewType, userId });
      },
      requestOnTabChange,
      renderFromCache,
      resetCache,
      getState
    };
  })();

  window.SummaryPipeline = SummaryPipelineV2;
  console.log('[SUMMARY-PIPELINE] ✅ Patched to V2 (cache + inflight + debounce)');
})();
