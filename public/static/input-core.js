/**********************************************************************
 * ✅ HOTFIX: InputCore must be a constructor (new InputCore(textarea))
 * 이유: STTManager가 new window.InputCore(...) 를 호출함
 **********************************************************************/
(function(){
  if (window.__INPUT_CORE_CTOR_FIX__) return;
  window.__INPUT_CORE_CTOR_FIX__ = true;

  class InputCore {
    constructor(textarea){
      this.textarea = textarea;
      this.isRecording = false;
      this.anchorPos = 0;
      this._lastValue = textarea?.value || '';

      if (this.textarea) {
        this.textarea.addEventListener('input', () => {
          const curVal = this.textarea.value || '';
          const delta = curVal.length - this._lastValue.length;
          const cur = this.textarea.selectionStart ?? curVal.length;

          if (this.isRecording && cur <= this.anchorPos + 2) {
            this.anchorPos = Math.max(0, this.anchorPos + delta);
          }

          this._lastValue = curVal;
        });
      }
      console.log('[InputCore] Initialized');
    }

    getText(){ return this.textarea?.value || ''; }

    clear(){
      if (this.textarea) this.textarea.value = '';
      this._lastValue = '';
      this.anchorPos = 0;
      this.isRecording = false;
      console.log('[InputCore] Cleared');
    }

    onSTTStart(){
      if (!this.textarea) return;
      this.isRecording = true;
      this.anchorPos = this.textarea.selectionStart ?? this.textarea.value.length;
      this._lastValue = this.textarea.value || '';
      console.log('[InputCore] STT start at', this.anchorPos);
    }

    onSTTInterim(_t){
      // interim은 textarea에 적용하지 않음
    }

    onSTTFinal(finalText){
      if (!this.textarea) return;
      const insert = String(finalText ?? '');
      if (!insert.trim()) return;

      const current = this.textarea.value || '';
      const pos = Math.max(0, Math.min(this.anchorPos, current.length));

      const merged = current.slice(0, pos) + insert + current.slice(pos);
      this.textarea.value = merged;

      const newPos = pos + insert.length;
      this.textarea.setSelectionRange(newPos, newPos);

      this.anchorPos = newPos;
      this._lastValue = merged;
      console.log('[InputCore] STT final applied');
    }

    onSTTStop(){
      this.isRecording = false;
    }
  }

  window.InputCore = InputCore; // ✅ constructor로 노출
})();
