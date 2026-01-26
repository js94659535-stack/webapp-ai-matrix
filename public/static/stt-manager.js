/* =========================================================
   ONE-BLOCK PATCH: STT MANAGER
   목표: Web Speech API 래핑 + InputCore 통합
   ========================================================= */
(function() {
  if (window.__STT_MANAGER__) return;
  window.__STT_MANAGER__ = true;

  /**
   * STTManager 클래스
   * - Web Speech API 래핑
   * - InputCore와 통합
   * - 상태 관리 (idle/recording/processing)
   */
  class STTManager {
    constructor() {
      this.recognition = null;
      this.inputCore = null;
      this.state = 'idle'; // 'idle' | 'recording' | 'processing'
      this.onStateChange = null; // 콜백
      this.setupRecognition();
    }

    /**
     * Web Speech API 초기화
     */
    setupRecognition() {
      const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
      
      if (!SpeechRecognition) {
        console.error('[STTManager] Web Speech API not supported');
        return;
      }

      this.recognition = new SpeechRecognition();
      this.recognition.lang = 'ko-KR';
      this.recognition.continuous = true;
      this.recognition.interimResults = true;
      this.recognition.maxAlternatives = 1;

      // 이벤트 핸들러
      this.recognition.onstart = () => {
        console.log('[STTManager] Recognition started');
        this.setState('recording');
      };

      this.recognition.onresult = (event) => {
        this.handleResult(event);
      };

      this.recognition.onerror = (event) => {
        console.error('[STTManager] Recognition error:', event.error);
        this.setState('idle');
        
        if (this.inputCore) {
          this.inputCore.onSttStop();
        }
      };

      this.recognition.onend = () => {
        console.log('[STTManager] Recognition ended');
        this.setState('idle');
        
        if (this.inputCore) {
          this.inputCore.onSttStop();
        }
      };

      console.log('[STTManager] Recognition setup complete');
    }

    /**
     * InputCore 연결
     * @param {object} inputCore - InputCore 인스턴스
     */
    setInputCore(inputCore) {
      this.inputCore = inputCore;
      console.log('[STTManager] InputCore connected');
    }

    /**
     * 녹음 시작
     */
    start() {
      if (!this.recognition) {
        alert('음성 인식을 지원하지 않는 브라우저입니다.');
        return;
      }

      if (this.state !== 'idle') {
        console.warn('[STTManager] Already recording or processing');
        return;
      }

      try {
        if (this.inputCore) {
          this.inputCore.onSttStart();
        }
        
        this.recognition.start();
        console.log('[STTManager] Start requested');
      } catch (error) {
        console.error('[STTManager] Start failed:', error);
        this.setState('idle');
      }
    }

    /**
     * 녹음 중지
     */
    stop() {
      if (!this.recognition || this.state === 'idle') {
        console.warn('[STTManager] Not recording');
        return;
      }

      try {
        this.recognition.stop();
        console.log('[STTManager] Stop requested');
      } catch (error) {
        console.error('[STTManager] Stop failed:', error);
        this.setState('idle');
      }
    }

    /**
     * 인식 결과 처리
     * @param {object} event - SpeechRecognitionEvent
     */
    handleResult(event) {
      if (!this.inputCore) {
        console.warn('[STTManager] InputCore not connected');
        return;
      }

      let interimTranscript = '';
      let finalTranscript = '';

      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const transcript = result[0].transcript;

        if (result.isFinal) {
          finalTranscript += transcript;
        } else {
          interimTranscript += transcript;
        }
      }

      // Interim 결과 적용
      if (interimTranscript) {
        this.inputCore.applyInterim(interimTranscript);
      }

      // Final 결과 적용
      if (finalTranscript) {
        this.inputCore.applyFinal(finalTranscript);
      }
    }

    /**
     * 상태 변경
     * @param {string} newState - 새 상태
     */
    setState(newState) {
      if (this.state === newState) return;
      
      const oldState = this.state;
      this.state = newState;
      
      console.log('[STTManager] State changed:', oldState, '→', newState);
      
      if (this.onStateChange) {
        this.onStateChange(newState, oldState);
      }
    }

    /**
     * 현재 상태 가져오기
     * @returns {string} 현재 상태
     */
    getState() {
      return this.state;
    }

    /**
     * 지원 여부 확인
     * @returns {boolean} 지원 여부
     */
    isSupported() {
      return !!this.recognition;
    }
  }

  // 전역 인스턴스 생성
  window.sttManager = new STTManager();
  
  console.log('[STT-MANAGER] Loaded - window.sttManager available');
})();
