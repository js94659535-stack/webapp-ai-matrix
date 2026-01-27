/**********************************************************************
 * ✅ PATCH: INPUTCORE CURSOR-SAFE + MIXED INPUT SAFE (ONE BLOCK)
 * 목표
 * 1) 텍스트 입력 후 다시 녹음하면 "현재 커서 위치"에 STT 최종본 삽입
 * 2) 붙여넣기 + 음성 + 타이핑 / 타이핑 + 붙여넣기 + 음성 등 혼합에서도 유실 방지
 * 3) 지우개(클리어) 후에도 다시 정상 입력
 **********************************************************************/
(function(){
  if (window.__INPUT_CORE_PATCH_V2__) return;
  window.__INPUT_CORE_PATCH_V2__ = true;

  class InputCoreV2 {
    constructor(textarea){
      this.textarea = textarea;
      this.text = textarea?.value || '';
      this.isRecording = false;

      // STT 삽입 앵커(커서 기준)
      this.anchorPos = 0;
      this.lastLen = this.text.length;

      // recording 중 입력 변화 감지용
      this._lastValue = this.textarea?.value || '';
      this._bind();
      console.log('[InputCoreV2] Ready');
    }

    _bind(){
      if (!this.textarea) return;

      // 사용자 타이핑/붙여넣기 감지 (recording 중 anchor 보정)
      this.textarea.addEventListener('input', (e) => {
        const newVal = this.textarea.value;
        const oldVal = this._lastValue;

        // 변경 길이
        const delta = newVal.length - oldVal.length;

        // 변경 시점의 커서(대략적 위치)
        const cur = this.textarea.selectionStart ?? newVal.length;

        // ✅ recording 중이면: 변경이 anchor 앞에서 일어났을 가능성 → anchor 보정
        if (this.isRecording) {
          // "현재 커서가 anchor보다 앞/근처"면 anchor가 밀렸다고 보고 보정
          // (완벽한 diff는 아니지만 유실 방지에 매우 효과적)
          if (cur <= this.anchorPos + 2) {
            this.anchorPos = Math.max(0, this.anchorPos + delta);
          }
        }

        this._lastValue = newVal;
        this.text = newVal;
        this.lastLen = newVal.length;

        console.log('[InputCoreV2] User input detected:', newVal.length, 'chars');
      });

      // 클릭/키보드 이동 시 anchor 후보가 바뀌게(다음 STT start에 반영됨)
      this.textarea.addEventListener('click', () => {});
      this.textarea.addEventListener('keyup', () => {});
    }

    // ✅ 외부(STTManager)에서 연결 확인용
    getText(){
      return this.textarea?.value || this.text || '';
    }

    setText(t){
      const v = String(t ?? '');
      if (this.textarea) this.textarea.value = v;
      this.text = v;
      this._lastValue = v;
      this.lastLen = v.length;
    }

    clear(){
      this.setText('');
      // ✅ 지우개 후에도 anchor 초기화
      this.anchorPos = 0;
      this.isRecording = false;
      console.log('[InputCoreV2] Cleared');
    }

    // ===== STT lifecycle =====
    onSTTStart(){
      if (!this.textarea) return;
      this.isRecording = true;

      // ✅ "현재 커서"를 anchor로 사용 (매번 갱신)
      this.anchorPos = this.textarea.selectionStart ?? this.textarea.value.length;

      // 기준 텍스트 갱신
      this.text = this.textarea.value;
      this._lastValue = this.text;
      this.lastLen = this.text.length;

      console.log('[InputCoreV2] STT started at cursor:', this.anchorPos);
    }

    onSTTInterim(interimText){
      // ✅ interim은 textarea에 적용하지 않음(유실/덮어쓰기 방지)
      // 필요하면 별도 preview DOM에만 보여주기
      console.log('[InputCoreV2] Interim stored (not applied):', interimText);
    }

    onSTTFinal(finalText){
      if (!this.textarea) return;
      const insert = String(finalText ?? '');
      if (!insert.trim()) return;

      // ✅ 최종 적용 시점에도 현재 textarea 기준으로 삽입
      const current = this.textarea.value;
      const pos = Math.max(0, Math.min(this.anchorPos, current.length));

      const before = current.slice(0, pos);
      const after  = current.slice(pos);

      const merged = before + insert + after;

      this.textarea.value = merged;

      // ✅ 삽입 직후 커서는 삽입된 텍스트 뒤로 이동
      const newPos = (before + insert).length;
      this.textarea.setSelectionRange(newPos, newPos);

      // 내부 상태 동기화
      this.text = merged;
      this._lastValue = merged;
      this.lastLen = merged.length;

      // 다음 STT를 위해 anchor를 "현재 커서"로 갱신
      this.anchorPos = newPos;

      console.log('[InputCoreV2] Final applied at:', pos, 'len:', insert.length);
    }

    onSTTStop(){
      this.isRecording = false;
      // stop 후에도 텍스트는 textarea 기준으로 유지
      this.text = this.textarea?.value || this.text;
      this._lastValue = this.text;
      console.log('[InputCoreV2] STT stopped, final len:', this.text.length);
    }
  }

  // ✅ 기존 window.InputCore를 교체/호환
  window.InputCore = {
    create(textarea){
      const core = new InputCoreV2(textarea);
      return core;
    }
  };
})();
