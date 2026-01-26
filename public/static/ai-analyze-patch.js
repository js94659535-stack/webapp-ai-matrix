/* =========================================================
   [ONE-BLOCK PATCH] 분석 중복 호출 완전 차단 + 429 안전 처리
   - requestAnalyze()만이 네트워크 분석 호출을 수행한다.
   - renderAiResult()는 결과 렌더만 한다(절대 analyze 호출 금지).
   - 이벤트 중복 바인딩 방지(once binding)
   - In-flight dedupe(동일 요청/연타/탭전환 중복 차단)
   - 429 처리: Retry-After 우선 + 단일 백오프(Abort/락 포함)
   ========================================================= */

(function() {
  'use strict';

  /* ---------- 0) 프로젝트 DOM id 매핑 ---------- */
  const UI = {
    textarea: '#input-text',      // 원문 textarea
    btnAnalyze: '#btn-analyze',   // "AI 분석" 버튼
    status: '#ai-status',         // 상태 텍스트 영역
    result: '#ai-result'          // 결과 출력 컨테이너
  };

  /* ---------- 1) 전역 상태(중복 방지의 핵심) ---------- */
  const AI_GUARD = {
    busy: false,
    inflightKey: null,
    inflightPromise: null,
    abort: null,
    cooldownTimer: null,
    retryCount: 0,
    lastReqAt: 0,
    debug: true
  };

  function $(sel) { return document.querySelector(sel); }

  function ensureStatusEl() {
    let el = $(UI.status);
    if (!el) {
      const host = $(UI.result) || document.body;
      el = document.createElement('div');
      el.id = UI.status.replace('#','');
      el.style.cssText = 'margin:8px 0;font-size:12px;opacity:0.9;';
      host.prepend(el);
    }
    return el;
  }

  function setUi(isBusy, label) {
    const btn = $(UI.btnAnalyze);
    const st = ensureStatusEl();
    if (btn) {
      btn.disabled = !!isBusy;
      btn.style.opacity = isBusy ? '0.6' : '';
      btn.style.cursor = isBusy ? 'not-allowed' : '';
      if (label) btn.textContent = label;
    }
    if (st && label) st.textContent = label;
  }

  function log(...args) { if (AI_GUARD.debug) console.log('[AI-PATCH]', ...args); }
  function warn(...args) { console.warn('[AI-PATCH]', ...args); }

  function stableStringify(obj) {
    const keys = Object.keys(obj).sort();
    const o = {};
    for (const k of keys) o[k] = obj[k];
    return JSON.stringify(o);
  }

  /* ---------- 2) 핵심: 분석 요청은 requestAnalyze()에서만 ---------- */
  async function requestAnalyze(opts = {}) {
    const textarea = $(UI.textarea);
    const userId = localStorage.getItem('userId') || 'anon-' + Math.random().toString(36).slice(2, 9);
    const text = (opts.text ?? (textarea ? textarea.value : '')).trim();
    const mode = opts.mode ?? 'standard';

    // (A) 빈값/너무짧음 방지
    if (!text || text.length < 2) {
      setUi(false, '분석할 텍스트가 너무 짧습니다.');
      return null;
    }

    // (B) 동일 요청 key 생성 → dedupe
    const payload = { userId, text, mode };
    const reqKey = stableStringify(payload);

    // (C) in-flight 동일 요청이면 재사용
    if (AI_GUARD.inflightKey === reqKey && AI_GUARD.inflightPromise) {
      log('Dedupe hit: reusing inflight promise');
      return AI_GUARD.inflightPromise;
    }

    // (D) 이미 busy인데 다른 요청이 들어오면 abort
    if (AI_GUARD.busy) {
      warn('Busy 상태에서 새 분석 요청 -> 이전 요청 abort 후 진행');
      try { AI_GUARD.abort?.abort(); } catch {}
    }

    AI_GUARD.busy = true;
    AI_GUARD.inflightKey = reqKey;
    AI_GUARD.retryCount = 0;

    setUi(true, '분석 중…');

    // AbortController 준비
    try { AI_GUARD.abort?.abort(); } catch {}
    AI_GUARD.abort = new AbortController();

    const run = async () => {
      AI_GUARD.lastReqAt = Date.now();

      const res = await fetch('/api/ai/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AI_GUARD.abort.signal,
        body: JSON.stringify(payload)
      });

      // 429 처리: Retry-After 우선
      if (res.status === 429) {
        let retryAfter = Number(res.headers.get('Retry-After') || '0');
        try {
          const j = await res.json();
          if (!retryAfter && j?.error?.retryAfterSec) retryAfter = Number(j.error.retryAfterSec);
        } catch {}
        if (!retryAfter || retryAfter < 1) retryAfter = 10;

        AI_GUARD.retryCount += 1;
        if (AI_GUARD.retryCount > 3) {
          setUi(false, '요청이 너무 많습니다. 잠시 후 다시 시도하세요.');
          AI_GUARD.busy = false;
          return null;
        }

        await cooldownCountdown(retryAfter, `요청 제한(429). {s}초 후 재시도…`);
        return run(); // 재귀 재시도(최대 3회)
      }

      if (!res.ok) {
        const t = await res.text().catch(() => '');
        throw new Error(`AI 분석 실패: ${res.status} ${t.slice(0, 300)}`);
      }

      const out = await res.json();
      return out?.data ?? out;
    };

    AI_GUARD.inflightPromise = (async () => {
      try {
        log('Analyze request start', { mode, len: text.length });
        const data = await run();
        if (data) renderAiResult(data);
        setUi(false, 'AI 분석');
        return data;
      } catch (e) {
        if (String(e).includes('AbortError')) {
          log('Analyze aborted');
          setUi(false, 'AI 분석');
          return null;
        }
        warn(e);
        setUi(false, 'AI 분석');
        alert('AI 분석 오류: ' + String(e).slice(0, 200));
        return null;
      } finally {
        AI_GUARD.busy = false;
        AI_GUARD.inflightKey = null;
        AI_GUARD.inflightPromise = null;
      }
    })();

    return AI_GUARD.inflightPromise;
  }

  /* ---------- 3) 429 대기 카운트다운 ---------- */
  function cooldownCountdown(seconds, label) {
    return new Promise((resolve) => {
      clearInterval(AI_GUARD.cooldownTimer);
      let left = Math.max(1, Number(seconds) || 1);

      AI_GUARD.busy = true;
      setUi(true, label.replace('{s}', left));

      AI_GUARD.cooldownTimer = setInterval(() => {
        left -= 1;
        if (left <= 0) {
          clearInterval(AI_GUARD.cooldownTimer);
          AI_GUARD.cooldownTimer = null;
          resolve();
          return;
        }
        setUi(true, label.replace('{s}', left));
      }, 1000);
    });
  }

  /* ---------- 4) renderAiResult: 절대 analyze 호출 금지 ---------- */
  function renderAiResult(data) {
    const host = $(UI.result);
    if (!host) {
      log('No result container found. data=', data);
      return;
    }

    const safe = (v) => (v === null || v === undefined) ? '' : String(v);
    const escapeHtml = (str) => String(str)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#039;');

    const summary = data.summary || data.standard || data.text || data.result || '';
    const keywords = Array.isArray(data.keywords) ? data.keywords : [];
    const structured = data.structured || data.outline || null;

    host.innerHTML = `
      <div style="padding:12px;border:1px solid #e5e7eb;border-radius:12px;background:#fff;">
        <div style="font-weight:700;margin-bottom:6px;">AI 분석 결과</div>
        <div style="white-space:pre-wrap;line-height:1.5;">${escapeHtml(safe(summary) || JSON.stringify(data, null, 2))}</div>
        ${keywords.length ? `<div style="margin-top:10px;font-size:12px;opacity:.85;">키워드: ${keywords.map(k=>`<span style="display:inline-block;margin:2px 6px 0 0;padding:2px 8px;border:1px solid #e5e7eb;border-radius:999px;">${escapeHtml(safe(k))}</span>`).join('')}</div>` : ''}
        ${structured ? `<details style="margin-top:10px;"><summary>구조화 보기</summary><pre style="white-space:pre-wrap;font-size:11px;">${escapeHtml(JSON.stringify(structured, null, 2))}</pre></details>` : ''}
      </div>
    `;
  }

  /* ---------- 5) 이벤트 바인딩(한 번만) ---------- */
  function bindOnce(selector, eventName, handler) {
    const el = $(selector);
    if (!el) return;
    const key = `bound_${eventName}`;
    if (el.dataset[key] === '1') return;
    el.dataset[key] = '1';
    el.addEventListener(eventName, handler);
    log('Bound once:', selector, eventName);
  }

  // DOMContentLoaded 시점에 바인딩
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  function init() {
    log('AI Analyze Patch initialized');
    
    // 분석 버튼 클릭
    bindOnce(UI.btnAnalyze, 'click', (e) => {
      e.preventDefault();
      requestAnalyze();
    });

    // 전역 노출 (디버깅용)
    window.AI_ANALYZE = { requestAnalyze, renderAiResult, AI_GUARD };
  }

  /* ---------- 6) fetch 감시(개발 중에만) ---------- */
  if (AI_GUARD.debug) {
    const _fetch = window.fetch;
    window.fetch = async function(url, options) {
      if (typeof url === 'string' && url.includes('/api/ai/analyze')) {
        console.groupCollapsed('%c[AI-PATCH] /api/ai/analyze call', 'color:orange;font-weight:bold;');
        console.log('time:', new Date().toISOString());
        console.log('options:', options);
        console.trace('call stack');
        console.groupEnd();
      }
      return _fetch.apply(this, arguments);
    };
  }

})();
