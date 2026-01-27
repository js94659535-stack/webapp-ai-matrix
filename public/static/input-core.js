/**********************************************************************
 * ✅ ONE-BLOCK PATCH: INPUT-CORE MIXED INPUT FIX (Paste/Typing/Voice)
 *
 * 목표(사용자 증상 1~5 해결):
 * 1) 음성 + 문자 붙이기 OK 유지
 * 2) 음성 + 텍스트 붙이기 + 타이핑 안정화
 * 3) 타이핑 + 텍스트 붙이기 + 음성 → 모든 내용 보존
 * 4) 텍스트 붙이기 + 음성 → 붙여넣기 유지 + 음성 추가
 * 5) 지우기 후 입력/녹음 재동작 (상태 완전 reset)
 *
 * 핵심 원리:
 * - STT 최종 결과 적용 시 "STT 시작 시점 baseText"를 쓰지 말고
 *   "현재 textarea.value"에 삽입해야 함 (덮어쓰기 금지)
 * - 녹음 중 붙여넣기/타이핑이 발생하면 insertionPos(삽입 위치)를
 *   diff 기반으로 보정하여, 최종 음성 텍스트가 올바른 위치에 들어가게 함
 **********************************************************************/

(function () {
  if (window.__INPUT_CORE__) return;
  window.__INPUT_CORE__ = true;

  function clamp(n, min, max) {
    return Math.max(min, Math.min(max, n));
  }

  // 아주 가벼운 diff: 공통 prefix/suffix로 변경 구간을 찾는다
  function diffRange(prev, next) {
    if (prev === next) {
      return { start: prev.length, prevEnd: prev.length, nextEnd: next.length, delta: 0 };
    }
    let start = 0;
    const prevLen = prev.length;
    const nextLen = next.length;
    const minLen = Math.min(prevLen, nextLen);

    // common prefix
    while (start < minLen && prev.charCodeAt(start) === next.charCodeAt(start)) start++;

    // common suffix
    let prevEnd = prevLen;
    let nextEnd = nextLen;
    while (prevEnd > start && nextEnd > start && prev.charCodeAt(prevEnd - 1) === next.charCodeAt(nextEnd - 1)) {
      prevEnd--;
      nextEnd--;
    }

    const removed = prevEnd - start;
    const added = nextEnd - start;
    const delta = added - removed; // +면 길이 증가(삽입), -면 감소(삭제)
    return { start, prevEnd, nextEnd, delta };
  }

  class InputCore {
    constructor(textarea) {
      this.textarea = textarea;

      this.state = {
        isRecording: false,
        insertionPos: 0,       // 최종 STT가 삽입될 기준 위치
        lastValue: textarea.value || '',
        interim: '',
        lastUserSelection: textarea.selectionStart || 0
      };

      this._bound = {
        onInput: this._onInput.bind(this),
        onSelection: this._onSelection.bind(this)
      };

      this._connect();
      console.log('[InputCore] Initialized with text:', (this.textarea.value || '').length, 'chars');
    }

    _connect() {
      if (!this.textarea) return;
      this.textarea.addEventListener('input', this._bound.onInput, { passive: true });
      this.textarea.addEventListener('keyup', this._bound.onSelection, { passive: true });
      this.textarea.addEventListener('mouseup', this._bound.onSelection, { passive: true });
    }

    _disconnect() {
      if (!this.textarea) return;
      this.textarea.removeEventListener('input', this._bound.onInput);
      this.textarea.removeEventListener('keyup', this._bound.onSelection);
      this.textarea.removeEventListener('mouseup', this._bound.onSelection);
    }

    _onSelection() {
      if (!this.textarea) return;
      this.state.lastUserSelection = this.textarea.selectionStart || 0;
    }

    _onInput() {
      if (!this.textarea) return;

      const next = this.textarea.value || '';
      const prev = this.state.lastValue || '';

      // 녹음 중이면, 사용자 편집으로 인해 "삽입 기준 위치"가 이동할 수 있으므로 보정
      if (this.state.isRecording) {
        const { start, delta } = diffRange(prev, next);

        // 변경이 insertionPos 이전에서 발생하면 insertionPos를 delta만큼 이동
        if (start < this.state.insertionPos) {
          this.state.insertionPos = clamp(this.state.insertionPos + delta, 0, next.length);
        }

        // 사용자가 커서를 옮겼다면 그걸도 참고(너무 공격적으로 덮지 않음)
        // 단, 녹음 중 커서가 insertionPos 뒤로 멀리 이동했을 때만 업데이트(안정성)
        const sel = this.textarea.selectionStart || 0;
        this.state.lastUserSelection = sel;
      }

      this.state.lastValue = next;
      console.log('[InputCore] User input detected:', next.length, 'chars');
    }

    // ✅ STT 시작: 현재 커서 위치를 "삽입 기준 위치"로 기록
    startSTT() {
      if (!this.textarea) return;
      this.state.isRecording = true;

      // 현재 커서 위치를 삽입 기준으로 고정(녹음 시작 순간)
      const pos = this.textarea.selectionStart || 0;
      this.state.insertionPos = clamp(pos, 0, (this.textarea.value || '').length);

      // 최신 value를 lastValue로 갱신(옛 값 덮어쓰기 방지)
      this.state.lastValue = this.textarea.value || '';
      this.state.interim = '';

      console.log('[InputCore] STT started at position:', this.state.insertionPos);
    }

    // ✅ interim: textarea에 직접 반영하지 않고 저장만 (현재 방식 유지)
    setInterim(text) {
      if (!this.state.isRecording) return;
      this.state.interim = text || '';
      console.log('[InputCore] Interim stored (not applied to textarea):', this.state.interim);
    }

    // ✅ final: "현재 textarea.value"에 삽입한다 (baseText 금지)
    applyFinal(transcript) {
      if (!this.textarea) return;
      const t = (transcript || '').toString();
      if (!t) return;

      const current = this.textarea.value || '';
      const pos = clamp(this.state.insertionPos, 0, current.length);

      const before = current.slice(0, pos);
      const after  = current.slice(pos);

      // 최종 삽입 (덮어쓰기 금지)
      const next = before + t + after;

      this.textarea.value = next;

      // 삽입 위치를 앞으로 이동 (다음 STT에도 안정)
      this.state.insertionPos = pos + t.length;
      this.state.lastValue = next;
      this.state.interim = '';

      // 커서를 삽입 직후로 이동
      try {
        this.textarea.selectionStart = this.textarea.selectionEnd = this.state.insertionPos;
      } catch (_) {}

      console.log('[InputCore] Final applied:', t);
    }

    stopSTT() {
      this.state.isRecording = false;
      this.state.interim = '';
      console.log('[InputCore] STT stopped, final text:', (this.textarea.value || '').length, 'chars');
    }

    getText() {
      return this.textarea ? (this.textarea.value || '') : '';
    }

    // ✅ 지우기/재시작을 위한 완전 리셋
    reset() {
      if (!this.textarea) return;
      this.state.isRecording = false;
      this.state.insertionPos = 0;
      this.state.lastValue = this.textarea.value || '';
      this.state.interim = '';
      this.state.lastUserSelection = this.textarea.selectionStart || 0;
      console.log('[InputCore] Reset complete');
    }

    // ✅ Legacy 호환: clear() → reset() 위임
    clear() {
      this.textarea.value = '';
      this.reset();
      console.log('[InputCore] Clear (legacy) → reset()');
    }

    destroy() {
      this._disconnect();
    }
  }

  window.InputCore = InputCore;
  console.log('[INPUT-CORE] Loaded - window.InputCore available');
})();
