/**********************************************************************
 * SUMMARY PIPELINE v2 (ONE CHUNK REPLACE)
 * 목표:
 *  - Level(brief/standard/detail) × Display(summary/structure/mindmap) 완전 분리
 *  - 초기에는 "현재 선택 상태 1개만" 생성
 *  - 탭 변경 시: 캐시에 있으면 즉시 렌더 / 없으면 그 조합만 추가 생성 (Lazy Generate)
 *  - 요약률(남기는 비율): brief 30%, standard 40%, detail 50% (±2% 허용)
 *  - STT(InputCore)/HistoryStack/navManager/resultUI 불변 유지
 **********************************************************************/

(function(){
  if (window.__SUMMARY_PIPELINE_V2__) return;
  window.__SUMMARY_PIPELINE_V2__ = true;

  const LOG = (...args) => console.log('[SUMMARY-PIPELINE]', ...args);
  const WARN = (...args) => console.warn('[SUMMARY-PIPELINE]', ...args);
  const ERR = (...args) => console.error('[SUMMARY-PIPELINE]', ...args);

  // --------------------------------------------
  // Config: Level/Display, 요약률(남기는 비율) + 허용오차
  // --------------------------------------------
  const LEVELS = ['brief','standard','detail'];
  const DISPLAYS = ['summary','structure','mindmap'];

  // "남기는 비율" (원문 대비 남길 비율)
  // brief: 30% 남김, standard: 40% 남김, detail: 50% 남김
  const KEEP_RATIO = {
    brief: 0.30,
    standard: 0.40,
    detail: 0.50
  };

  const TOL = 0.02; // ±2%

  // 엔진 모드 매핑 (서버/엔진이 쓰는 모드 명칭에 맞춤)
  // 현재 앱 로그에서 resultUI mode: simple/standard/detail 형태를 쓰고 있어
  const ENGINE_MODE = {
    brief: 'simple',
    standard: 'standard',
    detail: 'detail'
  };

  // resultUI viewType 매핑 (narrative/structured/mindmap)
  const VIEW_TYPE = {
    summary: 'narrative',
    structure: 'structured',
    mindmap: 'mindmap'
  };

  // --------------------------------------------
  // Utils
  // --------------------------------------------
  function clamp(n, min, max){ return Math.max(min, Math.min(max, n)); }

  // 공백 제거한 길이를 "대략적 글자수"로 사용 (한글 친화)
  function countKoreanFriendlyChars(s){
    return String(s || '').replace(/\s+/g,'').length;
  }

  function getUserIdSafe(){
    // engine-router에 구현된 getUserIdSafe가 있다면 그걸 쓰고 싶지만,
    // 여기서는 안전하게 동일 우선순위로 재구현(의존 최소화)
    try {
      if (window.msSession?.getUserId) {
        const id = window.msSession.getUserId();
        if (id) return id;
      }
      if (window.appState?.userId) return window.appState.userId;
      const localId = localStorage.getItem('userId');
      if (localId) return localId;
    } catch (_) {}
    return 'anonymous';
  }

  function getAppState(){
    window.appState = window.appState || {};
    // 기본값 보정
    if (!window.appState.summaryLevel) window.appState.summaryLevel = 'standard';
    if (!window.appState.displayMode) window.appState.displayMode = 'summary';
    return window.appState;
  }

  function getCurrentLevel(){
    const s = getAppState().summaryLevel;
    return LEVELS.includes(s) ? s : 'standard';
  }

  function getCurrentDisplay(){
    const s = getAppState().displayMode;
    return DISPLAYS.includes(s) ? s : 'summary';
  }

  // 입력 텍스트 공급원 우선순위: InputCore -> textarea(#input-text) -> appState.lastSourceText
  function getSourceText(){
    const st = getAppState();

    if (window.inputCore?.getText) {
      const t = window.inputCore.getText();
      if (t && t.trim().length) return t;
    }

    const ta = document.getElementById('input-text');
    if (ta?.value && ta.value.trim().length) return ta.value;

    if (st.lastSourceText && st.lastSourceText.trim().length) return st.lastSourceText;

    return '';
  }

  function computeTargets(originalText, level){
    const base = Math.max(50, countKoreanFriendlyChars(originalText));
    const keep = KEEP_RATIO[level] ?? 0.40;

    // 남길 글자수 목표: base * keep (±2%)
    const min = Math.floor(base * clamp(keep - TOL, 0.05, 0.95));
    const max = Math.ceil (base * clamp(keep + TOL, 0.05, 0.95));

    return { base, keep, minChars: min, maxChars: max };
  }

  function cacheKey(level, display){
    return `${level}::${display}`;
  }

  // --------------------------------------------
  // Cache & State
  // --------------------------------------------
  const state = {
    // 원문(입력) 캐싱: 탭 전환 시에도 "같은 원문" 기준으로 조합 캐시 유지
    sourceText: '',
    sourceSig: '',

    // key(level::display) -> engineResultNormalized
    cache: new Map(),

    // in-flight dedupe
    inflight: new Map(),

    // last rendered
    lastKey: null,

    // resultUI hook mounted?
    hooked: false
  };

  function makeSourceSig(text){
    // 너무 무거운 해시 없이 길이+앞/뒤 일부로 시그니처
    const s = String(text || '');
    const len = s.length;
    const head = s.slice(0, 80);
    const tail = s.slice(Math.max(0, len - 80));
    return `${len}::${head}::${tail}`;
  }

  function resetAllCache(){
    state.cache.clear();
    state.inflight.clear();
    state.lastKey = null;
  }

  // --------------------------------------------
  // Engine Call
  // --------------------------------------------
  async function callSummaryEngine({ text, level, display }){
    const mode = ENGINE_MODE[level] || 'standard';
    const viewType = VIEW_TYPE[display] || 'narrative';
    const targets = computeTargets(text, level);

    // 엔진에 "타깃 범위"를 options로 넘겨서, 서버 프롬프트에서 의미단위로 맞추게 유도
    const options = {
      userId: getUserIdSafe(),
      level,                       // ✅ Backend 인식용: brief/standard/detail
      display,                     // ✅ Backend 인식용: summary/structure/mindmap
      language: 'ko',              // ✅ 언어 명시
      summaryLevel: level,         // brief/standard/detail (호환성)
      displayMode: display,        // summary/structure/mindmap (호환성)
      viewType,                    // narrative/structured/mindmap
      targetKeepRatio: targets.keep,
      targetMinChars: targets.minChars,
      targetMaxChars: targets.maxChars,
      // 디버그용
      __meta: {
        baseChars: targets.base,
        keep: targets.keep,
        tol: TOL
      }
    };

    LOG('Engine request', { level, display, mode, viewType, targets });

    // 우선 engineRouter 사용 (이미 userId 자동첨부/라우팅 체계 있음)
    if (window.engineRouter?.runSummary) {
      return window.engineRouter.runSummary(text, mode, options);
    }

    // 폴백
    if (window.callEngineAPI) {
      return window.callEngineAPI('summary', text, { mode, viewType, ...options });
    }

    throw new Error('ENGINE_UNAVAILABLE');
  }

  // --------------------------------------------
  // Normalize Result -> resultUI.render()에 안정적으로 넣을 형태
  // --------------------------------------------
  function normalizeEngineResponse(resp, level, display){
    // resp가 {ok, data}이든, {result}이든 변형에 강하게 처리
    const ok = !!resp?.ok;
    const data = resp?.data ?? resp?.result ?? resp;

    // resultUI가 mode/viewType을 내부에서 쓰고 있어도,
    // 여기서 명시해주면 UI 상태 동기화에 유리
    return {
      ok,
      kind: 'summary',
      mode: ENGINE_MODE[level] || 'standard',
      viewType: VIEW_TYPE[display] || 'narrative',
      summaryLevel: level,
      displayMode: display,
      data
    };
  }

  function renderNormalized(normalized){
    if (!window.resultUI?.render) {
      WARN('resultUI not ready - cannot render now');
      return;
    }
    window.resultUI.render(normalized);
  }

  // --------------------------------------------
  // Public pipeline functions
  // --------------------------------------------
  async function ensureComboGenerated({ text, level, display }){
    const key = cacheKey(level, display);

    // 이미 캐시
    if (state.cache.has(key)) return state.cache.get(key);

    // in-flight dedupe
    if (state.inflight.has(key)) return state.inflight.get(key);

    const p = (async () => {
      const resp = await callSummaryEngine({ text, level, display });
      const normalized = normalizeEngineResponse(resp, level, display);

      if (!normalized.ok) {
        const err = normalized?.data?.error || normalized?.data?.message || 'SUMMARY_ENGINE_FAILED';
        throw new Error(err);
      }

      state.cache.set(key, normalized);
      return normalized;
    })().finally(() => {
      state.inflight.delete(key);
    });

    state.inflight.set(key, p);
    return p;
  }

  async function renderCurrentFromCacheOrGenerate(){
    const text = state.sourceText || getSourceText();
    if (!text || !text.trim().length) throw new Error('EMPTY_TEXT');

    const level = getCurrentLevel();
    const display = getCurrentDisplay();
    const key = cacheKey(level, display);

    // 캐시 있으면 즉시 렌더
    if (state.cache.has(key)) {
      const normalized = state.cache.get(key);
      state.lastKey = key;
      renderNormalized(normalized);
      return normalized;
    }

    // 없으면 해당 조합만 생성
    const normalized = await ensureComboGenerated({ text, level, display });
    state.lastKey = key;
    renderNormalized(normalized);
    return normalized;
  }

  async function runSummaryOnce(){
    // "분석" 버튼 클릭 시점: 현재 선택된 1개 조합만 생성
    const text = getSourceText();
    if (!text || !text.trim().length) {
      WARN('No text to summarize');
      return { ok: false, error: 'EMPTY_TEXT' };
    }

    const sig = makeSourceSig(text);
    const isNewSource = (sig !== state.sourceSig);

    // 원문이 바뀌면 캐시 초기화 (다른 입력에 이전 캐시 섞이면 안 됨)
    if (isNewSource) {
      resetAllCache();
      state.sourceText = text;
      state.sourceSig = sig;
      getAppState().lastSourceText = text;
    } else {
      state.sourceText = text;
      getAppState().lastSourceText = text;
    }

    LOG('Starting summary pipeline...', { len: text.length, level: getCurrentLevel(), display: getCurrentDisplay() });

    try {
      const normalized = await renderCurrentFromCacheOrGenerate();
      LOG('✅ Summary pipeline complete');
      return normalized;
    } catch (e) {
      ERR('❌ Summary pipeline failed:', e);
      return { ok: false, error: String(e?.message || e) };
    }
  }

  function renderFromCache(){
    try {
      const level = getCurrentLevel();
      const display = getCurrentDisplay();
      const key = cacheKey(level, display);
      if (!state.cache.has(key)) return false;
      renderNormalized(state.cache.get(key));
      state.lastKey = key;
      return true;
    } catch (e) {
      return false;
    }
  }

  function resetCache(){
    resetAllCache();
    state.sourceText = '';
    state.sourceSig = '';
  }

  function getState(){
    return {
      sourceSig: state.sourceSig,
      sourceLen: state.sourceText?.length || 0,
      cacheKeys: Array.from(state.cache.keys()),
      inflightKeys: Array.from(state.inflight.keys()),
      currentLevel: getCurrentLevel(),
      currentDisplay: getCurrentDisplay(),
      lastKey: state.lastKey
    };
  }

  // --------------------------------------------
  // Auto-hook: resultUI state changes -> lazy-generate if needed
  // --------------------------------------------
  function hookResultUIOnce(){
    if (state.hooked) return;
    if (!window.resultUI?.onStateChanged) return;

    window.resultUI.onStateChanged(async () => {
      // result view에서만 작동시키고 싶다면 조건 추가 가능
      // 지금은: 탭 변경이 감지되면 "캐시 렌더 or 생성"을 시도
      try {
        // 원문이 없으면 아무것도 안 함
        const t = state.sourceText || getSourceText();
        if (!t || !t.trim().length) return;

        // 원문 시그니처가 다르면(입력이 바뀌었는데) 캐시 혼합 방지
        const sig = makeSourceSig(t);
        if (sig !== state.sourceSig) return;

        await renderCurrentFromCacheOrGenerate();
      } catch (e) {
        // 탭 변경만으로 에러가 UI를 깨면 안 되므로 조용히 로깅
        WARN('Lazy-generate on tab change skipped/failed:', e?.message || e);
      }
    });

    state.hooked = true;
    LOG('✅ resultUI.onStateChanged hook installed');
  }

  // DOM 로드 후 resultUI 생성 타이밍이 뒤일 수 있으니 약간 기다렸다가 후킹
  function bootHook(){
    let tries = 0;
    const t = setInterval(() => {
      tries++;
      hookResultUIOnce();
      if (state.hooked || tries > 40) clearInterval(t);
    }, 100);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootHook);
  } else {
    bootHook();
  }

  // --------------------------------------------
  // Expose
  // --------------------------------------------
  window.SummaryPipeline = {
    runSummaryOnce,     // 분석 버튼에서 1회 호출용
    renderFromCache,    // 현재 탭 조합 캐시 렌더
    resetCache,         // 캐시 리셋
    getState            // 상태 확인
  };

  LOG('Loaded - window.SummaryPipeline available');
  LOG('Available methods:');
  LOG('  - SummaryPipeline.runSummaryOnce()');
  LOG('  - SummaryPipeline.renderFromCache()');
  LOG('  - SummaryPipeline.resetCache()');
  LOG('  - SummaryPipeline.getState()');
})();
