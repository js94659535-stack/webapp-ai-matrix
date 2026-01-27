/* =========================================================
   ONE-BLOCK PATCH: STT MANAGER v2
   목표: Web Speech API 래핑 + InputCore 통합 + interim preview
   ========================================================= */
(function() {
  if (window.__STT_MANAGER__) return;
  window.__STT_MANAGER__ = true;

  // ✅ textarea 자동 탐색 (앱 구조가 바뀌어도 살아남게)
  function findBestTextarea() {
    const candidates = [
      '#input-text',
      '#input-textarea',
      '#text-input',
      '#main-textarea',
      'textarea[data-input="main"]',
      'textarea'
    ];
    for (const sel of candidates) {
      const el = document.querySelector(sel);
      if (el && el.tagName === 'TEXTAREA') return el;
    }
    return null;
  }

  // ✅ STT -> textarea 안전 삽입 (InputCore 없어도 동작)
  function insertAtCursor(textarea, chunk) {
    if (!textarea) return;
    const start = textarea.selectionStart ?? textarea.value.length;
    const end = textarea.selectionEnd ?? textarea.value.length;
    const before = textarea.value.slice(0, start);
    const after = textarea.value.slice(end);
    textarea.value = before + chunk + after;
    const next = start + chunk.length;
    textarea.selectionStart = textarea.selectionEnd = next;
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  }

  /**
   * STT preview 엘리먼트 확보
   */
  function ensurePreviewEl() {
    let el = document.getElementById('stt-preview');
    if (!el) {
      el = document.createElement('div');
      el.id = 'stt-preview';
      el.className = 'mt-2 text-sm text-gray-600 bg-gray-50 border border-gray-200 rounded-lg p-2 hidden';
      const textarea = document.getElementById('input-text');
      if (textarea && textarea.parentElement) {
        textarea.parentElement.appendChild(el);
      } else {
        document.body.appendChild(el);
      }
    }
    return el;
  }

  /**
   * STTManager 클래스
   * - Web Speech API 래핑
   * - InputCore와 통합
   * - 상태 관리 (idle/recording/processing)
   * - interim preview 지원 (textarea 덮지 않음)
   */
  class STTManager {
    constructor() {
      this.recognition = null;
      this.inputCore = null;
      this.state = 'idle'; // 'idle' | 'recording' | 'processing'
      this.onStateChange = null; // 콜백
      this.previewEl = null;
      this._fallbackTextarea = null; // ✅ 폴백 textarea
    }

    /**
     * InputCore 연결
     */
    setInputCore(inputCore) {
      this.inputCore = inputCore;
      this.previewEl = ensurePreviewEl();
      console.log('[STTManager] InputCore connected');
    }

    // ✅ 외부에서 연결
    connectInputCore(inputCore) {
      this.inputCore = inputCore || null;
      console.log('[STTManager] InputCore connected:', !!this.inputCore);
    }

    // ✅ 자동 연결(자기복구): InputCore가 있으면 연결, 없으면 textarea 폴백
    _ensureConnected() {
      if (this.inputCore) return true;

      // 1) 전역 inputCore 인스턴스가 있으면 연결
      if (window.inputCore) {
        this.connectInputCore(window.inputCore);
        return true;
      }

      // 2) InputCore 클래스만 있으면 textarea 찾아서 인스턴스 생성 후 연결
      if (window.InputCore) {
        const ta = findBestTextarea();
        if (ta) {
          try {
            window.inputCore = new window.InputCore(ta);
            this.connectInputCore(window.inputCore);
            return true;
          } catch (e) {
            console.warn('[STTManager] Failed to create InputCore, fallback to textarea insert', e);
          }
        }
      }

      // 3) 최후: textarea 직접 삽입 폴백
      this._fallbackTextarea = this._fallbackTextarea || findBestTextarea();
      return !!this._fallbackTextarea;
    }

    /**
     * 지원 여부 확인
     */
    isSupported() {
      const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
      return !!SpeechRecognition;
    }

    /**
     * 녹음 시작
     */
    start() {
      if (!this.isSupported()) {
        alert('음성 인식을 지원하지 않는 브라우저입니다.');
        return false;
      }

      // ✅ FIX: 지우기 후 재시작 불가 - 상태 체크 완화
      if (this.state === 'recording') {
        console.warn('[STTManager] Already recording, stopping first');
        this.stop();
        // 짧은 딜레이 후 재시도
        setTimeout(() => this.start(), 300);
        return false;
      }

      if (this.state === 'processing') {
        console.warn('[STTManager] Still processing, please wait');
        return false;
      }

      // ✅ start 직전에 반드시 연결 보장
      this._ensureConnected();

      try {
        const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
        this.recognition = new SpeechRecognition();
        this.recognition.lang = 'ko-KR';
        this.recognition.continuous = true;
        this.recognition.interimResults = true;
        this.recognition.maxAlternatives = 1;

        if (this.inputCore) {
          this.inputCore.onSttStart();
        }
        
        this._setPreview('');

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
          this._setPreview('');
          
          if (this.inputCore) {
            this.inputCore.onSttStop();
          }
        };

        this.recognition.onend = () => {
          console.log('[STTManager] Recognition ended');
          this.setState('idle');
          this._setPreview('');
          
          if (this.inputCore) {
            this.inputCore.onSttStop();
          }
        };

        this.recognition.start();
        console.log('[STTManager] Start requested');
        return true;
      } catch (error) {
        console.error('[STTManager] Start failed:', error);
        this.setState('idle');
        this._setPreview('');
        return false;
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
        this.recognition = null;
        console.log('[STTManager] Stop requested');
      } catch (error) {
        console.error('[STTManager] Stop failed:', error);
        this.setState('idle');
        this._setPreview('');
      }
    }

    /**
     * 인식 결과 처리
     */
    handleResult(event) {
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

      // ✅ InputCore 있으면 그쪽으로, 없으면 textarea에 직접 삽입
      if (this.inputCore && typeof this.inputCore.applyInterim === 'function') {
        // Interim 결과: textarea 덮지 않음, preview만 표시
        if (interimTranscript) {
          this.inputCore.applyInterim(interimTranscript);
          this._setPreview(interimTranscript);
        }

        // Final 결과: textarea에 확정 반영
        if (finalTranscript) {
          this.inputCore.applyFinal(finalTranscript);
          this._setPreview('');
        }
      } else if (this.inputCore && typeof this.inputCore.insertTextAtCursor === 'function') {
        // 어떤 버전은 insertTextAtCursor를 씀
        if (interimTranscript) {
          this._setPreview(interimTranscript);
        }
        if (finalTranscript) {
          this.inputCore.insertTextAtCursor(finalTranscript);
          this._setPreview('');
        }
      } else {
        // 폴백: textarea 직접 삽입 (final만 넣는 게 안전)
        if (interimTranscript) {
          this._setPreview(interimTranscript);
        }
        if (finalTranscript) {
          this._fallbackTextarea = this._fallbackTextarea || findBestTextarea();
          insertAtCursor(this._fallbackTextarea, finalTranscript);
          this._setPreview('');
        }
      }
    }

    /**
     * Preview 엘리먼트 업데이트
     */
    _setPreview(text) {
      if (!this.previewEl) this.previewEl = ensurePreviewEl();
      
      const t = (text || '').trim();
      if (!t) {
        this.previewEl.classList.add('hidden');
        this.previewEl.textContent = '';
        return;
      }
      
      this.previewEl.textContent = `🎙️ ${t}`;
      this.previewEl.classList.remove('hidden');
    }

    /**
     * 상태 변경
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
     */
    getState() {
      return this.state;
    }
  }

  // 전역 인스턴스 생성
  window.sttManager = new STTManager();
  
  console.log('[STT-MANAGER] Loaded - window.sttManager available');
})();
