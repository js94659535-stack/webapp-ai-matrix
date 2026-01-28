/* =========================================================
   INPUT CORE V2: STT 커서 안전 시스템
   목표: 커서 위치 추적 + 혼합 입력(타이핑/붙여넣기/음성) 유실 방지
   - anchorPos: STT 삽입 기준 커서
   - lastStableText: STT 시작 시점의 안정 텍스트 스냅샷
   - interim: 실제 textarea 미반영(프리뷰 전용)
   ========================================================= */
(function () {
  if (window.__INPUT_CORE_V2__) return;
  window.__INPUT_CORE_V2__ = true;

  class InputCore {
    constructor(textarea, opts = {}) {
      if (!textarea) throw new Error('[InputCore] textarea is required');

      this.textarea = textarea;
      this.lastStableText = textarea.value || '';
      this.anchorPos = typeof textarea.selectionStart === 'number' ? textarea.selectionStart : this.lastStableText.length;
      this.isRecording = false;

      // 옵션(필요하면 STTManager에서 주입)
      this.onInterimPreview = typeof opts.onInterimPreview === 'function' ? opts.onInterimPreview : null;

      // IME 조합 입력 보호(한글 조합 중에는 anchor 갱신 지연)
      this._isComposing = false;

      // 내부 바인딩
      this._bindEvents();

      console.log('[InputCoreV2] ✅ Initialized');
    }

    _bindEvents() {
      // 타이핑/붙여넣기 등 텍스트 변경 감지
      this.textarea.addEventListener('input', () => {
        // STT 중에는 lastStableText를 바꾸지 않음(유실 방지 핵심)
        if (this.isRecording) return;
        if (this._isComposing) return;

        this.lastStableText = this.textarea.value;
        this.anchorPos = this._safeSelStart();
      });

      // 커서 이동/클릭/키업
      const updateAnchor = () => {
        if (this.isRecording) return;
        this.anchorPos = this._safeSelStart();
      };

      this.textarea.addEventListener('click', updateAnchor);
      this.textarea.addEventListener('keyup', updateAnchor);
      this.textarea.addEventListener('focus', updateAnchor);
      this.textarea.addEventListener('mouseup', updateAnchor);
      this.textarea.addEventListener('touchend', updateAnchor);

      // IME(한글) 조합 이벤트
      this.textarea.addEventListener('compositionstart', () => {
        this._isComposing = true;
      });
      this.textarea.addEventListener('compositionend', () => {
        this._isComposing = false;
        if (!this.isRecording) {
          this.lastStableText = this.textarea.value;
          this.anchorPos = this._safeSelStart();
        }
      });
    }

    _safeSelStart() {
      const el = this.textarea;
      try {
        const n = el.selectionStart;
        if (typeof n === 'number' && n >= 0) return n;
      } catch (e) {}
      return (el.value || '').length;
    }

    // STT 시작: 현재 커서 위치와 텍스트를 '고정 스냅샷'으로 저장
    onSTTStart() {
      this.isRecording = true;
      this.anchorPos = this._safeSelStart();
      this.lastStableText = this.textarea.value;
      console.log('[InputCoreV2] STT started at cursor:', this.anchorPos);
    }

    // STT 중간 결과: 실제 textarea에는 반영하지 않음(프리뷰 전용)
    onSTTInterim(interimText) {
      const t = (interimText || '').toString();
      if (this.onInterimPreview) {
        try { this.onInterimPreview(t); } catch (e) {}
      }
      if (t) {
        console.log('[InputCoreV2] Interim:', t.substring(0, 20) + (t.length > 20 ? '...' : ''));
      }
    }

    // STT 최종 결과: 스냅샷(lastStableText) + anchorPos 기준으로 삽입
    onSTTFinal(finalText) {
      const t = (finalText || '').toString();
      if (!t.trim()) {
        console.log('[InputCoreV2] Empty final text, skipping');
        this.isRecording = false;
        return;
      }

      const base = this.lastStableText || '';
      const pos = Math.max(0, Math.min(this.anchorPos || 0, base.length));

      const before = base.substring(0, pos);
      const after = base.substring(pos);
      const newText = before + t + after;

      this.textarea.value = newText;
      this.lastStableText = newText;

      // 커서를 삽입된 텍스트 끝으로 이동
      const newCursorPos = pos + t.length;
      try {
        this.textarea.setSelectionRange(newCursorPos, newCursorPos);
      } catch (e) {}
      this.anchorPos = newCursorPos;

      this.isRecording = false;

      console.log('[InputCoreV2] Final text inserted:', {
        insertedLength: t.length,
        newCursorPos
      });

      // 외부 로직(요약 버튼 활성화 등)이 input을 감지하도록 트리거
      this.textarea.dispatchEvent(new Event('input', { bubbles: true }));
    }

    // STT 취소
    onSTTCancel() {
      this.isRecording = false;
      console.log('[InputCoreV2] STT cancelled');
    }

    // 텍스트 가져오기
    getText() {
      return this.textarea.value;
    }

    // 외부에서 텍스트 세팅(붙여넣기 로더/불러오기 등)
    setText(text) {
      const t = (text || '').toString();
      this.textarea.value = t;
      this.lastStableText = t;
      this.anchorPos = t.length;
      try { this.textarea.setSelectionRange(this.anchorPos, this.anchorPos); } catch (e) {}
      this.textarea.dispatchEvent(new Event('input', { bubbles: true }));
    }

    // 완전 초기화(지우개 후)
    clear() {
      this.textarea.value = '';
      this.lastStableText = '';
      this.anchorPos = 0;
      this.isRecording = false;
      this._isComposing = false;
      console.log('[InputCoreV2] Cleared all state');
      this.textarea.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }

  // 전역 노출
  window.InputCore = InputCore;
  console.log('[InputCoreV2] ✅ Loaded (constructor pattern)');
})();
