/* =========================================================
   ONE-BLOCK PATCH: INPUT CORE (JavaScript 포팅)
   목표: textarea 단일 진실 소스 + STT 통합
   ========================================================= */
(function() {
  if (window.__INPUT_CORE__) return;
  window.__INPUT_CORE__ = true;

  /**
   * InputCore 클래스 (JavaScript 버전)
   * - textarea의 유일한 제어자
   * - STT interim/final 처리
   * - 사용자 입력과 STT 입력 충돌 방지
   */
  class InputCore {
    constructor(textarea) {
      this.textarea = textarea;
      this.baseText = '';           // STT 시작 시점의 텍스트
      this.cursorPos = 0;           // STT 시작 시점의 커서 위치
      this.lastStableText = '';     // 최종 확정 텍스트 (단일 진실 소스)
      this.interimText = '';        // 실시간 표시용 (임시)
      this.sttActive = false;       // STT 활성 상태
      this.onStableChange = null;   // ✅ stable 변경 콜백 (appState 동기화용)
      
      this.lastStableText = textarea.value;
      this.setupListeners();
      
      console.log('[InputCore] Initialized with text:', this.lastStableText.length, 'chars');
    }

    /**
     * textarea 이벤트 리스너 설정
     */
    setupListeners() {
      // 사용자 직접 입력 감지
      this.textarea.addEventListener('input', () => {
        if (!this.sttActive) {
          this.onUserInput();
        }
      });

      // 붙여넣기 감지
      this.textarea.addEventListener('paste', () => {
        setTimeout(() => this.onUserInput(), 0);
      });
    }

    /**
     * 사용자 입력 핸들러
     * - 타이핑/붙여넣기 시 stable 업데이트
     */
    onUserInput() {
      this.lastStableText = this.textarea.value;
      console.log('[InputCore] User input detected:', this.lastStableText.length, 'chars');
      
      // ✅ stable 변경 콜백 호출
      if (typeof this.onStableChange === 'function') {
        this.onStableChange(this.lastStableText);
      }
      
      // appState 동기화 (레거시)
      if (window.appState) {
        window.appState.inputText = this.lastStableText;
      }
    }

    /**
     * STT 시작
     * - 현재 텍스트와 커서 위치 저장
     */
    onSttStart() {
      // ✅ FIX: 붙여넣기 후 녹음 시 내용 유지 - textarea 값을 stable로 동기화
      this.lastStableText = this.textarea.value;
      this.baseText = this.lastStableText;
      this.cursorPos = this.textarea.selectionStart || this.lastStableText.length;
      this.interimText = '';
      this.sttActive = true;
      console.log('[InputCore] STT started at position:', this.cursorPos, '| baseText length:', this.baseText.length);
    }

    /**
     * STT interim 결과 적용
     * - 실시간 표시만 (stable은 건드리지 않음)
     */
    applyInterim(transcript) {
      if (!this.sttActive) return;
      
      // ✅ interim은 textarea를 절대 덮지 않음 (유실 방지)
      this.interimText = transcript;
      // preview는 stt-manager가 담당
      console.log('[InputCore] Interim stored (not applied to textarea):', transcript.slice(0, 50));
    }

    /**
     * STT final 결과 적용
     * - stable에 반영 (확정)
     */
    applyFinal(transcript) {
      if (!this.sttActive) return;

      const trimmed = transcript.trim();
      if (trimmed) {
        this.lastStableText = this.merge(this.baseText, this.cursorPos, ' ' + trimmed);
        this.textarea.value = this.lastStableText;
        console.log('[InputCore] Final applied:', trimmed.slice(0, 50));
        
        // ✅ stable 변경 콜백 호출
        if (typeof this.onStableChange === 'function') {
          this.onStableChange(this.lastStableText);
        }
        
        // appState 동기화 (레거시)
        if (window.appState) {
          window.appState.inputText = this.lastStableText;
        }
      }
      
      this.interimText = '';
      
      // STT가 계속 실행 중이면 baseText 업데이트 (연속 인식)
      this.baseText = this.lastStableText;
      this.cursorPos = this.lastStableText.length;
    }

    /**
     * STT 종료
     */
    onSttStop() {
      this.sttActive = false;
      this.interimText = '';
      // ✅ FIX: 녹음 후 타이핑/붙여넣기 내용 유실 방지 - textarea 현재 값 존중
      // textarea에 사용자가 직접 입력했을 수 있으므로 덮어쓰지 않음
      const currentValue = this.textarea.value;
      if (currentValue !== this.lastStableText) {
        console.log('[InputCore] User edited during STT, preserving user input');
        this.lastStableText = currentValue;
      }
      console.log('[InputCore] STT stopped, final text:', this.lastStableText.length, 'chars');
      
      // appState 동기화
      if (window.appState) {
        window.appState.inputText = this.lastStableText;
      }
    }

    /**
     * 현재 확정된 텍스트 가져오기
     */
    getText() {
      return this.lastStableText;
    }

    /**
     * 텍스트 설정 (외부에서 강제 설정)
     */
    setText(text) {
      const v = (text == null) ? '' : String(text);
      this.lastStableText = v;
      this.textarea.value = v;
      console.log('[InputCore] Text set externally:', v.length, 'chars');
      
      // ✅ stable 변경 콜백 호출
      if (typeof this.onStableChange === 'function') {
        this.onStableChange(this.lastStableText);
      }
      
      // appState 동기화 (레거시)
      if (window.appState) {
        window.appState.inputText = v;
      }
    }

    /**
     * 텍스트 초기화
     */
    clear() {
      this.lastStableText = '';
      this.baseText = '';
      this.interimText = '';
      this.cursorPos = 0;
      this.textarea.value = '';
      console.log('[InputCore] Cleared');
      
      // ✅ stable 변경 콜백 호출
      if (typeof this.onStableChange === 'function') {
        this.onStableChange(this.lastStableText);
      }
      
      // appState 동기화 (레거시)
      if (window.appState) {
        window.appState.inputText = '';
      }
    }

    /**
     * 텍스트 병합
     */
    merge(base, pos, insert) {
      const before = base.slice(0, pos);
      const after = base.slice(pos);
      return before + insert + after;
    }

    /**
     * textarea 렌더링
     */
    render(base, pos, interim, commit) {
      const merged = this.merge(base, pos, interim);
      this.textarea.value = merged;
      
      // interim 상태에서는 커서를 끝으로 이동
      if (!commit && interim) {
        this.textarea.selectionStart = merged.length;
        this.textarea.selectionEnd = merged.length;
      }
    }
  }

  // 전역에 노출
  window.InputCore = InputCore;
  
  console.log('[INPUT-CORE] Loaded - window.InputCore available');
})();
