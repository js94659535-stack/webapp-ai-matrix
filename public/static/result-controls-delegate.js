/* =========================================================
   ONE-BLOCK PATCH: Result Controls Click Fix (Event Delegation)
   - "요약 수준/표시 모드" 버튼이 클릭 안 먹는 문제 해결
   - 재렌더/화면이동 후에도 항상 동작 (document 이벤트 위임)
   - API 재호출 없음: state 변경 + render()만 수행
   ========================================================= */
(function MS_RESULT_CONTROLS_DELEGATE_PATCH() {
  if (window.__MS_RESULT_CONTROLS_DELEGATE_PATCH__) return;
  window.__MS_RESULT_CONTROLS_DELEGATE_PATCH__ = true;

  const log = (...a) => console.log('[RESULT-CTRLS-PATCH]', ...a);

  // 1) 버튼 활성/비활성 상태를 항상 최신 state로 맞춤
  function applyActiveState() {
    try {
      const s = window.appState || {};
      const level = s.summaryLevel || 'standard'; // brief|standard|detail
      const mode  = s.displayMode  || 'summary';  // summary|structure|mindmap

      // 컨테이너가 pointer-events none 상태면 풀어버림 (가끔 overlay/disabled class가 남음)
      const wrap = document.querySelector('[data-ms-controls-wrap="1"]') || document.querySelector('#fixed-result-controls');
      if (wrap) {
        wrap.style.pointerEvents = 'auto';
        wrap.style.opacity = '1';
      }

      // 요약수준 버튼
      document.querySelectorAll('[data-ms-action="set-level"]').forEach((btn) => {
        const v = btn.getAttribute('data-ms-value');
        const on = v === level;
        btn.classList.toggle('is-active', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');

        // Tailwind 스타일을 쓰는 경우를 대비해 대표 클래스도 같이 토글
        btn.classList.toggle('bg-blue-500', on);
        btn.classList.toggle('text-white', on);
        btn.classList.toggle('bg-gray-100', !on);
        btn.classList.toggle('text-gray-700', !on);
      });

      // 표시모드 버튼
      document.querySelectorAll('[data-ms-action="set-mode"]').forEach((btn) => {
        const v = btn.getAttribute('data-ms-value');
        const on = v === mode;
        btn.classList.toggle('is-active', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');

        btn.classList.toggle('bg-green-500', on);
        btn.classList.toggle('text-white', on);
        btn.classList.toggle('bg-gray-100', !on);
        btn.classList.toggle('text-gray-700', !on);
      });
    } catch (e) {
      console.warn('[RESULT-CTRLS-PATCH] applyActiveState failed:', e);
    }
  }

  // 2) 상태 변경 → UI 동기화 → render만 (절대 분석 API 재호출 X)
  function setSummaryLevel(next) {
    const LEVELS = ['brief', 'standard', 'detail'];
    if (!LEVELS.includes(next)) return;

    window.appState = window.appState || {};
    window.appState.summaryLevel = next;

    log('summaryLevel ->', next);

    // 기존 syncUI가 있으면 호출 (없으면 무시)
    if (typeof window.syncUI === 'function') window.syncUI();

    applyActiveState();

    // ✅ lastMatrix 재렌더
    window.MS_rerenderFromLast && window.MS_rerenderFromLast();

    // navManager.render()만 (재호출 방지)
    if (window.navManager && typeof window.navManager.render === 'function') {
      window.navManager.render();
    }
  }

  function setDisplayMode(next) {
    const MODES = ['summary', 'structure', 'mindmap'];
    if (!MODES.includes(next)) return;

    window.appState = window.appState || {};
    window.appState.displayMode = next;

    log('displayMode ->', next);

    if (typeof window.syncUI === 'function') window.syncUI();

    applyActiveState();

    // ✅ lastMatrix 재렌더
    window.MS_rerenderFromLast && window.MS_rerenderFromLast();

    if (window.navManager && typeof window.navManager.render === 'function') {
      window.navManager.render();
    }
  }

  // 3) ✅ 핵심: document 클릭 이벤트 위임 (렌더링이 바뀌어도 항상 잡힘)
  document.addEventListener('click', function (e) {
    const btn = e.target && e.target.closest
      ? e.target.closest('[data-ms-action]')
      : null;

    if (!btn) return;

    // 버튼이 disabled 처럼 보이더라도 클릭은 먹게(원인: overlay/disabled class 잔존)
    e.preventDefault();
    e.stopPropagation();

    const action = btn.getAttribute('data-ms-action');
    const value  = btn.getAttribute('data-ms-value');

    if (action === 'set-level') {
      setSummaryLevel(value);
      return;
    }
    if (action === 'set-mode') {
      setDisplayMode(value);
      return;
    }
  }, true);

  // 4) 렌더 이후 컨트롤이 갱신되도록 보정(최초 + 화면전환 후)
  //    - navManager.render가 호출될 때마다 active state 다시 적용
  (function hookRender() {
    if (!window.navManager || typeof window.navManager.render !== 'function') {
      // 조금 늦게 생길 수 있으니 재시도
      setTimeout(hookRender, 200);
      return;
    }
    if (window.__MS_RENDER_HOOKED__) return;
    window.__MS_RENDER_HOOKED__ = true;

    const _render = window.navManager.render.bind(window.navManager);
    window.navManager.render = function patchedRender() {
      const r = _render();
      // 렌더 직후 상태 반영
      setTimeout(applyActiveState, 0);
      return r;
    };

    log('✅ navManager.render hooked');
    setTimeout(applyActiveState, 0);
  })();

  log('✅ Result Controls Delegate Patch loaded');
})();
