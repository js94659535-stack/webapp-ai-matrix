// ============================================
// [DEBUG] app.js 로드 확인
// ============================================
console.log('[APP] ✅ app.js loaded at', new Date().toISOString());

// ============================================
// Global State
// ============================================
let appState = {
  inputText: '',
  matrixData: null,
  quizData: null,
  currentQuizIndex: 0,
  quizAnswers: [],
  // Result View 상태
  summaryLevel: 'standard', // brief / standard / detail
  displayMode: 'summary', // summary / structure / mindmap
  expandedNodes: new Set(), // 펼쳐진 마인드맵 노드 ID (아코디언, 사용 안 함)
  selectedMindmapNodeId: null, // SVG 마인드맵 선택 노드
  _lastSavedQuizSessionKey: null, // 퀴즈 세션 중복 저장 방지용
  // [PATCH 0] 세션 관련 필드
  currentSessionId: null,          // 현재 보고 있는 세션ID(상세/복원용)
  currentSession: null,            // 현재 세션 원본(상세 화면)
  _lastSavedMatrixKey: null,       // matrix 수동저장 중복 방지
  _lastSavedManualAt: null         // 마지막 수동 저장 시간(표시용)
};

// 요청 경쟁 방지용 requestId
let currentRequestId = 0;

// ============================================
// Helper Functions - Security
// ============================================
function escapeHTML(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// Importance 정규화 함수 (PATCH 2)
function normalizeImportance(imp) {
  const s = String(imp || '').toLowerCase().trim();
  if (s === 'high') return 'high';
  if (s === 'medium') return 'medium';
  return 'low';
}

// ✅ API 요약 키 호환 유틸 (서버 구현 차이 흡수)
function pickSummaryText(summaryObj, level) {
  const s = summaryObj || {};

  // 후보 키들(가능한 변형 전부 흡수)
  const briefCandidates = [s.simple, s.brief, s.short, s.concise, s.summaryBrief, s.summary_simple];
  const standardCandidates = [s.detailed, s.standard, s.normal, s.mid, s.summaryStandard, s.summary_standard];
  const detailCandidates = [s.technical, s.detail, s.detailedPlus, s.long, s.full, s.summaryDetail, s.summary_detail];

  const first = (arr) => arr.find(v => typeof v === 'string' && v.trim().length);

  if (level === 'brief') return first(briefCandidates) || first(standardCandidates) || first(detailCandidates) || '';
  if (level === 'standard') return first(standardCandidates) || first(briefCandidates) || first(detailCandidates) || '';
  return first(detailCandidates) || first(standardCandidates) || first(briefCandidates) || '';
}

// ============================================
// Navigation Stack Manager (불변조건 2)
// ============================================
class NavigationManager {
  constructor() {
    this.history = ['home'];
    this.currentIndex = 0;
    this.views = {};
  }

  registerView(name, view) {
    this.views[name] = view;
  }

  navTo(viewName) {
    if (!this.views[viewName]) {
      console.error(`View ${viewName} not found`);
      return;
    }

    // PATCH 3: 네비게이션 시 STT 정지
    if (sttManager.isRecording) {
      sttManager.stop();
    }

    // 현재 위치 이후의 히스토리 제거 (새로운 경로)
    this.history = this.history.slice(0, this.currentIndex + 1);
    this.history.push(viewName);
    this.currentIndex++;
    
    this.render();
  }

  navBack() {
    if (this.currentIndex > 0) {
      // PATCH 3: 네비게이션 시 STT 정지
      if (sttManager.isRecording) {
        sttManager.stop();
      }
      this.currentIndex--;
      this.render();
    }
  }

  navForward() {
    if (this.currentIndex < this.history.length - 1) {
      // PATCH 3: 네비게이션 시 STT 정지
      if (sttManager.isRecording) {
        sttManager.stop();
      }
      this.currentIndex++;
      this.render();
    }
  }

  navHome() {
    // PATCH 3: 네비게이션 시 STT 정지
    if (sttManager.isRecording) {
      sttManager.stop();
    }
    this.history = ['home'];
    this.currentIndex = 0;
    this.render();
  }

  getCurrentView() {
    return this.history[this.currentIndex];
  }

  render() {
    const currentViewName = this.getCurrentView();
    const view = this.views[currentViewName];
    
    if (view) {
      document.getElementById('view-container').innerHTML = view.render();
      document.getElementById('nav-title').textContent = view.title;
      
      // 버튼 상태 업데이트
      document.getElementById('nav-back').disabled = this.currentIndex === 0;
      document.getElementById('nav-forward').disabled = this.currentIndex === this.history.length - 1;
      
      // View의 이벤트 리스너 초기화 (async 지원)
      if (view.init) {
        // init이 async 함수일 수 있으므로 Promise로 처리
        Promise.resolve(view.init()).catch(err => {
          console.error(`[NAV] Error in view init for '${currentViewName}':`, err);
        });
      }
    }

    console.log('Navigation:', this.history, 'Index:', this.currentIndex);
  }
}

// ============================================
// STT Manager (불변조건 1) - PATCH 강화본
// ============================================
class STTManager {
  constructor() {
    this.recognition = null;
    this.isRecording = false;
    this.textarea = null;
    this.initialized = false;

    // ✅ 앵커 방식 유실 방지 (Anchor-based text insertion)
    this._anchorStart = '\u2063\u2063\u2063'; // Invisible separator (INVISIBLE SEPARATOR)
    this._anchorEnd = '\u2064\u2064\u2064';   // Invisible separator (INVISIBLE SEPARATOR)
    this._anchorsInserted = false;
    this._anchorInsertPos = null;  // ✅ [FIX 1] 앵커 삽입 위치 저장 (디버그용)
    
    // ✅ 누적 버퍼 (final은 누적, interim은 현재값으로 덮어쓰기)
    this._finalText = '';          // 확정된 텍스트 (누적)
    this._interimText = '';        // 임시 텍스트 (매번 갱신)

    // 재시작 제어
    this._restartTimer = null;
    this._lastStartAt = 0;
    this._shouldAutoRestart = false; // ✅ 기본 OFF (권한 루프 방지)
    
    // 권한 캐싱 (모바일 반복 방지)
    this._permissionGranted = false;
    this._micPrimed = false; // ✅ 마이크 프라이밍 플래그
    this._isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  }

  _setStatus(msg, isError = false) {
    const el = document.getElementById('stt-status');
    if (!el) return;
    el.textContent = msg || '';
    el.className = `text-sm mt-2 min-h-6 ${isError ? 'text-red-500' : 'text-gray-500'}`;
  }

  init(textarea) {
    // ✅ [FIX 7] 이미 초기화된 경우 실제 recognition 존재 여부로 반환
    if (this.initialized) {
      this.textarea = textarea;
      return !!this.recognition;
    }

    this.textarea = textarea;

    // ✅ HTTPS/보안 컨텍스트 방어
    if (!window.isSecureContext) {
      this._setStatus('⚠️ 마이크(STT)는 HTTPS(보안 연결)에서만 동작합니다. (또는 샌드박스/iframe 권한 차단 가능)', true);
      this.initialized = false;
      return false;
    }

    // ✅ Web Speech API 초기화 (표준 + webkit 폴백)
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      this._setStatus('⚠️ 이 브라우저는 음성 인식을 지원하지 않습니다. Chrome(최신)에서 시도하세요.', true);
      this.initialized = false;
      return false;
    }

    // ✅ 전역 단일 인스턴스만 생성 (재생성 금지)
    if (!this.recognition) {
      this.initialized = true;
      this.recognition = new SR();
      this.recognition.continuous = true;
      this.recognition.interimResults = true;
      this.recognition.lang = 'ko-KR';

      this.recognition.onstart = () => {
        // ✅ [FIX 1] 미정의 필드 제거, anchorInsertPos 사용
        this.isRecording = true;
        this._setStatus('🎤 인식 중...');
        console.log('[STT] Started. anchorInsertPos:', this._anchorInsertPos);
      };

      this.recognition.onresult = (event) => {
        // ✅ 신규 결과만 처리 (중복 방지)
        let finalChunk = '';
        let interimChunk = '';

        for (let i = event.resultIndex; i < event.results.length; i++) {
          const r = event.results[i];
          const t = (r[0] && r[0].transcript) ? r[0].transcript : '';
          if (r.isFinal) finalChunk += t;
          else interimChunk += t;
        }

        // ✅ final은 누적, interim은 덮어쓰기
        if (finalChunk) {
          this._finalText += finalChunk;
          console.log('[STT] Final chunk added:', finalChunk);
        }
        this._interimText = interimChunk; // 덮어쓰기 (누적 아님)

        // ✅ 앵커 기반 삽입: spoken 텍스트를 앵커 구간에만 교체
        const spoken = this._finalText + this._interimText;
        this._updateSpokenTextInAnchors(spoken);

        // 상태 표시
        if (this._interimText) {
          this._setStatus(`🎤 인식 중: ${this._interimText}`);
        } else {
          this._setStatus('🎤 인식 중...');
        }
      };

      this.recognition.onerror = (event) => {
        console.error('[STT] Error:', event.error);

        // ✅ 모바일: 권한 거부 시 재시작 방지
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          this._setStatus('🚫 마이크 권한이 거부되었습니다. 브라우저 설정에서 마이크를 허용해주세요.', true);
          this.isRecording = false;
          this._permissionGranted = false;
          // 재시작 타이머 제거
          if (this._restartTimer) {
            clearTimeout(this._restartTimer);
            this._restartTimer = null;
          }
          return;
        }
        
        if (event.error === 'audio-capture') {
          this._setStatus('⚠️ 마이크를 사용할 수 없습니다. 다른 앱이 사용 중인지 확인하세요.', true);
          return;
        }

        // ✅ 모바일: no-speech 에러 무시 (흔한 현상)
        if (event.error === 'no-speech') {
          console.log('[STT] No speech detected, continuing...');
          return;
        }

        this._setStatus(`⚠️ STT 오류: ${event.error}`, true);
      };

      this.recognition.onend = () => {
        console.log('[STT] Recognition ended, isRecording:', this.isRecording);
        
        // ✅ 기본 OFF: 자동 재시작 금지 (Phase1에서는 안전하게 OFF)
        if (!this._shouldAutoRestart) {
          console.log('[STT] Auto-restart disabled');
          this.isRecording = false;
          this._setStatus('🎤 녹음이 종료되었습니다.');
          return;
        }

        // ✅ 자동 재시작이 켜진 경우 (명시적으로 활성화했을 때만)
        if (this.isRecording) {
          this._restartTimer = setTimeout(() => {
            if (this.isRecording && this._shouldAutoRestart) {
              console.log('[STT] Auto-restarting...');
              this._safeStart();
            }
          }, this._isMobile ? 500 : 250);
        }
      };

      return true;
    }
  }

  _safeStart() {
    if (!this.recognition) return;
    const now = Date.now();
    // ✅ start 연속호출 방지
    if (now - this._lastStartAt < 300) return;
    this._lastStartAt = now;

    try {
      this.recognition.start();
    } catch (e) {
      console.error('Failed to start STT:', e);
      // start 충돌은 흔함. 잠깐 뒤 재시도(녹음 중일 때만)
      if (this.isRecording) {
        this._restartTimer = setTimeout(() => {
          if (this.isRecording) this._safeStart();
        }, 400);
      }
    }
  }

  // ✅ primeMicOnce: 모바일 권한 반복 방지 (1회만)
  async _primeMicOnce() {
    if (this._micPrimed) return Promise.resolve();
    
    if (this._isMobile) {
      try {
        console.log('[STT] Priming microphone (one-time)...');
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach(track => track.stop()); // 즉시 해제
        this._micPrimed = true;
        this._permissionGranted = true;
        console.log('[STT] Microphone primed successfully');
        return Promise.resolve();
      } catch (err) {
        console.error('[STT] Permission denied:', err);
        this._setStatus('🚫 마이크 권한이 필요합니다. 브라우저 설정에서 허용해주세요.', true);
        return Promise.reject(err);
      }
    }
    
    this._micPrimed = true;
    return Promise.resolve();
  }

  async start() {
    if (!this.recognition || this.isRecording) return false;

    console.log('[STT] Start requested, isMobile:', this._isMobile);

    // ✅ [FIX 4] 마이크 프라이밍 실패 시 false 반환
    try {
      await this._primeMicOnce();
    } catch (err) {
      return false; // 권한 거부 시 중단
    }

    // ✅ 앵커 삽입: 녹음 시작 시 커서 위치에 앵커 삽입
    this._insertAnchors();

    this._finalText = '';
    this._interimText = '';
    this.isRecording = true;

    // ✅ 자동 재시작 OFF (기본값, Phase1 안전)
    this._shouldAutoRestart = false;
    
    this._setStatus('🎤 인식 준비 중...');
    this._safeStart();
    return true; // ✅ [FIX 4] 성공 반환
  }

  stop() {
    if (!this.recognition || !this.isRecording) return;

    console.log('[STT] Stop requested');
    this.isRecording = false;
    this._shouldAutoRestart = false; // ✅ 재시작 금지

    if (this._restartTimer) {
      clearTimeout(this._restartTimer);
      this._restartTimer = null;
    }

    try {
      this.recognition.stop();
    } catch (e) {
      console.error('[STT] Failed to stop:', e);
    }

    // ✅ 앵커 제거: 녹음 종료 시 앵커를 제거하고 텍스트만 남김
    this._removeAnchors();

    this._finalText = '';
    this._interimText = '';
    this._anchorsInserted = false; // ✅ [FIX 7] 확정

    this._setStatus('🎤 녹음이 종료되었습니다.');
    console.log('[STT] Stopped, anchors removed');
  }

  insertText(text) {
    // ✅ 불변조건1 유지: 현재 커서 위치 기준 삽입(유실 방지)
    const currentValue = this.textarea.value;
    const actualCursorPos = this.textarea.selectionStart;

    const before = currentValue.substring(0, actualCursorPos);
    const after = currentValue.substring(actualCursorPos);

    this.textarea.value = before + text + after;

    const newCursorPos = actualCursorPos + text.length;
    this.textarea.selectionStart = newCursorPos;
    this.textarea.selectionEnd = newCursorPos;
  }

  // ✅ 앵커 삽입: 녹음 시작 시 커서 위치에 앵커 삽입
  _insertAnchors() {
    if (this._anchorsInserted) return;

    const cursorPos = (typeof this.textarea.selectionStart === 'number')
      ? this.textarea.selectionStart
      : this.textarea.value.length;

    const before = this.textarea.value.substring(0, cursorPos);
    const after = this.textarea.value.substring(cursorPos);

    this.textarea.value = before + this._anchorStart + this._anchorEnd + after;
    
    // 커서를 앵커 사이로 이동
    const newCursorPos = before.length + this._anchorStart.length;
    this.textarea.selectionStart = newCursorPos;
    this.textarea.selectionEnd = newCursorPos;

    this._anchorsInserted = true;
    this._anchorInsertPos = cursorPos; // ✅ [FIX 1] 저장
    console.log('[STT] Anchors inserted at position:', cursorPos);
  }

  // ✅ [FIX 2,3] 앵커 범위 안전 탐색 헬퍼
  _findAnchorRange(text) {
    const s = text.indexOf(this._anchorStart);
    if (s === -1) return null;
    const e = text.indexOf(this._anchorEnd, s + this._anchorStart.length);
    if (e === -1) return null;
    if (e < s) return null; // ✅ [FIX 3] 순서 검증
    return { s, e };
  }

  // ✅ 앵커 제거: 녹음 종료 시 앵커만 제거하고 텍스트 유지
  _removeAnchors() {
    if (!this._anchorsInserted) return;

    const text = this.textarea.value;
    const range = this._findAnchorRange(text); // ✅ [FIX 3] 안전 탐색

    if (!range) {
      console.warn('[STT] Anchors not found during removal');
      this._anchorsInserted = false;
      return;
    }

    // 앵커 사이의 텍스트 추출
    const spokenText = text.substring(range.s + this._anchorStart.length, range.e);
    
    // 앵커 제거하고 텍스트만 남김
    this.textarea.value = 
      text.substring(0, range.s) + 
      spokenText + 
      text.substring(range.e + this._anchorEnd.length);
    
    // 커서를 spoken 텍스트 끝으로 이동
    const newCursorPos = range.s + spokenText.length;
    this.textarea.selectionStart = newCursorPos;
    this.textarea.selectionEnd = newCursorPos;

    this._anchorsInserted = false;
    console.log('[STT] Anchors removed, spoken text preserved:', spokenText);
  }

  // ✅ [FIX 2,3] 앵커 구간 업데이트: spoken 텍스트를 앵커 사이에만 교체
  _updateSpokenTextInAnchors(spokenText) {
    // ✅ [FIX 2] 앵커가 없거나 유실되면 재삽입 (중복 append 금지)
    if (!this._anchorsInserted) {
      console.warn('[STT] Anchors not inserted, reinserting...');
      this._insertAnchors();
    }

    const text = this.textarea.value;
    const range = this._findAnchorRange(text); // ✅ [FIX 3] 안전 탐색

    if (!range) {
      console.warn('[STT] Anchors missing/corrupted. Reinserting anchors...');
      // ✅ [FIX 2] 앵커 완전 유실/깨짐이면: 현재 커서 기준 재삽입 후 다시 시도
      this._anchorsInserted = false;
      this._insertAnchors();
      const text2 = this.textarea.value;
      const range2 = this._findAnchorRange(text2);
      if (!range2) return; // 그래도 실패면 포기 (중복 append는 절대 금지)
      const before2 = text2.substring(0, range2.s + this._anchorStart.length);
      const after2 = text2.substring(range2.e);
      this.textarea.value = before2 + spokenText + after2;
      const newCursorPos2 = range2.s + this._anchorStart.length + spokenText.length;
      this.textarea.selectionStart = newCursorPos2;
      this.textarea.selectionEnd = newCursorPos2;
      return;
    }

    // 정상: 앵커 사이만 교체
    const before = text.substring(0, range.s + this._anchorStart.length);
    const after = text.substring(range.e);
    this.textarea.value = before + spokenText + after;
    
    // 커서를 spoken 텍스트 끝으로 이동 (앵커 사이)
    const newCursorPos = range.s + this._anchorStart.length + spokenText.length;
    this.textarea.selectionStart = newCursorPos;
    this.textarea.selectionEnd = newCursorPos;
  }
}

// 전역 STTManager 인스턴스 (PATCH 3: 싱글턴)
const sttManager = new STTManager();

// ============================================
// API Helper Functions
// ============================================
// API Call Functions
// ============================================
// ✅ [PATCH] Rate Limit 멈춤 해결: 중복 요청 차단 + 429 자동 대기
let matrixApiAbortController = null;

async function callMatrixAPI(text, retryCount = 0) {
  // userId fallback: localStorage 또는 랜덤 생성
  let userId = localStorage.getItem('userId');
  if (!userId) {
    userId = `user-${Date.now()}-${Math.random().toString(36).substring(7)}`;
    localStorage.setItem('userId', userId);
  }

  try {
    // 이전 요청 취소 (중복 방지)
    if (matrixApiAbortController) {
      matrixApiAbortController.abort();
    }
    matrixApiAbortController = new AbortController();

    const response = await fetch('/api/matrix', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ text, userId }),
      signal: matrixApiAbortController.signal
    });

    // ✅ ONE-CHUNK PATCH: HTTP 상태 코드별 상세 에러 로깅
    if (!response.ok) {
      const statusCode = response.status;
      let errorDetail = '';
      let retryAfterSec = 60; // 기본값
      
      try {
        const result = await response.json();
        errorDetail = result.error?.message || result.message || 'Unknown error';
        // 서버가 제공한 retryAfterSec 우선 사용
        if (result.error?.retryAfterSec) {
          retryAfterSec = result.error.retryAfterSec;
        }
      } catch (e) {
        errorDetail = response.statusText || 'No error message';
      }
      
      // Retry-After 헤더 확인
      const retryAfterHeader = response.headers.get('Retry-After');
      if (retryAfterHeader) {
        retryAfterSec = Number(retryAfterHeader);
      }
      
      // 상세한 에러 로깅 (404/401/500/CORS)
      console.error(`[API ERROR] HTTP ${statusCode}:`, errorDetail);
      console.error(`[API ERROR] Request: POST /api/matrix`);
      console.error(`[API ERROR] Text length: ${text.length} chars`);
      
      // ✅ 429 Rate Limit 처리: retryAfterSec 정보를 에러에 포함
      if (statusCode === 429) {
        const error = new Error(`요청 한도 초과 (429)\n${retryAfterSec}초 후 재시도하세요.`);
        error.retryAfterSec = retryAfterSec;
        error.statusCode = 429;
        throw error;
      }
      
      // 에러 메시지 구성
      let userMessage = '';
      switch (statusCode) {
        case 400:
          userMessage = `잘못된 요청입니다 (400)\n${errorDetail}`;
          break;
        case 401:
          userMessage = `인증 실패 (401)\nAPI 키를 확인해주세요.\n${errorDetail}`;
          break;
        case 403:
          userMessage = `접근 권한 없음 (403)\n${errorDetail}`;
          break;
        case 404:
          userMessage = `API 엔드포인트를 찾을 수 없습니다 (404)\nURL: /api/matrix`;
          break;
        case 500:
        case 502:
        case 503:
          userMessage = `서버 오류 (${statusCode})\n잠시 후 재시도해주세요.\n${errorDetail}`;
          break;
        default:
          userMessage = `네트워크 오류 (${statusCode})\n${errorDetail}`;
      }
      
      throw new Error(userMessage);
    }

    const result = await response.json();
    
    if (!result.ok) {
      throw new Error(result.error?.message || 'Matrix API 호출 실패');
    }

    return result.data;
  } catch (error) {
    // Abort 에러는 조용히 처리
    if (error.name === 'AbortError') {
      console.log('[API] Request aborted');
      throw new Error('ABORTED');
    }
    
    // CORS 에러 감지
    if (error.message.includes('Failed to fetch') || error.name === 'TypeError') {
      console.error('[API ERROR] Network error (possibly CORS):');
      console.error('[API ERROR] - Check if server is running');
      console.error('[API ERROR] - Check CORS headers');
      console.error('[API ERROR] - Check browser console Network tab');
      throw new Error('네트워크 오류\nCORS 정책 또는 서버 연결 문제일 수 있습니다.\n브라우저 개발자 도구 > Network 탭을 확인하세요.');
    }
    
    console.error('[Matrix API Error]:', error);
    throw error;
  }
}

async function callQuizAPI(pointMap) {
  try {
    const response = await fetch('/api/quiz', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ pointMap })
    });

    const result = await response.json();
    
    if (!result.ok) {
      throw new Error(result.error.message || 'Quiz API 호출 실패');
    }

    return result.data;
  } catch (error) {
    console.error('Quiz API Error:', error);
    throw error;
  }
}

// ============================================
// Session API Functions (티켓 5)
// ============================================
async function saveSessionAPI(sessionData) {
  try {
    const response = await fetch('/api/sessions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(sessionData)
    });

    const result = await response.json();
    
    if (!result.ok) {
      throw new Error(result.error.message || '세션 저장 실패');
    }

    return result.data;
  } catch (error) {
    console.error('Session Save Error:', error);
    throw error;
  }
}

async function loadSessionsAPI() {
  try {
    const response = await fetch('/api/sessions', {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json'
      }
    });

    const result = await response.json();
    
    if (!result.ok) {
      throw new Error(result.error.message || '세션 불러오기 실패');
    }

    return result.data.sessions;
  } catch (error) {
    console.error('Session Load Error:', error);
    throw error;
  }
}

// [PATCH 1] 세션 단건 조회 API
async function loadSessionByIdAPI(sessionId) {
  try {
    const response = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'GET',
      headers: { 'Content-Type': 'application/json' }
    });

    const result = await response.json();

    if (!result.ok) {
      throw new Error(result.error?.message || '세션 상세 불러오기 실패');
    }

    // 기대 형태: { ok:true, data:{ session: {...} } } 또는 { ok:true, data:{...session} }
    const session = result.data?.session || result.data;
    if (!session || !session.sessionId) throw new Error('세션 데이터 형식이 올바르지 않습니다.');

    return session;
  } catch (error) {
    console.error('Session Detail Load Error:', error);
    throw error;
  }
}

function generateSessionId() {
  return 'session-' + Date.now() + '-' + Math.random().toString(36).substring(2, 15);
}

// [PATCH 2] 세션 저장 페이로드 생성 유틸
function buildSessionPayload({ includeQuiz = false, score = null, wrongNodeIds = [] } = {}) {
  if (!appState.matrixData) {
    throw new Error('분석 결과(matrixData)가 없어 저장할 수 없습니다.');
  }

  const payload = {
    sessionId: appState.currentSessionId || generateSessionId(),
    createdAt: new Date().toISOString(),
    inputText: appState.inputText || '',
    matrixData: appState.matrixData,
    quizResult: includeQuiz
      ? { score: score ?? 0, wrongNodeIds: Array.isArray(wrongNodeIds) ? wrongNodeIds : [] }
      : null
  };

  return payload;
}

function makeMatrixSaveKey() {
  // matrix 기준 중복 저장 방지 키(입력+요약/구조/포인트맵 해시 느낌)
  const textHead = (appState.inputText || '').slice(0, 80);
  const pmLen = appState.matrixData?.pointMap?.length || 0;
  const sum = appState.matrixData?.summary ? JSON.stringify(appState.matrixData.summary).slice(0, 120) : '';
  return `${textHead}__pm:${pmLen}__sum:${sum}`;
}

// ============================================
// Helper Functions
// ============================================
// ===============================
// Mindmap SVG Engine (Ticket 7)
// ===============================
// ===============================

// [A] SVG 텍스트 안전 처리 (innerHTML 금지, textContent만 사용)
function safeText(s) {
  if (s == null) return '';
  return String(s).replace(/\s+/g, ' ').trim();
}

// 중요도 점수
function importanceScore(imp) {
  if (imp === 'high') return 3;
  if (imp === 'medium') return 2;
  return 1;
}

// FNV-1a 해시(고정 ID 생성용) ✅ 필수 #5
function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

// id 생성(안정적) ✅ random 제거
function slugId(prefix, s) {
  const base = safeText(s).toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')  // 유니코드 문자/숫자만 남기고 -
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `${prefix}-${base || 'x'}-${hashStr(base)}`;
}

// [B] pointMap -> graph(nodes, links)
// Level 규칙(권장, 단순/명확):
// - brief: central + high
// - standard: central + high + medium
// - detail: central + all + 가상 노드(relatedConcepts에서 누락된 개념)
function buildMindmapGraph(pointMap, level) {
  const raw = Array.isArray(pointMap) ? pointMap : [];
  if (raw.length === 0) {
    return { nodes: [], links: [], centralId: null };
  }

  const centralRaw = raw.find(p => p && normalizeImportance(p?.importance) === 'high') || raw[0];

  const allow = (p) => {
    if (!p) return false;
    if (p === centralRaw) return true;
    const imp = normalizeImportance(p.importance);
    if (level === 'brief') return imp === 'high';
    if (level === 'standard') return imp === 'high' || imp === 'medium';
    return true; // detail
  };

  const conceptToId = new Map();
  const nodes = [];

  // --- helper: add node once
  function addNode(node) {
    if (!node || !node.id) return;
    if (nodesById.has(node.id)) return;
    nodesById.set(node.id, node);
    nodes.push(node);
    if (node.concept) conceptToId.set(node.concept, node.id);
  }

  const nodesById = new Map();

  // 1) 실제 pointMap 노드 등록
  for (const p of raw) {
    if (!allow(p)) continue;
    const concept = safeText(p.concept);
    const id = p.id ? safeText(p.id) : slugId('node', concept);
    addNode({
      id,
      concept,
      definition: safeText(p.definition),
      importance: normalizeImportance(p.importance),
      relatedConcepts: Array.isArray(p.relatedConcepts) ? p.relatedConcepts.map(safeText) : [],
      isVirtual: false,
      x: 0, y: 0, r: 0
    });
  }

  const centralId =
    (centralRaw && (centralRaw.id ? safeText(centralRaw.id) : conceptToId.get(safeText(centralRaw.concept))))
    || nodes[0].id;

  // 2) detail에서만: relatedConcepts에 없는 개념은 "가상 노드" 생성
  // - 가상 노드는 회색 처리용 flag(isVirtual=true)
  // - id는 stable-ish (slug 기반 + prefix)
  if (level === 'detail') {
    for (const n of nodes.slice()) {
      const rc = Array.isArray(n.relatedConcepts) ? n.relatedConcepts : [];
      for (const concept of rc) {
        if (!concept) continue;
        if (conceptToId.has(concept)) continue; // 이미 존재(실제 노드)
        // 가상 노드 생성
        const vid = slugId('v', concept);
        addNode({
          id: vid,
          concept,
          definition: '',            // 없으면 비워둠
          importance: 'low',         // 가상은 low로 고정
          relatedConcepts: [],
          isVirtual: true,
          x: 0, y: 0, r: 0
        });
      }
    }
  }

  // 3) links 생성
  const links = [];
  const seen = new Set();

  function addLink(a, b, kind) {
    if (!a || !b || a === b) return;
    const key = a < b ? `${a}__${b}` : `${b}__${a}`;
    if (seen.has(key)) return;
    seen.add(key);
    links.push({ source: a, target: b, kind: kind || 'rel' });
  }

  // 중앙 허브 링크 (모든 레벨에서)
  for (const n of nodes) {
    if (n.id !== centralId) addLink(centralId, n.id, 'hub');
  }

  // detail: relatedConcepts 기반 링크 (가상 노드도 여기에 연결됨)
  if (level === 'detail') {
    const idByConcept = (c) => conceptToId.get(c);
    for (const n of nodes) {
      const rc = Array.isArray(n.relatedConcepts) ? n.relatedConcepts : [];
      for (const c of rc) {
        const tid = idByConcept(c);
        if (tid) addLink(n.id, tid, 'rel');
      }
    }
  }

  return { nodes, links, centralId };
}

// [C] 방사형 배치 + 간단 충돌 완화(relax)
function radialLayout(graph, opts = {}) {
  const nodes = graph.nodes;
  const links = graph.links;
  const centralId = graph.centralId;
  if (!nodes || nodes.length === 0) return graph;

  const cfg = {
    centerX: 0,
    centerY: 0,
    baseRadius: 140,
    ringGap: 120,
    nodeRadius: 26,
    centralRadius: 34,
    ...opts
  };

  // 기본 반지름(중요도에 따라 크기 변화)
  for (const n of nodes) {
    const score = importanceScore(n.importance);
    n.r = cfg.nodeRadius + (score - 1) * 6; // low 26 / med 32 / high 38 근처
  }

  const central = nodes.find(n => n.id === centralId) || nodes[0];
  central.x = cfg.centerX;
  central.y = cfg.centerY;
  central.r = cfg.centralRadius + 6; // 중앙 강조

  // 중앙 제외 노드 정렬: 중요도 내림차순, 글자 길이 짧은 순(시각적 안정)
  const others = nodes.filter(n => n.id !== central.id).sort((a, b) => {
    const d = importanceScore(b.importance) - importanceScore(a.importance);
    if (d !== 0) return d;
    return a.concept.length - b.concept.length;
  });

  // 1링: high/medium 위주, 2링: 나머지 (노드 수에 따라 자동)
  const ring1Count = Math.min(10, Math.max(6, Math.ceil(others.length * 0.55)));
  const ring1 = others.slice(0, ring1Count);
  const ring2 = others.slice(ring1Count);

  function placeRing(ringNodes, radius) {
    const N = ringNodes.length;
    if (N === 0) return;
    for (let i = 0; i < N; i++) {
      const ang = (Math.PI * 2 * i) / N - Math.PI / 2; // 위쪽 시작
      ringNodes[i].x = cfg.centerX + Math.cos(ang) * radius;
      ringNodes[i].y = cfg.centerY + Math.sin(ang) * radius;
    }
  }

  placeRing(ring1, cfg.baseRadius);
  placeRing(ring2, cfg.baseRadius + cfg.ringGap);

  // 링크 기반 간단 당김(중앙/연관) + 충돌 완화
  relaxLayout(nodes, links, {
    iterations: 90,
    linkStrength: 0.012,
    repulseStrength: 1100,
    padding: 10
  });

  return graph;
}

function relaxLayout(nodes, links, opts) {
  const cfg = {
    iterations: 80,
    linkStrength: 0.01,
    repulseStrength: 900,
    padding: 8,
    ...opts
  };

  const byId = new Map(nodes.map(n => [n.id, n]));
  const pairs = [];

  // 충돌 체크 pairs(전체 O(n^2)지만 n이 크지 않다는 전제)
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) pairs.push([nodes[i], nodes[j]]);
  }

  for (let it = 0; it < cfg.iterations; it++) {
    // 1) 링크 스프링
    for (const e of links) {
      const a = byId.get(e.source);
      const b = byId.get(e.target);
      if (!a || !b) continue;

      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.max(1, Math.hypot(dx, dy));
      const desired = (e.kind === 'hub') ? 220 : 260; // 중앙 연결은 좀 더 가깝게
      const f = (dist - desired) * cfg.linkStrength;

      const ux = dx / dist;
      const uy = dy / dist;

      // 중앙 고정에 가까운 효과(중앙은 조금 덜 움직이게)
      const aw = (e.kind === 'hub') ? 0.25 : 0.5;
      const bw = (e.kind === 'hub') ? 0.75 : 0.5;

      a.x += ux * f * aw;
      a.y += uy * f * aw;
      b.x -= ux * f * bw;
      b.y -= uy * f * bw;
    }

    // 2) 노드 반발 + 충돌 해결
    for (const [a, b] of pairs) {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.max(1, Math.hypot(dx, dy));

      // 반발
      const rep = cfg.repulseStrength / (dist * dist);
      const ux = dx / dist;
      const uy = dy / dist;

      a.x -= ux * rep;
      a.y -= uy * rep;
      b.x += ux * rep;
      b.y += uy * rep;

      // 충돌(겹치면 밀기)
      const minDist = a.r + b.r + cfg.padding;
      if (dist < minDist) {
        const push = (minDist - dist) * 0.5;
        a.x -= ux * push;
        a.y -= uy * push;
        b.x += ux * push;
        b.y += uy * push;
      }
    }
  }
}

// [D] SVG 렌더 + 인터랙션 (hover/click + 하단 패널)
function renderMindmapSVG(mountEl, graph, uiState) {
  mountEl.innerHTML = ''; // SVG는 재렌더 방식(간단/안정)

  const nodes = graph.nodes || [];
  const links = graph.links || [];
  const centralId = graph.centralId;

  if (!nodes.length) {
    const empty = document.createElement('div');
    empty.className = 'p-4 text-sm opacity-80';
    empty.textContent = '마인드맵 데이터가 없습니다.';
    mountEl.appendChild(empty);
    return;
  }

  // 컨테이너
  const wrap = document.createElement('div');
  wrap.className = 'w-full';
  mountEl.appendChild(wrap);

  // SVG
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', '100%');
  svg.setAttribute('height', '420');
  svg.setAttribute('viewBox', '-420 -260 840 520');
  svg.style.display = 'block';
  svg.style.borderRadius = '16px';
  svg.style.background = 'rgba(15, 23, 42, 0.35)'; // 기존 톤 유지
  svg.style.border = '1px solid rgba(148, 163, 184, 0.2)';
  wrap.appendChild(svg);

  // ===== Pan/Zoom viewport group =====
  const gViewport = document.createElementNS(svg.namespaceURI, 'g');
  svg.appendChild(gViewport);

  const gLinks = document.createElementNS(svg.namespaceURI, 'g');
  const gNodes = document.createElementNS(svg.namespaceURI, 'g');
  gViewport.appendChild(gLinks);
  gViewport.appendChild(gNodes);

  // ===== Tooltip (SVG overlay) =====
  const gTooltip = document.createElementNS(svg.namespaceURI, 'g');
  svg.appendChild(gTooltip);

  let tooltipVisible = false;
  function showTooltip(x, y, title, desc) {
    gTooltip.innerHTML = '';
    tooltipVisible = true;

    const padX = 10, padY = 8;
    const maxW = 260;

    const text = document.createElementNS(svg.namespaceURI, 'text');
    text.setAttribute('x', x);
    text.setAttribute('y', y);
    text.setAttribute('fill', 'rgba(248,250,252,0.95)');
    text.setAttribute('font-size', '12');

    const t1 = document.createElementNS(svg.namespaceURI, 'tspan');
    t1.setAttribute('x', x);
    t1.setAttribute('dy', '0');
    t1.textContent = safeText(title).slice(0, 40);

    const t2 = document.createElementNS(svg.namespaceURI, 'tspan');
    t2.setAttribute('x', x);
    t2.setAttribute('dy', '16');
    t2.setAttribute('fill', 'rgba(226,232,240,0.9)');
    t2.textContent = safeText(desc).slice(0, 60);

    text.appendChild(t1);
    if (desc) text.appendChild(t2);

    gTooltip.appendChild(text);

    // bbox로 배경 사각형 생성
    const bbox = text.getBBox();
    const rect = document.createElementNS(svg.namespaceURI, 'rect');
    rect.setAttribute('x', bbox.x - padX);
    rect.setAttribute('y', bbox.y - padY);
    rect.setAttribute('rx', '10');
    rect.setAttribute('ry', '10');
    rect.setAttribute('width', Math.min(maxW, bbox.width + padX * 2));
    rect.setAttribute('height', bbox.height + padY * 2);
    rect.setAttribute('fill', 'rgba(15,23,42,0.92)');
    rect.setAttribute('stroke', 'rgba(148,163,184,0.35)');

    // rect를 text보다 아래로
    gTooltip.insertBefore(rect, text);
  }
  function hideTooltip() {
    if (!tooltipVisible) return;
    tooltipVisible = false;
    gTooltip.innerHTML = '';
  }

  const byId = new Map(nodes.map(n => [n.id, n]));

  // 하단 상세 패널
  const panel = document.createElement('div');
  panel.className = 'mt-3 p-4 rounded-2xl border border-slate-700/40 bg-slate-900/40';
  wrap.appendChild(panel);

  function setPanel(n) {
    if (!n) {
      panel.innerHTML = '';
      const p = document.createElement('div');
      p.className = 'text-sm opacity-80';
      p.textContent = '노드를 클릭하면 여기에서 정의/연결 개념을 볼 수 있습니다.';
      panel.appendChild(p);
      return;
    }

    panel.innerHTML = '';

    const title = document.createElement('div');
    title.className = 'text-base font-semibold';
    title.textContent = n.concept || '(개념)';
    panel.appendChild(title);

    const meta = document.createElement('div');
    meta.className = 'mt-1 text-xs opacity-80';
    meta.textContent = `${n.isVirtual ? '가상 노드 · ' : ''}중요도: ${n.importance || 'low'} · 연결: ${countNeighbors(n.id)}`;
    panel.appendChild(meta);

    const def = document.createElement('div');
    def.className = 'mt-3 text-sm leading-6';
    def.textContent = n.definition || '정의 정보가 없습니다.';
    panel.appendChild(def);

    const rel = document.createElement('div');
    rel.className = 'mt-3 text-xs opacity-90';
    const rc = Array.isArray(n.relatedConcepts) ? n.relatedConcepts.filter(Boolean) : [];
    rel.textContent = rc.length ? `관련 개념: ${rc.slice(0, 10).join(', ')}` : '관련 개념: 없음';
    panel.appendChild(rel);
  }

  function countNeighbors(id) {
    let c = 0;
    for (const e of links) if (e.source === id || e.target === id) c++;
    return c;
  }

  // 링크 path 생성(곡선 베지어)
  function linkPath(a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;

    // 수직/수평 어느 쪽이든 살짝 휘게
    const norm = Math.max(1, Math.hypot(dx, dy));
    const nx = -dy / norm;
    const ny = dx / norm;

    // 중앙 연결은 덜 휘게, rel은 더 휘게
    const curve = (a.id === centralId || b.id === centralId) ? 18 : 32;

    const cx = mx + nx * curve;
    const cy = my + ny * curve;

    return `M ${a.x} ${a.y} Q ${cx} ${cy} ${b.x} ${b.y}`;
  }

  // 멀티라인 라벨 함수
  function wrapTextLines(str, maxCharsPerLine) {
    const s = safeText(str);
    if (!s) return [''];
    const words = s.split(' ');
    const lines = [];
    let cur = '';
    for (const w of words) {
      const next = cur ? (cur + ' ' + w) : w;
      if (next.length <= maxCharsPerLine) {
        cur = next;
      } else {
        if (cur) lines.push(cur);
        // 단어가 너무 길면 잘라서 넣기
        if (w.length > maxCharsPerLine) {
          lines.push(w.slice(0, maxCharsPerLine));
          cur = w.slice(maxCharsPerLine);
        } else {
          cur = w;
        }
      }
    }
    if (cur) lines.push(cur);
    return lines.slice(0, 3); // 최대 3줄
  }

  function renderMultilineLabel(x, y, textStr, isCentral) {
    const label = document.createElementNS(svg.namespaceURI, 'text');
    label.setAttribute('x', x);
    label.setAttribute('y', y);
    label.setAttribute('text-anchor', 'middle');
    label.setAttribute('font-size', isCentral ? '13' : '12');
    label.setAttribute('fill', 'rgba(248, 250, 252, 0.95)');
    label.style.userSelect = 'none';

    const maxChars = isCentral ? 8 : 10; // 줄당 글자수(대략)
    const lines = wrapTextLines(textStr, maxChars);

    // 첫 줄을 위로 올려 중심 맞춤
    const startDy = (lines.length === 1) ? 5 : (lines.length === 2) ? -2 : -10;

    for (let i = 0; i < lines.length; i++) {
      const tspan = document.createElementNS(svg.namespaceURI, 'tspan');
      tspan.setAttribute('x', x);
      tspan.setAttribute('dy', i === 0 ? String(startDy) : '14');
      tspan.textContent = lines[i];
      label.appendChild(tspan);
    }
    return label;
  }

  // 스타일(색 지정 대신 opacity/lineWidth 중심)
  function applyLinkStyle(pathEl, kind) {
    pathEl.setAttribute('fill', 'none');
    pathEl.setAttribute('stroke', 'rgba(226, 232, 240, 0.35)');
    pathEl.setAttribute('stroke-width', kind === 'hub' ? '2' : '1.4');
  }

  function applyNodeStyle(circleEl, n, isSelected, isHovered) {
    const imp = n.importance || 'low';
    const baseOpacity = (imp === 'high') ? 0.95 : (imp === 'medium') ? 0.8 : 0.7;

    // stroke
    circleEl.setAttribute('stroke', 'rgba(226, 232, 240, 0.55)');
    circleEl.setAttribute('stroke-width', (n.id === centralId) ? '3' : '2');

    // fill(색은 고정하지 않고 톤만 유지: opacity 차이로 구분)
    circleEl.setAttribute('fill', 'rgba(59, 130, 246, 0.22)'); // 동일 톤
    circleEl.setAttribute('fill-opacity', String(baseOpacity));

    // 가상 노드: 회색 톤(동일 팔레트 내에서 opacity/채도만 낮춤)
    if (n.isVirtual) {
      circleEl.setAttribute('fill', 'rgba(148, 163, 184, 0.18)');
      circleEl.setAttribute('stroke', 'rgba(226, 232, 240, 0.35)');
    }

    if (isSelected) {
      circleEl.setAttribute('stroke', 'rgba(250, 204, 21, 0.95)');
      circleEl.setAttribute('stroke-width', '3.2');
    } else if (isHovered) {
      circleEl.setAttribute('stroke', 'rgba(125, 211, 252, 0.95)');
      circleEl.setAttribute('stroke-width', '3');
    }
  }

  // 상태
  let hoveredId = null;
  let selectedId = uiState && uiState.selectedMindmapNodeId ? uiState.selectedMindmapNodeId : null;

  // 렌더: links
  const linkEls = [];
  for (const e of links) {
    const a = byId.get(e.source);
    const b = byId.get(e.target);
    if (!a || !b) continue;

    const p = document.createElementNS(svg.namespaceURI, 'path');
    p.setAttribute('d', linkPath(a, b));
    applyLinkStyle(p, e.kind);

    // hover 강조(링크도 반응)
    p.addEventListener('mouseenter', () => {
      p.setAttribute('stroke', 'rgba(226, 232, 240, 0.7)');
      p.setAttribute('stroke-width', e.kind === 'hub' ? '2.6' : '2.0');
    });
    p.addEventListener('mouseleave', () => {
      applyLinkStyle(p, e.kind);
      syncHighlight();
    });

    gLinks.appendChild(p);
    linkEls.push({ el: p, edge: e });
  }

  // 렌더: nodes
  const nodeEls = new Map();

  for (const n of nodes) {
    const group = document.createElementNS(svg.namespaceURI, 'g');
    group.setAttribute('cursor', 'pointer');
    group.setAttribute('data-node', '1'); // ✅ PATCH 5: 이 g는 노드임

    // 클릭 영역(투명 큰 원)
    const hit = document.createElementNS(svg.namespaceURI, 'circle');
    hit.setAttribute('cx', n.x);
    hit.setAttribute('cy', n.y);
    hit.setAttribute('r', Math.max(22, n.r + 10));
    hit.setAttribute('fill', 'transparent');

    const c = document.createElementNS(svg.namespaceURI, 'circle');
    c.setAttribute('cx', n.x);
    c.setAttribute('cy', n.y);
    c.setAttribute('r', n.r);

    const isCentral = (n.id === centralId);
    const t = renderMultilineLabel(n.x, n.y, n.concept || '개념', isCentral);

    // 이벤트 (툴팁 + 강조)
    group.addEventListener('mouseenter', () => {
      hoveredId = n.id;
      // 툴팁 위치: 노드 오른쪽 위
      const tx = n.x + 18;
      const ty = n.y - 18;
      const desc = n.definition ? n.definition : (n.isVirtual ? '가상 노드(관련 개념)' : '');
      showTooltip(tx, ty, n.concept || '개념', desc);
      syncHighlight();
    });
    group.addEventListener('mouseleave', () => {
      hoveredId = null;
      hideTooltip();
      syncHighlight();
    });
    group.addEventListener('click', () => {
      selectedId = n.id;
      if (uiState) uiState.selectedMindmapNodeId = n.id;
      setPanel(n);
      syncHighlight();
    });

    group.appendChild(hit);
    group.appendChild(c);
    group.appendChild(t);
    gNodes.appendChild(group);

    nodeEls.set(n.id, { group, circle: c, text: t, node: n });
  }

  function isNeighbor(aId, bId) {
    for (const e of links) {
      if ((e.source === aId && e.target === bId) || (e.source === bId && e.target === aId)) return true;
    }
    return false;
  }

  function syncHighlight() {
    for (const [id, obj] of nodeEls) {
      const isSel = id === selectedId;
      const isHov = id === hoveredId;

      applyNodeStyle(obj.circle, obj.node, isSel, isHov);

      // 비선택/비호버 상태에서 약간 흐리게(선택이 있을 때만)
      if (selectedId && !isSel && !isNeighbor(id, selectedId)) {
        obj.group.setAttribute('opacity', '0.35');
      } else if (hoveredId && !isHov && !isNeighbor(id, hoveredId)) {
        obj.group.setAttribute('opacity', '0.55');
      } else {
        obj.group.setAttribute('opacity', '1');
      }
    }

    // 링크도 강조/흐림
    for (const { el, edge } of linkEls) {
      const activeA = selectedId || hoveredId;
      if (!activeA) {
        // 기본
        applyLinkStyle(el, edge.kind);
        el.setAttribute('opacity', '1');
      } else {
        const touched = (edge.source === activeA || edge.target === activeA);
        el.setAttribute('opacity', touched ? '1' : '0.25');
        if (touched) {
          el.setAttribute('stroke', 'rgba(226, 232, 240, 0.75)');
          el.setAttribute('stroke-width', edge.kind === 'hub' ? '2.6' : '2.0');
        } else {
          applyLinkStyle(el, edge.kind);
        }
      }
    }
  }

  // ===== Pan / Zoom state =====
  const viewState = uiState._mindmapViewState || (uiState._mindmapViewState = {
    scale: 1,
    tx: 0,
    ty: 0
  });

  let isPanning = false;
  let panStart = { x: 0, y: 0, tx: 0, ty: 0 };

  function applyTransform() {
    gViewport.setAttribute('transform', `translate(${viewState.tx} ${viewState.ty}) scale(${viewState.scale})`);
  }
  applyTransform();

  // 좌표 변환: client -> SVG(viewBox) 좌표
  function clientToSvgPoint(clientX, clientY) {
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const ctm = svg.getScreenCTM();
    if (!ctm) return { x: 0, y: 0 };
    const inv = ctm.inverse();
    const sp = pt.matrixTransform(inv);
    return { x: sp.x, y: sp.y };
  }

  // ✅ PATCH 5: Pan 시작 조건 완화(노드만 예외 처리)
  svg.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;

    // ✅ 노드 위에서는 pan 시작 금지 (클릭/선택이 우선)
    const target = e.target;
    if (target && target.closest && target.closest('[data-node="1"]')) {
      return;
    }

    // tooltip 위에서도 pan 시작 금지(선택 사항)
    if (target && target.closest && target.closest('g') === gTooltip) {
      return;
    }

    isPanning = true;
    panStart = { x: e.clientX, y: e.clientY, tx: viewState.tx, ty: viewState.ty };
    hideTooltip();
  });

  // ✅ 필수 #4: window mousemove/mouseup 리스너 누적 제거
  // ===== 기존 window 리스너 누적 방지 =====
  if (uiState && uiState._mmMove) window.removeEventListener('mousemove', uiState._mmMove);
  if (uiState && uiState._mmUp) window.removeEventListener('mouseup', uiState._mmUp);

  const mmMove = (e) => {
    if (!isPanning) return;
    e.preventDefault(); // ✅ PATCH 5: 드래그 중 텍스트 선택 방지
    const dx = e.clientX - panStart.x;
    const dy = e.clientY - panStart.y;
    viewState.tx = panStart.tx + dx;
    viewState.ty = panStart.ty + dy;
    applyTransform();
  };

  const mmUp = () => {
    isPanning = false;
  };

  if (uiState) {
    uiState._mmMove = mmMove;
    uiState._mmUp = mmUp;
  }

  window.addEventListener('mousemove', mmMove);
  window.addEventListener('mouseup', mmUp);

  // ✅ 필수 #2: wheel zoom "커서 고정" 정확 구현
  svg.addEventListener('wheel', (e) => {
    e.preventDefault();

    const delta = Math.sign(e.deltaY);
    const zoomFactor = (delta > 0) ? 0.92 : 1.08;
    const newScale = Math.min(2.2, Math.max(0.6, viewState.scale * zoomFactor));
    if (newScale === viewState.scale) return;

    // 커서 좌표 -> SVG 좌표(viewBox 기준)
    const p = clientToSvgPoint(e.clientX, e.clientY);

    // transform: translate(tx,ty) scale(s)
    // world = (p - t)/s
    const worldX = (p.x - viewState.tx) / viewState.scale;
    const worldY = (p.y - viewState.ty) / viewState.scale;

    viewState.scale = newScale;

    // t' = p - world*s'
    viewState.tx = p.x - worldX * viewState.scale;
    viewState.ty = p.y - worldY * viewState.scale;

    applyTransform();
  }, { passive: false });

  // 초기 패널
  if (selectedId && byId.has(selectedId)) setPanel(byId.get(selectedId));
  else setPanel(null);

  // 초기 스타일 동기화
  syncHighlight();
}

// ============================================
// Structure 탭: 참고서식 요약정리 + 용어정리 강화
// ============================================

// brief/standard/detail 필터 규칙(마인드맵과 동일 컨셉)
function allowByLevel(node, level, centralNode) {
  if (!node) return false;
  if (centralNode && node.id === centralNode.id) return true;
  const imp = normalizeImportance(node.importance);
  if (level === 'brief') return imp === 'high';
  if (level === 'standard') return imp === 'high' || imp === 'medium';
  return true; // detail
}

// pointMap에서 중앙 노드 선택: high 우선, 없으면 첫 번째
function pickCentral(pointMap) {
  const arr = Array.isArray(pointMap) ? pointMap : [];
  return arr.find(p => normalizeImportance(p?.importance) === 'high') || arr[0] || null;
}

// 관련 개념 찾기: concept명으로 실제 node 찾기
function buildConceptIndex(pointMap) {
  const idx = new Map();
  const arr = Array.isArray(pointMap) ? pointMap : [];
  for (const p of arr) {
    const c = safeText(p?.concept);
    if (c) idx.set(c, p);
  }
  return idx;
}

// detail에서만: relatedConcept가 없는 경우 "가상 용어" 만들기 (회색)
function getRelatedNodesOrVirtual(node, conceptIndex, level) {
  const rc = Array.isArray(node?.relatedConcepts) ? node.relatedConcepts : [];
  const out = [];

  for (const raw of rc) {
    const concept = safeText(raw);
    if (!concept) continue;

    const real = conceptIndex.get(concept);
    if (real) {
      out.push({
        type: 'real',
        id: safeText(real.id || ''),
        concept: safeText(real.concept),
        definition: safeText(real.definition),
        importance: normalizeImportance(real.importance),
      });
    } else if (level === 'detail') {
      out.push({
        type: 'virtual',
        id: slugId('v', concept), // PATCH 4: 마인드맵과 동일한 ID 체계
        concept,
        definition: '', // 없으면 비움
        importance: 'low',
      });
    }
  }
  return out;
}

// '참고서식 구조화' HTML 생성
function renderStructureStudyGuide(pointMap, level) {
  const arr = Array.isArray(pointMap) ? pointMap : [];
  if (!arr.length) {
    return '<p class="text-gray-500 text-center py-8">구조화할 데이터가 없습니다.</p>';
  }

  const central = pickCentral(arr);
  const conceptIndex = buildConceptIndex(arr);

  // 1) 레벨 필터로 용어 후보 추리기
  const filtered = arr
    .filter(n => allowByLevel(n, level, central))
    .map(n => ({
      type: 'real',
      id: safeText(n.id || ''),
      concept: safeText(n.concept),
      definition: safeText(n.definition),
      importance: normalizeImportance(n.importance),
      relatedConcepts: Array.isArray(n.relatedConcepts) ? n.relatedConcepts.map(safeText) : []
    }))
    .filter(n => n.concept); // concept 없는 건 제거

  // 2) 중앙을 맨 위로 고정, 나머지는 중요도/길이 기준 정렬
  function impScore(imp) {
    if (imp === 'high') return 3;
    if (imp === 'medium') return 2;
    return 1;
  }

  const centralId = safeText(central?.id || '');
  const terms = filtered
    .sort((a, b) => {
      // 중앙 최우선
      if (a.id === centralId) return -1;
      if (b.id === centralId) return 1;
      // 중요도 높은 순
      const d = impScore(b.importance) - impScore(a.importance);
      if (d !== 0) return d;
      // 개념 길이 짧은 순
      return (a.concept.length || 0) - (b.concept.length || 0);
    });

  // 3) HTML 렌더링
  const mainTitle = central?.concept ? safeText(central.concept) : '핵심 주제';

  const headerHTML = `
    <div class="p-4 rounded-xl border border-indigo-200 bg-indigo-50">
      <div class="text-sm font-semibold text-indigo-900">핵심 주제</div>
      <div class="mt-1 text-base text-gray-800 font-bold">${escapeHTML(mainTitle)}</div>
      <div class="mt-1 text-xs text-gray-600">
        구조화 방식: 용어 정리(용어: 정의) 중심 · 레벨: ${escapeHTML(level)}
      </div>
    </div>
  `;

  // 용어 항목 카드
  const itemsHTML = terms.map((t, idx) => {
    const def = t.definition || '정의 정보가 없습니다.';
    const badge =
      t.importance === 'high' ? 'bg-red-100 text-red-700' :
      t.importance === 'medium' ? 'bg-yellow-100 text-yellow-700' :
      'bg-gray-100 text-gray-700';

    // detail에서만 하위(관련 용어) 표시 + 가상 용어 포함
    let childrenHTML = '';
    if (level === 'detail') {
      const children = getRelatedNodesOrVirtual(t, conceptIndex, level);

      if (children.length) {
        childrenHTML = `
          <div class="mt-3 pl-4 border-l-2 border-gray-200">
            <div class="text-xs font-semibold text-gray-700 mb-2">관련 용어</div>
            <ul class="space-y-2">
              ${children.slice(0, 10).map(ch => {
                const isVirtual = ch.type === 'virtual';
                const chClass = isVirtual ? 'text-gray-500' : 'text-gray-700';
                const dotClass = isVirtual ? 'bg-gray-300' : 'bg-indigo-400';
                const chDef = ch.definition ? ch.definition : (isVirtual ? '정의 정보 없음(가상 용어)' : '정의 정보 없음');

                return `
                  <li class="flex gap-2 ${chClass}">
                    <span class="mt-2 w-2 h-2 rounded-full ${dotClass} shrink-0"></span>
                    <div class="min-w-0">
                      <div class="text-sm font-semibold">${escapeHTML(ch.concept)}</div>
                      <div class="text-xs opacity-90">${escapeHTML(chDef)}</div>
                    </div>
                  </li>
                `;
              }).join('')}
            </ul>
          </div>
        `;
      } else {
        childrenHTML = `
          <div class="mt-3 pl-4 border-l-2 border-gray-200">
            <div class="text-xs text-gray-500">관련 용어: 없음</div>
          </div>
        `;
      }
    }

    return `
      <div class="p-4 rounded-xl border border-gray-200 bg-white">
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <div class="text-xs text-gray-500 mb-1">용어 ${idx + 1}</div>
            <div class="text-lg font-bold text-gray-900">${escapeHTML(t.concept)}</div>
          </div>
          <span class="px-2 py-1 text-xs font-bold rounded ${badge}">
            ${escapeHTML(t.importance)}
          </span>
        </div>

        <div class="mt-2 text-sm text-gray-800 leading-6">
          <span class="font-semibold text-gray-700">정의:</span>
          <span class="ml-1">${escapeHTML(def)}</span>
        </div>

        ${childrenHTML}
      </div>
    `;
  }).join('');

  // 최종 래핑(참고서 "요약 정리" 느낌)
  return `
    <div class="space-y-4">
      ${headerHTML}
      <div class="grid grid-cols-1 gap-3">
        ${itemsHTML}
      </div>
    </div>
  `;
}

// ============================================
// Views Definition
// ============================================
const views = {
  home: {
    title: 'Home',
    render: () => `
      <div class="min-h-[70vh] max-w-6xl mx-auto">
        <!-- Hero Section -->
        <div class="rounded-3xl border border-slate-200 bg-gradient-to-br from-white to-slate-50 p-8 shadow-sm">
          <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-6">
            <div class="min-w-0">
              <div class="inline-flex items-center gap-2 rounded-full bg-slate-900 text-white px-3 py-1 text-xs font-semibold">
                <i class="fas fa-bolt"></i> Voice → Study Engine
              </div>
              <h1 class="mt-4 text-4xl font-extrabold tracking-tight text-slate-900">
                음성·텍스트를 <span class="text-blue-600">시험과 기억</span>으로 바꾸는 학습 엔진
              </h1>
              <p class="mt-3 text-slate-600 text-base leading-7">
                녹음·타이핑·붙여넣기를 섞어 입력하면, AI가 요약(3단계)·구조화·마인드맵·퀴즈까지 한 번에 생성합니다.
              </p>

              <div class="mt-6 flex flex-col sm:flex-row gap-3">
                <button id="btn-start"
                  class="rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold px-6 py-4 text-lg shadow-sm transition">
                  새 학습 시작 <i class="fas fa-arrow-right ml-2"></i>
                </button>
                <button id="btn-how"
                  class="rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-900 font-bold px-6 py-4 text-lg transition">
                  사용법 보기 <i class="fas fa-circle-info ml-2"></i>
                </button>
              </div>
            </div>

            <div class="w-full md:w-[340px] rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div class="text-sm font-bold text-slate-900 mb-3">핵심 기능</div>
              <ul class="space-y-2 text-sm text-slate-600">
                <li class="flex items-start gap-2">
                  <i class="fas fa-check-circle text-emerald-500 mt-0.5"></i>
                  <span>음성 + 타이핑 혼합 입력(유실 방지)</span>
                </li>
                <li class="flex items-start gap-2">
                  <i class="fas fa-check-circle text-emerald-500 mt-0.5"></i>
                  <span>요약 3단계(간단/표준/상세)</span>
                </li>
                <li class="flex items-start gap-2">
                  <i class="fas fa-check-circle text-emerald-500 mt-0.5"></i>
                  <span>구조화(용어:정의) + SVG 마인드맵</span>
                </li>
                <li class="flex items-start gap-2">
                  <i class="fas fa-check-circle text-emerald-500 mt-0.5"></i>
                  <span>자동 퀴즈 생성 + 점수 저장</span>
                </li>
              </ul>
            </div>
          </div>

          <!-- Feature Cards -->
          <div class="mt-8 grid grid-cols-1 md:grid-cols-3 gap-4">
            <div class="rounded-2xl border border-slate-200 bg-white p-5 hover:shadow-md transition">
              <div class="text-sm font-bold text-slate-900">
                <i class="fas fa-microphone text-red-500 mr-2"></i>입력
              </div>
              <div class="mt-2 text-sm text-slate-600">녹음/타이핑/붙여넣기 혼합</div>
            </div>
            <div class="rounded-2xl border border-slate-200 bg-white p-5 hover:shadow-md transition">
              <div class="text-sm font-bold text-slate-900">
                <i class="fas fa-brain text-blue-500 mr-2"></i>분석
              </div>
              <div class="mt-2 text-sm text-slate-600">요약·구조화·마인드맵 생성</div>
            </div>
            <div class="rounded-2xl border border-slate-200 bg-white p-5 hover:shadow-md transition">
              <div class="text-sm font-bold text-slate-900">
                <i class="fas fa-question-circle text-purple-500 mr-2"></i>평가
              </div>
              <div class="mt-2 text-sm text-slate-600">퀴즈+점수 저장으로 복습</div>
            </div>
          </div>
        </div>

        <!-- Recent Sessions -->
        <div id="recent-sessions-container" class="mt-8">
          <div class="flex items-center justify-between mb-3">
            <h2 class="text-xl font-extrabold text-slate-900">
              <i class="fas fa-history text-emerald-600 mr-2"></i>최근 학습
            </h2>
          </div>
          <div id="recent-sessions-list" class="space-y-3">
            <div class="rounded-2xl border border-slate-200 bg-white p-6 text-slate-500">
              <i class="fas fa-spinner fa-spin mr-2"></i> 불러오는 중...
            </div>
          </div>
        </div>
      </div>
    `,
    init: async () => {
      document.getElementById('btn-start').addEventListener('click', () => {
        navManager.navTo('input');
      });

      // 사용법 보기 버튼
      const btnHow = document.getElementById('btn-how');
      if (btnHow) {
        btnHow.addEventListener('click', () => {
          alert('사용법:\n\n1. "새 학습 시작" → 입력 화면\n2. 타이핑 또는 🎤 녹음 버튼 클릭\n3. AI 분석 시작 → 요약/구조/마인드맵\n4. 퀴즈 생성 → 점수 확인\n5. 홈에서 최근 학습 3개 확인');
        });
      }
      
      // [PATCH 4] 최근 학습 정확히 3개만 불러오기
      try {
        let sessions = await loadSessionsAPI();

        // 정렬 + 슬라이스 (최신순 3개)
        sessions = (sessions || []).slice().sort((a, b) => {
          const ta = new Date(a.createdAt || 0).getTime();
          const tb = new Date(b.createdAt || 0).getTime();
          return tb - ta;
        }).slice(0, 3);

        const listContainer = document.getElementById('recent-sessions-list');
        
        if (sessions.length === 0) {
          listContainer.innerHTML = `
            <div class="rounded-2xl border border-slate-200 bg-white p-8 text-center">
              <i class="fas fa-inbox text-slate-300 text-5xl mb-3"></i>
              <p class="text-slate-600">아직 저장된 학습 기록이 없습니다.</p>
              <p class="text-sm text-slate-400 mt-2">첫 학습을 시작해보세요!</p>
            </div>
          `;
        } else {
          listContainer.innerHTML = sessions.map((session, idx) => {
            const date = new Date(session.createdAt);
            const dateStr = date.toLocaleString('ko-KR', {
              month: '2-digit',
              day: '2-digit',
              hour: '2-digit',
              minute: '2-digit'
            });
            
            const preview = session.inputText.substring(0, 100) + (session.inputText.length > 100 ? '...' : '');
            const hasQuiz = session.quizResult && typeof session.quizResult.score === 'number';
            const score = hasQuiz ? session.quizResult.score : null;
            
            const scoreBadge = hasQuiz
              ? score >= 80
                ? 'bg-emerald-100 text-emerald-700 border-emerald-200'
                : score >= 60
                ? 'bg-amber-100 text-amber-700 border-amber-200'
                : 'bg-red-100 text-red-700 border-red-200'
              : 'bg-slate-100 text-slate-600 border-slate-200';

            return `
              <div class="session-item rounded-2xl border-2 border-slate-200 bg-white p-5 hover:border-blue-400 hover:shadow-md cursor-pointer transition" data-session-id="${escapeHTML(session.sessionId)}">
                <div class="flex items-start justify-between gap-3 mb-3">
                  <div class="flex items-center gap-2 text-sm font-semibold text-slate-700">
                    <i class="fas fa-clock text-slate-400"></i>
                    ${escapeHTML(dateStr)}
                  </div>
                  ${hasQuiz ? `
                    <span class="px-3 py-1 text-xs font-bold rounded-lg border ${scoreBadge}">
                      점수 ${score}%
                    </span>
                  ` : `
                    <span class="px-3 py-1 text-xs font-bold rounded-lg border ${scoreBadge}">
                      수동 저장
                    </span>
                  `}
                </div>
                <p class="text-sm text-slate-600 leading-6">${escapeHTML(preview)}</p>
              </div>
            `;
          }).join('');
          
          // [PATCH 5-C] 세션 클릭 시 sessionDetail로 이동
          document.querySelectorAll('.session-item').forEach(item => {
            item.addEventListener('click', async (e) => {
              const sessionId = item.dataset.sessionId;
              if (!sessionId) return;

              e.preventDefault();
              e.stopPropagation();

              // 상세 불러오기
              try {
                const session = await loadSessionByIdAPI(sessionId);
                appState.currentSessionId = session.sessionId;
                appState.currentSession = session;
                navManager.navTo('sessionDetail');
              } catch (err) {
                alert(`세션 상세 불러오기 실패: ${err.message}`);
              }
            });
          });
        }
      } catch (error) {
        const listContainer = document.getElementById('recent-sessions-list');
        listContainer.innerHTML = `
          <div class="rounded-2xl border border-red-200 bg-red-50 p-8 text-center">
            <i class="fas fa-exclamation-triangle text-red-400 text-5xl mb-3"></i>
            <p class="text-red-700 font-semibold">학습 기록을 불러오는 데 실패했습니다.</p>
            <p class="text-sm text-red-600 mt-2">잠시 후 다시 시도해주세요.</p>
          </div>
        `;
        console.error('Failed to load sessions:', error);
      }
    }
  },

  input: {
    title: 'Input',
    render: () => `
      <div class="bg-white rounded-lg shadow-lg p-8 max-w-4xl mx-auto">
        <h2 class="text-3xl font-bold text-gray-800 mb-6">
          <i class="fas fa-edit"></i> 학습 자료 입력
        </h2>
        
        <div class="mb-4">
          <label class="block text-gray-700 font-bold mb-2">
            학습할 내용을 입력하세요 (타이핑 또는 음성)
          </label>
          <textarea 
            id="input-text" 
            class="w-full h-64 p-4 border-2 border-gray-300 rounded-lg focus:border-blue-500 focus:outline-none"
            placeholder="예시: 인공지능은 컴퓨터가 인간처럼 생각하고 학습할 수 있도록 하는 기술입니다..."
          >${appState.inputText}</textarea>
          <div id="stt-status" class="text-sm text-gray-500 mt-2 min-h-6"></div>
        </div>

        <div class="flex gap-4 mb-4">
          <button id="btn-record" class="flex-1 bg-red-500 hover:bg-red-600 text-white font-bold py-3 px-6 rounded-lg">
            <i class="fas fa-microphone"></i> 녹음 시작
          </button>
          <button id="btn-stop" class="flex-1 bg-gray-500 hover:bg-gray-600 text-white font-bold py-3 px-6 rounded-lg" disabled>
            <i class="fas fa-stop"></i> 녹음 중지
          </button>
        </div>

        <button id="btn-analyze" class="w-full bg-blue-500 hover:bg-blue-600 text-white font-bold py-4 px-6 rounded-lg text-xl">
          AI 분석 시작 <i class="fas fa-brain ml-2"></i>
        </button>

        <div class="mt-6 p-4 bg-yellow-50 border border-yellow-200 rounded-lg">
          <h3 class="font-bold text-yellow-800 mb-2"><i class="fas fa-info-circle"></i> STT 테스트 가이드</h3>
          <ul class="text-sm text-yellow-700 space-y-1">
            <li>• T1: 먼저 "인공지능은 "을 타이핑 → 녹음 버튼 → "머신러닝입니다" 말하기</li>
            <li>• T2: 문장 중간에 커서 놓고 녹음 → 그 위치에 삽입되는지 확인</li>
            <li>• T3: 녹음 중에 타이핑이나 붙여넣기 → 텍스트 유실 없는지 확인</li>
          </ul>
        </div>
      </div>
    `,
    init: () => {
      console.log('[INPUT VIEW] Initializing...');
      
      const textarea = document.getElementById('input-text');
      const btnRecord = document.getElementById('btn-record');
      const btnStop = document.getElementById('btn-stop');
      const btnAnalyze = document.getElementById('btn-analyze');
      const statusDiv = document.getElementById('stt-status');

      console.log('[INPUT VIEW] Elements found:', {
        textarea: !!textarea,
        btnRecord: !!btnRecord,
        btnStop: !!btnStop,
        btnAnalyze: !!btnAnalyze,
        statusDiv: !!statusDiv
      });

      // ✅ PATCH: InputCore + STTManager 통합
      const supported = window.sttManager && window.sttManager.isSupported();
      console.log('[INPUT VIEW] STT supported:', supported);

      if (!supported) {
        btnRecord.disabled = true;
        btnRecord.classList.add('opacity-50', 'cursor-not-allowed');
        if (statusDiv) statusDiv.textContent = '음성 인식을 지원하지 않는 브라우저입니다.';
        console.log('[INPUT VIEW] STT not supported, record button disabled');
      }

      // 녹음 시작
      btnRecord.addEventListener('click', () => {
        console.log('[INPUT VIEW] Record button clicked');
        if (window.sttManager) {
          window.sttManager.start();
        }
      });

      // 녹음 중지
      btnStop.addEventListener('click', () => {
        console.log('[INPUT VIEW] Stop button clicked');
        if (window.sttManager) {
          window.sttManager.stop();
        }
      });

      btnAnalyze.addEventListener('click', () => {
        console.log('[INPUT VIEW] Analyze button clicked');
        
        // ✅ PATCH: InputCore에서 텍스트 가져오기
        const text = window.inputCore ? window.inputCore.getText().trim() : textarea.value.trim();
        appState.inputText = text;
        
        console.log('[INPUT VIEW] Text length:', text.length);
        
        if (!text) {
          alert('텍스트를 입력하거나 음성 녹음을 완료해주세요.');
          return;
        }
        
        // ② processing 락 ON + 스냅샷 저장
        window.__MS_ANALYZE_GUARD = window.__MS_ANALYZE_GUARD || {
          processing: false,
          startedAt: 0,
          textSnapshot: '',
          timeoutMs: 25000,
          timer: null
        };
        
        window.__MS_ANALYZE_GUARD.processing = true;
        window.__MS_ANALYZE_GUARD.startedAt = Date.now();
        window.__MS_ANALYZE_GUARD.textSnapshot = text;
        
        // ③ 타임아웃 타이머 (25초)
        if (window.__MS_ANALYZE_GUARD.timer) clearTimeout(window.__MS_ANALYZE_GUARD.timer);
        window.__MS_ANALYZE_GUARD.timer = setTimeout(() => {
          // 아직 결과가 없고 processing이면 타임아웃 처리
          if (window.__MS_ANALYZE_GUARD.processing && !appState.matrixData) {
            console.error('[MATRIX_TIMEOUT] No response within 25s');
            appState.lastError = {
              code: 'MATRIX_TIMEOUT',
              message: '분석 응답이 지연되고 있습니다...'
            };
            // processing 락 해제 + input 복귀
            window.__MS_ANALYZE_GUARD.processing = false;
            navManager.navTo('input');
            setTimeout(() => alert('분석 응답이 지연되고 있습니다. 잠시 후 다시 시도해주세요.'), 50);
          }
        }, window.__MS_ANALYZE_GUARD.timeoutMs);
        
        console.log('[INPUT VIEW] Navigating to processing...');
        navManager.navTo('processing');
      });
      
      console.log('[INPUT VIEW] Initialization complete');
    }
  },

  processing: {
    title: 'Processing',
    render: () => `
      <div class="bg-white rounded-lg shadow-lg p-8 max-w-2xl mx-auto text-center">
        <div class="mb-8">
          <i id="processing-icon" class="fas fa-spinner fa-spin text-6xl text-blue-500"></i>
        </div>
        <h2 class="text-3xl font-bold text-gray-800 mb-4">AI 분석 중...</h2>
        <p class="text-gray-600 mb-8" id="processing-status">입력된 텍스트를 분석하고 있습니다.</p>
        <div id="processing-progress" class="w-full bg-gray-200 rounded-full h-4">
          <div class="bg-blue-500 h-4 rounded-full transition-all duration-500" style="width: 0%"></div>
        </div>
      </div>
    `,
    init: async () => {
      const progressBar = document.querySelector('#processing-progress > div');
      const statusText = document.getElementById('processing-status');
      const icon = document.getElementById('processing-icon');
      
      // requestId로 요청 경쟁 방지
      const requestId = ++currentRequestId;
      
      // 프로그레스 바 애니메이션 시작
      progressBar.style.width = '30%';
      
      try {
        // ✅ PATCH: 스냅샷 텍스트 사용
        const sourceText = (window.__MS_ANALYZE_GUARD && window.__MS_ANALYZE_GUARD.textSnapshot)
          ? window.__MS_ANALYZE_GUARD.textSnapshot
          : appState.inputText;
        
        if (!sourceText || !sourceText.trim()) {
          console.error('[MATRIX_NULL] sourceText empty at processing');
          window.__MS_ANALYZE_GUARD.processing = false;
          if (window.__MS_ANALYZE_GUARD.timer) clearTimeout(window.__MS_ANALYZE_GUARD.timer);
          alert('텍스트가 비어있습니다. 다시 입력 후 분석해주세요.');
          navManager.navTo('input');
          return;
        }
        
        console.log('[Processing] Using sourceText length:', sourceText.length);
        
        statusText.textContent = 'Gemini AI가 분석 중입니다... (최대 25초)';
        
        // ✅ (신규) 요약 파이프라인 단일 호출
        if (!window.SummaryPipeline?.runSummaryOnce) {
          throw new Error('SUMMARY_PIPELINE_MISSING');
        }

        // ✅ HOTFIX: runSummaryOnce에 인자 전달
        const userId = getUserIdSafe();
        const cached = await window.SummaryPipeline.runSummaryOnce(
          text,                      // 입력 텍스트
          appState.summaryLevel,     // 'brief' | 'standard' | 'detail'
          appState.displayMode,      // 'summary' | 'structure' | 'mindmap'
          userId
        );
        
        if (!cached.ok) {
          throw new Error(cached.error?.message || 'Summary pipeline failed');
        }
        
        // cached.data를 ResultUI가 사용할 수 있도록 기존 흐름에 맞춰 세팅
        const matrixData = cached.data;
        
        if (!matrixData) {
          throw new Error('MATRIX_NULL');
        }
        
        // 최신 요청만 반영 (요청 경쟁 방지)
        if (requestId !== currentRequestId) {
          console.log('Outdated request ignored (requestId:', requestId, 'vs current:', currentRequestId, ')');
          return;
        }
        
        // 현재 view가 processing인지 확인 (추가 방어)
        if (navManager.getCurrentView() !== 'processing') {
          console.log('User navigated away from processing, ignoring result');
          return;
        }
        
        // 전역 상태에 저장
        appState.matrixData = matrixData;
        appState.lastMatrix = matrixData;  // 파이프라인 호환
        
        // ✅ PATCH: processing 락 OFF + 타이머 해제
        window.__MS_ANALYZE_GUARD.processing = false;
        if (window.__MS_ANALYZE_GUARD.timer) clearTimeout(window.__MS_ANALYZE_GUARD.timer);
        
        // ✅ PATCH B: 분석 성공 시 입력창 자동 정리
        if (matrixData) {
          console.log('[PATCH-B] Clearing input after successful analysis');
          
          // appState 초기화
          appState.inputText = '';
          
          // textarea 초기화 (다음 뷰 렌더링 시 반영됨)
          setTimeout(() => {
            const textarea = document.querySelector('textarea#input-text');
            if (textarea) {
              textarea.value = '';
              console.log('[PATCH-B] Textarea cleared');
            }
          }, 100);
        }
        
        progressBar.style.width = '100%';
        statusText.textContent = '분석 완료!';
        
        console.log('Matrix Data:', matrixData);
        
        // 결과 페이지로 이동
        setTimeout(() => {
          navManager.navTo('result');
        }, 500);
        
      } catch (error) {
        // ✅ PATCH: processing 락 OFF + 타이머 해제
        window.__MS_ANALYZE_GUARD.processing = false;
        if (window.__MS_ANALYZE_GUARD.timer) clearTimeout(window.__MS_ANALYZE_GUARD.timer);
        appState.lastError = {
          code: (error && error.code) ? error.code : (error && error.message) ? error.message : 'MATRIX_ERROR',
          message: (error && error.message) ? error.message : '분석 중 오류가 발생했습니다.'
        };
        console.error('[Processing] Error -> lastError set:', appState.lastError);
        
        // Abort 에러는 조용히 처리
        if (error.message === 'ABORTED') {
          console.log('[Processing] Request aborted');
          return;
        }
        
        // 요청이 무효화되었으면 에러도 무시
        if (requestId !== currentRequestId) {
          console.log('Error from outdated request, ignoring');
          return;
        }
        
        // ✅ PATCH: 타임아웃/null 에러 처리 추가
        console.error('[Processing] ❌ Matrix failed:', error);
        
        progressBar.style.width = '100%';
        
        const msg =
          error?.message === 'MATRIX_TIMEOUT'
            ? '분석 응답이 지연되고 있습니다. 다시 시도하거나 입력 화면으로 돌아가세요.'
            : error?.message === 'MATRIX_NULL'
            ? '분석 결과가 비어있습니다. 다시 시도해주세요.'
            : (error?.message || '분석 중 오류가 발생했습니다.');
        
        statusText.textContent = msg;
        
        // ✅ 2초 후 입력으로 자동 복귀(사용자가 버튼 누를 시간은 줌)
        setTimeout(() => {
          // result로 보내지 말고 입력으로 돌려서 다시 시도 가능하게
          try { navManager.navTo('input'); } catch(e) {}
        }, 2000);
        
        return;
        
        // ✅ [PATCH] 429 에러 시 카운트다운 UI (멈춤 방지)
        if (error.statusCode === 429 && error.retryAfterSec) {
          console.log('[429 HANDLING] Starting countdown:', error.retryAfterSec, 'seconds');
          
          // 아이콘을 시계로 변경
          icon.className = 'fas fa-clock text-6xl text-yellow-500';
          progressBar.style.backgroundColor = '#eab308'; // yellow-500
          progressBar.style.width = '100%';
          
          let remainingSec = error.retryAfterSec;
          statusText.textContent = `⏱️ 요청 한도 초과: ${remainingSec}초 후 자동 재시도...`;
          
          const countdownInterval = setInterval(() => {
            remainingSec -= 1;
            if (remainingSec <= 0) {
              clearInterval(countdownInterval);
              statusText.textContent = '잠시만 기다려주세요...';
              // 자동으로 뒤로가기
              setTimeout(() => {
                navManager.navBack();
              }, 500);
              return;
            }
            statusText.textContent = `⏱️ 요청 한도 초과: ${remainingSec}초 후 자동 재시도...`;
          }, 1000);
          
          return;
        }
        
        // 일반 에러 처리
        progressBar.style.width = '100%';
        progressBar.style.backgroundColor = '#ef4444';
        icon.className = 'fas fa-exclamation-triangle text-6xl text-red-500';
        
        const isRateLimit = error.message && error.message.includes('429');
        const errorMsg = isRateLimit
          ? '⏱️ API 요청 한도 초과\n\nGemini API 무료 티어의 분당 요청 제한에 도달했습니다.\n잠시 후 다시 시도해주세요.'
          : `❌ AI 분석 실패\n\n오류: ${error.message}\n\n다시 시도해주세요.`;
        
        statusText.textContent = isRateLimit ? '요청 한도 초과' : `분석 실패: ${error.message.slice(0, 50)}`;
        
        setTimeout(() => {
          alert(errorMsg);
          navManager.navBack();
        }, 2000);
      }
    }
  },

  result: {
    title: 'Result',
    render: () => {
      const data = appState.matrixData;
      
      // ✅ PATCH A: 데이터 방어 - matrixData null 시 에러 UI 우선 표시
      if (!data) {
        // 1) 타임아웃/에러 UI
        if (appState.lastError && appState.lastError.code) {
          const msg = appState.lastError.message || '분석이 지연되고 있습니다.';
          return `
            <div class="bg-white rounded-lg shadow-lg p-8 max-w-4xl mx-auto text-center">
              <i class="fas fa-exclamation-circle text-6xl text-red-500 mb-4"></i>
              <h2 class="text-2xl font-bold text-gray-800 mb-3">${appState.lastError.code}</h2>
              <p class="text-gray-600 mb-6">${msg}</p>

              <div class="flex items-center justify-center gap-3">
                <button id="btn-retry" class="px-5 py-2 rounded bg-blue-600 text-white hover:bg-blue-700">
                  다시 시도
                </button>
                <button id="btn-go-input" class="px-5 py-2 rounded bg-gray-200 text-gray-800 hover:bg-gray-300">
                  입력으로
                </button>
              </div>
            </div>
          `;
        }

        // 2) 입력은 있는데 데이터만 없으면 '분석중'
        if (appState.inputText && appState.inputText.trim()) {
          return `
            <div class="bg-white rounded-lg shadow-lg p-8 max-w-4xl mx-auto text-center">
              <i class="fas fa-spinner fa-spin text-6xl text-blue-500 mb-4"></i>
              <h2 class="text-2xl font-bold text-gray-800 mb-4">분석 진행 중...</h2>
              <p class="text-gray-600 mb-6">잠시만 기다려주세요.</p>
            </div>
          `;
        }

        // 3) 완전 빈 상태
        return `
          <div class="bg-white rounded-lg shadow-lg p-8 max-w-4xl mx-auto text-center">
            <i class="fas fa-exclamation-triangle text-6xl text-yellow-500 mb-4"></i>
            <h2 class="text-2xl font-bold text-gray-800 mb-4">데이터가 없습니다</h2>
            <p class="text-gray-600 mb-6">먼저 학습 자료를 입력하고 분석해주세요.</p>
          </div>
        `;
      }

      const summary = data.summary || {};
      const structure = data.structure || {};
      const pointMap = data.pointMap || [];
      
      // ✅ 렌더 엔트리포인트 단일화: MS_renderResultBody만 사용
      let contentHTML = '';
      if (typeof window.MS_renderResultBody === 'function') {
        contentHTML = window.MS_renderResultBody(data);
      } else if (typeof window.__renderResultContent === 'function') {
        // (과거 호환) alias
        contentHTML = window.__renderResultContent(data);
      } else {
        contentHTML = '<div class="text-gray-500 text-center py-8">결과 렌더러가 로드되지 않았습니다 (MS_renderResultBody 없음)</div>';
      }
      
      return `
        <div class="bg-white rounded-lg shadow-lg max-w-6xl mx-auto">
          <!-- [PATCH] 기존 Sticky Controls 제거됨 - #fixed-result-controls로 이동 -->
          
          <!-- Content Area -->
          <div class="p-6">
            ${contentHTML}
          </div>
          
          <!-- Action Buttons -->
          <div class="p-6 border-t-2 border-gray-200 space-y-3">
            <!-- [PATCH 3-A] 수동 저장 버튼 + 상태 -->
            <button id="btn-save-session" class="w-full bg-emerald-500 hover:bg-emerald-600 text-white font-bold py-3 px-6 rounded-lg">
              <i class="fas fa-save"></i> 지금 저장하기
            </button>
            <div id="save-session-status" class="text-xs text-gray-500 text-center min-h-5"></div>

            <button id="btn-generate-quiz" class="w-full bg-purple-500 hover:bg-purple-600 text-white font-bold py-4 px-6 rounded-lg text-xl">
              퀴즈 생성하기 <i class="fas fa-question-circle ml-2"></i>
            </button>

            <button id="btn-restart" class="w-full bg-gray-500 hover:bg-gray-600 text-white font-bold py-3 px-6 rounded-lg">
              처음부터 다시 <i class="fas fa-redo ml-2"></i>
            </button>
          </div>
        </div>
      `;
    },
    init: () => {
      const btnGoInput = document.getElementById('btn-go-input');
      if (btnGoInput) {
        btnGoInput.addEventListener('click', () => {
          navManager.navTo('input');
        });
        return;
      }

      // [PATCH] 기존 레벨/모드 버튼 이벤트 제거됨 - FixedResultControls에서 처리
      
      // ✅ PATCH: retry/go-input 버튼 이벤트 바인딩
      setTimeout(() => {
        const btnRetry = document.getElementById('btn-retry');
        const btnGoInput = document.getElementById('btn-go-input');

        if (btnRetry) {
          btnRetry.onclick = () => {
            console.log('[RESULT] retry clicked');
            appState.lastError = null;
            // 스냅샷이 있으면 그대로 재시도
            window.__MS_ANALYZE_GUARD.processing = true;
            window.__MS_ANALYZE_GUARD.startedAt = Date.now();
            navManager.navTo('processing');
          };
        }

        if (btnGoInput) {
          btnGoInput.onclick = () => {
            console.log('[RESULT] go input clicked');
            window.__MS_ANALYZE_GUARD.processing = false;
            appState.lastError = null;
            navManager.navTo('input');
          };
        }
      }, 0);

      // SVG 마인드맵 렌더링 (displayMode === 'mindmap'일 때)
      if (appState.displayMode === 'mindmap') {
        const mount = document.getElementById('mindmap-svg-mount');
        if (mount && appState.matrixData && appState.matrixData.pointMap) {
          // 1) graph 생성(레벨 연동)
          const graph = buildMindmapGraph(appState.matrixData.pointMap, appState.summaryLevel);
          
          // 2) layout
          radialLayout(graph, {
            baseRadius: 150,
            ringGap: 130
          });
          
          // 3) render (uiState는 appState 자체를 넘겨서 selectedMindmapNodeId 유지)
          renderMindmapSVG(mount, graph, appState);
        }
      }

      const btnGenerateQuiz = document.getElementById('btn-generate-quiz');
      const btnRestart = document.getElementById('btn-restart');
      
      if (btnGenerateQuiz) {
        btnGenerateQuiz.addEventListener('click', async () => {
          // 퀴즈 생성 중 표시
          btnGenerateQuiz.disabled = true;
          btnGenerateQuiz.innerHTML = '<i class="fas fa-spinner fa-spin mr-2"></i> 퀴즈 생성 중...';
          
          try {
            const pointMap = appState.matrixData.pointMap || [];
            
            if (pointMap.length === 0) {
              throw new Error('마인드맵 데이터가 없어 퀴즈를 생성할 수 없습니다.');
            }
            
            const quizData = await callQuizAPI(pointMap);
            
            appState.quizData = quizData;
            appState.currentQuizIndex = 0;
            appState.quizAnswers = [];
            
            console.log('Quiz Data:', quizData);
            
            navManager.navTo('quiz');
          } catch (error) {
            alert(`퀴즈 생성에 실패했습니다.\n\n오류: ${error.message}\n\n다시 시도해주세요.`);
            btnGenerateQuiz.disabled = false;
            btnGenerateQuiz.innerHTML = '퀴즈 생성하기 <i class="fas fa-question-circle ml-2"></i>';
          }
        });
      }
      
      if (btnRestart) {
        btnRestart.addEventListener('click', () => {
          // ✅ 필수 #1: appState를 재할당하지 말고 필드만 초기화 (불변조건/상태키 보존)
          appState.inputText = '';
          appState.matrixData = null;
          appState.quizData = null;
          appState.currentQuizIndex = 0;
          appState.quizAnswers = [];
          appState.summaryLevel = 'standard';
          appState.displayMode = 'summary';
          appState.expandedNodes = new Set();
          appState.selectedMindmapNodeId = null;

          // pan/zoom 상태 초기화(원하면)
          delete appState._mindmapViewState;

          navManager.navHome();
        });
      }

      // [PATCH 3-B] 수동 저장 버튼 이벤트
      const btnSave = document.getElementById('btn-save-session');
      const statusEl = document.getElementById('save-session-status');

      if (btnSave) {
        // 저장 상태 표시 초기화
        if (statusEl) {
          if (appState._lastSavedManualAt) {
            const t = new Date(appState._lastSavedManualAt).toLocaleString('ko-KR', { hour: '2-digit', minute: '2-digit' });
            statusEl.textContent = `마지막 수동 저장: ${t}`;
          } else {
            statusEl.textContent = '';
          }
        }

        btnSave.addEventListener('click', async () => {
          try {
            if (!appState.matrixData) {
              alert('저장할 분석 결과가 없습니다. 먼저 AI 분석을 완료하세요.');
              return;
            }

            // 중복 저장 방지(수동 저장)
            const key = makeMatrixSaveKey();
            if (appState._lastSavedMatrixKey === key) {
              if (statusEl) statusEl.textContent = '이미 동일한 내용으로 저장되어 있습니다.';
              return;
            }

            btnSave.disabled = true;
            btnSave.innerHTML = '<i class="fas fa-spinner fa-spin mr-2"></i> 저장 중...';

            const payload = buildSessionPayload({ includeQuiz: false });

            // 저장 성공 후 sessionId를 currentSessionId로 고정(이후 덮어쓰기 방식 가능)
            const saved = await saveSessionAPI(payload);

            appState.currentSessionId = payload.sessionId;
            appState.currentSession = payload; // 상세 화면에서도 즉시 사용 가능
            appState._lastSavedMatrixKey = key;
            appState._lastSavedManualAt = new Date().toISOString();

            if (statusEl) {
              const t = new Date(appState._lastSavedManualAt).toLocaleString('ko-KR', { hour: '2-digit', minute: '2-digit' });
              statusEl.textContent = `저장 완료 ✓ (${t})`;
            }

          } catch (e) {
            console.error(e);
            alert(`저장 실패: ${e.message}`);
            if (statusEl) statusEl.textContent = `저장 실패: ${e.message}`;
          } finally {
            btnSave.disabled = false;
            btnSave.innerHTML = '<i class="fas fa-save"></i> 지금 저장하기';
          }
        });
      }
    }
  },

  quiz: {
    title: 'Quiz',
    render: () => {
      const quizData = appState.quizData;
      
      if (!quizData || !quizData.quizzes || quizData.quizzes.length === 0) {
        return `
          <div class="bg-white rounded-lg shadow-lg p-8 max-w-2xl mx-auto text-center">
            <i class="fas fa-exclamation-triangle text-6xl text-yellow-500 mb-4"></i>
            <h2 class="text-2xl font-bold text-gray-800 mb-4">퀴즈가 없습니다</h2>
            <p class="text-gray-600 mb-6">먼저 결과 페이지에서 퀴즈를 생성해주세요.</p>
            <button id="btn-go-result" class="bg-blue-500 hover:bg-blue-600 text-white font-bold py-3 px-6 rounded-lg">
              결과 페이지로 <i class="fas fa-arrow-right ml-2"></i>
            </button>
          </div>
        `;
      }

      const quizzes = quizData.quizzes;
      const currentIndex = appState.currentQuizIndex;
      const totalQuizzes = quizzes.length;
      
      // 퀴즈가 모두 끝났으면 결과 표시 (Score 화면)
      if (currentIndex >= totalQuizzes) {
        const correctCount = appState.quizAnswers.filter(a => a.isCorrect).length;
        const percentage = Math.round((correctCount / totalQuizzes) * 100);
        
        // PATCH 1: 세션 중복 저장 방지 (한 번만 저장)
        // ✅ [FIX 6] 중복 방지 키 강화: pointMap 길이 추가
        const pmLen = appState.matrixData?.pointMap?.length || 0;
        const head = (appState.inputText?.slice(0,50) || '');
        const sessionKey = `${head}__pm:${pmLen}__${percentage}__${totalQuizzes}`;
        
        if (appState._lastSavedQuizSessionKey !== sessionKey) {
          appState._lastSavedQuizSessionKey = sessionKey;
          
          // 티켓 5: Score 화면 렌더링 시점에 세션 저장 (즉시 실행)
          (async () => {
            try {
              const wrongNodeIds = appState.quizAnswers
                .filter((answer, idx) => !answer.isCorrect)
                .map((answer, idx) => quizzes[idx].relatedConceptId)
                .filter(id => id);
              
              const sessionData = {
                sessionId: appState.currentSessionId || generateSessionId(), // ✅ [FIX 5] 기존 sessionId 재사용
                createdAt: new Date().toISOString(),
                inputText: appState.inputText,
                matrixData: appState.matrixData,
                quizResult: { score: percentage, wrongNodeIds }
              };
              
              await saveSessionAPI(sessionData);
              console.log('Session saved on quiz completion:', sessionData.sessionId);
            } catch (error) {
              console.error('Failed to save session on score render:', error);
            }
          })();
        } else {
          console.log('Session already saved for this quiz result, skipping duplicate save');
        }
        
        return `
          <div class="bg-white rounded-lg shadow-lg p-8 max-w-3xl mx-auto">
            <h2 class="text-3xl font-bold text-gray-800 mb-6 text-center">
              <i class="fas fa-trophy text-yellow-500"></i> 퀴즈 완료!
            </h2>
            
            <div class="text-center mb-8">
              <div class="text-6xl font-bold ${percentage >= 80 ? 'text-green-500' : percentage >= 60 ? 'text-yellow-500' : 'text-red-500'} mb-4">
                ${percentage}%
              </div>
              <p class="text-xl text-gray-700">
                ${totalQuizzes}개 중 ${correctCount}개 정답
              </p>
            </div>

            <div class="mb-6">
              <h3 class="text-xl font-bold text-gray-700 mb-4">상세 결과</h3>
              <div class="space-y-3">
                ${appState.quizAnswers.map((answer, idx) => `
                  <div class="p-4 border-2 ${answer.isCorrect ? 'border-green-300 bg-green-50' : 'border-red-300 bg-red-50'} rounded-lg">
                    <div class="flex items-center justify-between mb-2">
                      <span class="font-bold text-gray-800">문제 ${idx + 1}</span>
                      <span class="${answer.isCorrect ? 'text-green-600' : 'text-red-600'} font-bold">
                        ${answer.isCorrect ? '✓ 정답' : '✗ 오답'}
                      </span>
                    </div>
                    <p class="text-sm text-gray-600">${escapeHTML(quizzes[idx].question)}</p>
                  </div>
                `).join('')}
              </div>
            </div>

            <div class="space-y-3">
              <button id="btn-back-result" class="w-full bg-blue-500 hover:bg-blue-600 text-white font-bold py-3 px-6 rounded-lg">
                결과 페이지로 <i class="fas fa-arrow-left ml-2"></i>
              </button>
              
              <button id="btn-retry-quiz" class="w-full bg-purple-500 hover:bg-purple-600 text-white font-bold py-3 px-6 rounded-lg">
                퀴즈 다시 풀기 <i class="fas fa-redo ml-2"></i>
              </button>
            </div>
          </div>
        `;
      }

      const quiz = quizzes[currentIndex];
      
      return `
        <div class="bg-white rounded-lg shadow-lg p-8 max-w-3xl mx-auto">
          <div class="flex justify-between items-center mb-6">
            <h2 class="text-3xl font-bold text-gray-800">
              <i class="fas fa-question-circle text-purple-500"></i> 퀴즈
            </h2>
            <span class="text-lg text-gray-600 font-semibold">
              ${currentIndex + 1} / ${totalQuizzes}
            </span>
          </div>
          
          <div class="mb-6">
            <p class="text-xl text-gray-700 mb-6">${escapeHTML(quiz.question)}</p>
            
            <div class="space-y-3" id="quiz-options">
              ${quiz.options.map((option, idx) => `
                <button class="quiz-option w-full text-left p-4 border-2 border-gray-300 rounded-lg hover:border-purple-500 hover:bg-purple-50 transition" data-index="${idx}">
                  ${String.fromCharCode(65 + idx)}. ${escapeHTML(option)}
                </button>
              `).join('')}
            </div>
          </div>

          <div id="quiz-feedback" class="hidden mb-6"></div>
          
          <div class="flex gap-3">
            <button id="btn-prev-quiz" class="flex-1 bg-gray-400 hover:bg-gray-500 text-white font-bold py-3 px-6 rounded-lg" ${currentIndex === 0 ? 'disabled' : ''}>
              <i class="fas fa-arrow-left mr-2"></i> 이전
            </button>
            <button id="btn-next-quiz" class="flex-1 bg-blue-500 hover:bg-blue-600 text-white font-bold py-3 px-6 rounded-lg" disabled>
              다음 <i class="fas fa-arrow-right ml-2"></i>
            </button>
          </div>
        </div>
      `;
    },
    init: () => {
      const btnGoResult = document.getElementById('btn-go-result');
      if (btnGoResult) {
        btnGoResult.addEventListener('click', () => {
          navManager.navTo('result');
        });
        return;
      }

      const btnBackResult = document.getElementById('btn-back-result');
      const btnRetryQuiz = document.getElementById('btn-retry-quiz');
      
      if (btnBackResult) {
        btnBackResult.addEventListener('click', () => {
          // 세션 저장은 Score 화면 렌더링 시점에 이미 완료됨
          navManager.navTo('result');
        });
      }
      
      if (btnRetryQuiz) {
        btnRetryQuiz.addEventListener('click', () => {
          appState.currentQuizIndex = 0;
          appState.quizAnswers = [];
          navManager.render();
        });
        return;
      }

      // 퀴즈 진행 중인 경우
      const quizOptions = document.querySelectorAll('.quiz-option');
      const btnNextQuiz = document.getElementById('btn-next-quiz');
      const btnPrevQuiz = document.getElementById('btn-prev-quiz');
      const feedbackDiv = document.getElementById('quiz-feedback');
      
      const quiz = appState.quizData.quizzes[appState.currentQuizIndex];
      let selectedAnswer = null;

      quizOptions.forEach(option => {
        option.addEventListener('click', () => {
          const answerIndex = parseInt(option.dataset.index);
          selectedAnswer = answerIndex;
          
          // 모든 옵션 초기화
          quizOptions.forEach(opt => {
            opt.classList.remove('border-purple-500', 'bg-purple-100', 'border-green-500', 'bg-green-100', 'border-red-500', 'bg-red-100');
            opt.classList.add('border-gray-300');
          });
          
          // 정답 확인
          const isCorrect = answerIndex === quiz.correctAnswer;
          
          if (isCorrect) {
            option.classList.remove('border-gray-300');
            option.classList.add('border-green-500', 'bg-green-100');
            feedbackDiv.className = 'p-4 rounded-lg mb-6 bg-green-100 border border-green-300';
            feedbackDiv.innerHTML = `
              <div class="flex items-start">
                <i class="fas fa-check-circle text-green-600 text-2xl mr-3"></i>
                <div>
                  <strong class="text-green-800">정답입니다!</strong>
                  <p class="text-gray-700 mt-2">${escapeHTML(quiz.explanation) || ''}</p>
                </div>
              </div>
            `;
          } else {
            option.classList.remove('border-gray-300');
            option.classList.add('border-red-500', 'bg-red-100');
            
            // 정답 표시
            quizOptions[quiz.correctAnswer].classList.add('border-green-500', 'bg-green-100');
            
            feedbackDiv.className = 'p-4 rounded-lg mb-6 bg-red-100 border border-red-300';
            feedbackDiv.innerHTML = `
              <div class="flex items-start">
                <i class="fas fa-times-circle text-red-600 text-2xl mr-3"></i>
                <div>
                  <strong class="text-red-800">틀렸습니다.</strong>
                  <p class="text-gray-700 mt-2">${escapeHTML(quiz.explanation) || ''}</p>
                </div>
              </div>
            `;
          }
          
          feedbackDiv.classList.remove('hidden');
          
          // 답변 저장
          appState.quizAnswers[appState.currentQuizIndex] = {
            questionId: quiz.id,
            selectedAnswer: answerIndex,
            correctAnswer: quiz.correctAnswer,
            isCorrect
          };
          
          // 다음 버튼 활성화
          btnNextQuiz.disabled = false;
          
          // 옵션 버튼 비활성화
          quizOptions.forEach(opt => opt.disabled = true);
        });
      });

      if (btnPrevQuiz) {
        btnPrevQuiz.addEventListener('click', () => {
          if (appState.currentQuizIndex > 0) {
            appState.currentQuizIndex--;
            navManager.render();
          }
        });
      }

      if (btnNextQuiz) {
        btnNextQuiz.addEventListener('click', () => {
          appState.currentQuizIndex++;
          navManager.render();
        });
      }
    }
  },

  // [PATCH 5] sessionDetail view - 세션 상세 화면
  sessionDetail: {
    title: 'Session Detail',
    render: () => {
      const s = appState.currentSession;

      if (!s) {
        return `
          <div class="bg-white rounded-lg shadow-lg p-8 max-w-3xl mx-auto text-center">
            <i class="fas fa-exclamation-triangle text-5xl text-yellow-500 mb-4"></i>
            <h2 class="text-2xl font-bold text-gray-800 mb-2">세션 데이터가 없습니다</h2>
            <p class="text-gray-600 mb-6">홈에서 세션을 선택해 주세요.</p>
            <button id="btn-detail-go-home" class="bg-blue-500 hover:bg-blue-600 text-white font-bold py-3 px-6 rounded-lg">
              홈으로 <i class="fas fa-home ml-2"></i>
            </button>
          </div>
        `;
      }

      const date = new Date(s.createdAt || Date.now());
      const dateStr = date.toLocaleString('ko-KR', { year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit' });

      const hasQuiz = s.quizResult && typeof s.quizResult.score === 'number';
      const score = hasQuiz ? s.quizResult.score : null;

      const summaryObj = s.matrixData?.summary || {};
      const briefText = pickSummaryText(summaryObj, 'brief');
      const standardText = pickSummaryText(summaryObj, 'standard');
      const detailText = pickSummaryText(summaryObj, 'detail');

      // sessionDetail도 displayMode/summaryLevel을 그대로 사용 (고정 컨트롤과 동일 UX)
      let bodyHTML = '';

      if (appState.displayMode === 'summary') {
        bodyHTML = `
          <div class="space-y-4">
            <div class="p-4 bg-green-50 border-l-4 border-green-500 rounded">
              <h4 class="font-bold text-green-800 mb-2">간단 요약</h4>
              <p class="text-gray-700">${escapeHTML(briefText) || '데이터 없음'}</p>
            </div>

            ${(appState.summaryLevel === 'standard' || appState.summaryLevel === 'detail') ? `
              <div class="p-4 bg-blue-50 border-l-4 border-blue-500 rounded">
                <h4 class="font-bold text-blue-800 mb-2">표준 요약</h4>
                <p class="text-gray-700">${escapeHTML(standardText) || '데이터 없음'}</p>
              </div>
            ` : ''}

            ${(appState.summaryLevel === 'detail') ? `
              <div class="p-4 bg-purple-50 border-l-4 border-purple-500 rounded">
                <h4 class="font-bold text-purple-800 mb-2">상세 요약</h4>
                <p class="text-gray-700">${escapeHTML(detailText) || '데이터 없음'}</p>
              </div>
            ` : ''}
          </div>
        `;
      } else if (appState.displayMode === 'structure') {
        const pm = s.matrixData?.pointMap || [];
        bodyHTML = renderStructureStudyGuide(pm, appState.summaryLevel);
      } else if (appState.displayMode === 'mindmap') {
        bodyHTML = `<div id="mindmap-svg-mount" class="w-full"></div>`;
      }

      const preview = (s.inputText || '').slice(0, 400) + ((s.inputText || '').length > 400 ? '...' : '');

      return `
        <div class="bg-white rounded-lg shadow-lg max-w-6xl mx-auto">
          <div class="p-6 border-b border-gray-200">
            <div class="flex flex-col md:flex-row md:items-start md:justify-between gap-3">
              <div class="min-w-0">
                <div class="text-xs text-slate-500 font-bold mb-1">세션</div>
                <div class="text-xl font-extrabold text-slate-900 break-all">${escapeHTML(s.sessionId || '')}</div>
                <div class="mt-1 text-sm text-slate-600">
                  <i class="fas fa-clock mr-2 text-slate-400"></i>${escapeHTML(dateStr)}
                </div>
              </div>

              <div class="flex items-center gap-2">
                ${hasQuiz ? `
                  <span class="px-3 py-1 text-sm font-extrabold rounded-lg border
                    ${score >= 80 ? 'bg-emerald-100 text-emerald-700 border-emerald-200' :
                      score >= 60 ? 'bg-amber-100 text-amber-700 border-amber-200' :
                      'bg-red-100 text-red-700 border-red-200'}">
                    점수 ${score}%
                  </span>
                ` : `
                  <span class="px-3 py-1 text-sm font-extrabold rounded-lg border bg-slate-100 text-slate-700 border-slate-200">
                    수동 저장
                  </span>
                `}
              </div>
            </div>

            <div class="mt-4 p-4 rounded-xl border border-slate-200 bg-slate-50">
              <div class="text-sm font-bold text-slate-700 mb-2">
                <i class="fas fa-file-alt text-slate-400 mr-2"></i>원문(미리보기)
              </div>
              <div class="text-sm text-slate-700 leading-7 whitespace-pre-wrap">${escapeHTML(preview)}</div>
            </div>
          </div>

          <div class="p-6">
            ${bodyHTML}
          </div>

          <div class="p-6 border-t border-gray-200 space-y-3">
            <button id="btn-restore-session" class="w-full bg-blue-600 hover:bg-blue-700 text-white font-bold py-3 px-6 rounded-lg">
              <i class="fas fa-rotate-left"></i> 이 세션으로 복원해서 보기
            </button>
            <button id="btn-detail-back" class="w-full bg-gray-500 hover:bg-gray-600 text-white font-bold py-3 px-6 rounded-lg">
              <i class="fas fa-arrow-left"></i> 뒤로
            </button>
            <button id="btn-detail-home" class="w-full bg-slate-900 hover:bg-black text-white font-bold py-3 px-6 rounded-lg">
              <i class="fas fa-home"></i> 홈으로
            </button>
          </div>
        </div>
      `;
    },

    init: () => {
      // 홈 이동(빈 세션)
      const goHome = document.getElementById('btn-detail-go-home');
      if (goHome) {
        goHome.addEventListener('click', () => navManager.navHome());
        return;
      }

      // 마인드맵 렌더
      if (appState.displayMode === 'mindmap') {
        const s = appState.currentSession;
        const mount = document.getElementById('mindmap-svg-mount');
        const pm = s?.matrixData?.pointMap || [];
        if (mount && pm.length) {
          const graph = buildMindmapGraph(pm, appState.summaryLevel);
          radialLayout(graph, { baseRadius: 150, ringGap: 130 });
          renderMindmapSVG(mount, graph, appState);
        }
      }

      const btnRestore = document.getElementById('btn-restore-session');
      if (btnRestore) {
        btnRestore.addEventListener('click', () => {
          const s = appState.currentSession;
          if (!s || !s.matrixData) {
            alert('복원할 데이터가 없습니다.');
            return;
          }

          // ✅ appState 재할당 금지: 필드만 복원
          appState.currentSessionId = s.sessionId || null;
          appState.inputText = s.inputText || '';
          appState.matrixData = s.matrixData || null;

          // 퀴즈는 세션에 저장된 경우만 참고(즉시 quiz view로 보내지 않음)
          appState.quizData = null;
          appState.currentQuizIndex = 0;
          appState.quizAnswers = [];

          // 복원 후 결과 화면으로
          navManager.navTo('result');
        });
      }

      const btnBack = document.getElementById('btn-detail-back');
      if (btnBack) btnBack.addEventListener('click', () => navManager.navBack());

      const btnHome = document.getElementById('btn-detail-home');
      if (btnHome) btnHome.addEventListener('click', () => navManager.navHome());
    }
  }
};

// ============================================
// Immutable Result Controls (불변조건 3)
// - 요약수준(brief/standard/detail) + 표시모드(summary/structure/mindmap)
// - DOM 고정: result.render() 안에 넣지 않음
// - 이벤트 1회 바인딩: event delegation
// ============================================
const FixedResultControls = (() => {
  let mounted = false;
  let root = null;

  const LEVELS = ['brief', 'standard', 'detail'];
  const MODES  = ['summary', 'structure', 'mindmap', 'selftest'];

  function ensureRoot() {
    if (!root) root = document.getElementById('fixed-result-controls');
    return root;
  }

  function renderOnce() {
    const el = ensureRoot();
    if (!el || mounted) return;

    // ✅ DOM은 한 번만 생성 (재생성 금지)
    el.innerHTML = `
      <div class="sticky top-0 z-20 bg-white border-b-2 border-gray-200" data-ms-controls-wrap="1">
        <div class="max-w-6xl mx-auto p-4">
          <div class="flex items-center justify-between gap-3">
            <div class="text-lg font-bold text-gray-800 flex items-center gap-2">
              <i class="fas fa-sliders-h text-gray-500"></i>
              결과 컨트롤
            </div>
            <div class="text-xs text-gray-500">
              (불변 UI) 요약수준/표시모드
            </div>
          </div>

          <div class="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3">
            <!-- 요약 수준 -->
            <div class="p-3 rounded-xl bg-gray-50 border border-gray-200">
              <div class="text-sm font-semibold text-gray-700 mb-2">요약 수준</div>
              <div class="flex gap-2 flex-wrap">
                <button data-ms-action="set-level" data-ms-value="brief"
                  class="px-4 py-2 rounded-lg font-medium transition bg-gray-200 text-gray-700 hover:bg-gray-300">
                  간단
                </button>
                <button data-ms-action="set-level" data-ms-value="standard"
                  class="px-4 py-2 rounded-lg font-medium transition bg-gray-200 text-gray-700 hover:bg-gray-300">
                  표준
                </button>
                <button data-ms-action="set-level" data-ms-value="detail"
                  class="px-4 py-2 rounded-lg font-medium transition bg-gray-200 text-gray-700 hover:bg-gray-300">
                  상세
                </button>
              </div>
            </div>

            <!-- 표시 모드 -->
            <div class="p-3 rounded-xl bg-gray-50 border border-gray-200">
              <div class="text-sm font-semibold text-gray-700 mb-2">표시 모드</div>
              <div class="flex gap-2 flex-wrap">
                <button data-ms-action="set-mode" data-ms-value="summary"
                  class="px-4 py-2 rounded-lg font-medium transition bg-gray-200 text-gray-700 hover:bg-gray-300">
                  <i class="fas fa-file-alt mr-1"></i> 서술
                </button>
                <button data-ms-action="set-mode" data-ms-value="structure"
                  class="px-4 py-2 rounded-lg font-medium transition bg-gray-200 text-gray-700 hover:bg-gray-300">
                  <i class="fas fa-sitemap mr-1"></i> 구조화
                </button>
                <button data-ms-action="set-mode" data-ms-value="mindmap"
                  class="px-4 py-2 rounded-lg font-medium transition bg-gray-200 text-gray-700 hover:bg-gray-300">
                  <i class="fas fa-project-diagram mr-1"></i> 마인드맵
                </button>
                <button data-ms-action="set-mode" data-ms-value="selftest"
                  class="px-4 py-2 rounded-lg font-medium transition bg-gray-200 text-gray-700 hover:bg-gray-300">
                  <i class="fas fa-question-circle mr-1"></i> 셀프테스트
                </button>
              </div>
            </div>
          </div>

          <div class="mt-3 text-xs text-gray-500">
            ※ 어떤 화면 이동/렌더가 반복되어도 이 컨트롤은 재생성/변동되지 않습니다(이벤트 1회).
          </div>
        </div>
      </div>
    `;

    // ✅ 이벤트는 단 1회 (event delegation)
    el.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-action]');
      if (!btn) return;

      const action = btn.dataset.action;
      const value  = btn.dataset.value;

      if (action === 'set-level') {
        if (!LEVELS.includes(value)) return;
        const hasMatrix = !!appState.matrixData;
        if (!hasMatrix) return; // 데이터 없으면 클릭 무시
        appState.summaryLevel = value;
        syncUI();
        // 현재 result 뷰가 아니면 result로 이동
        const currentView = navManager.getCurrentView();
        if (currentView !== 'result') {
          navManager.navTo('result');
        } else {
          navManager.render();
        }
      }

      if (action === 'set-mode') {
        if (!MODES.includes(value)) return;
        const hasMatrix = !!appState.matrixData;
        if (!hasMatrix) return; // 데이터 없으면 클릭 무시
        appState.displayMode = value;
        syncUI();
        // 현재 result 뷰가 아니면 result로 이동
        const currentView = navManager.getCurrentView();
        if (currentView !== 'result') {
          navManager.navTo('result');
        } else {
          navManager.render();
        }
      }
    });

    mounted = true;
    syncUI();
  }

  function syncUI() {
    const el = ensureRoot();
    if (!el) return;

    // ✅ matrixData 여부로 컨트롤 활성화 여부 결정
    const hasMatrix = !!appState.matrixData;
    const controlsEnabled = hasMatrix;

    // level 버튼 스타일 동기화
    el.querySelectorAll('button[data-action="set-level"]').forEach(b => {
      const v = b.dataset.value;
      b.disabled = !controlsEnabled;
      if (v === appState.summaryLevel) {
        b.classList.remove('bg-gray-200','text-gray-700','hover:bg-gray-300');
        b.classList.add('bg-blue-500','text-white');
      } else {
        b.classList.remove('bg-blue-500','text-white');
        b.classList.add('bg-gray-200','text-gray-700','hover:bg-gray-300');
      }
      if (!controlsEnabled) {
        b.classList.add('opacity-50','cursor-not-allowed');
      } else {
        b.classList.remove('opacity-50','cursor-not-allowed');
      }
    });

    // mode 버튼 스타일 동기화
    el.querySelectorAll('button[data-action="set-mode"]').forEach(b => {
      const v = b.dataset.value;
      b.disabled = !controlsEnabled;
      if (v === appState.displayMode) {
        b.classList.remove('bg-gray-200','text-gray-700','hover:bg-gray-300');
        b.classList.add('bg-green-500','text-white');
      } else {
        b.classList.remove('bg-green-500','text-white');
        b.classList.add('bg-gray-200','text-gray-700','hover:bg-gray-300');
      }
      if (!controlsEnabled) {
        b.classList.add('opacity-50','cursor-not-allowed');
      } else {
        b.classList.remove('opacity-50','cursor-not-allowed');
      }
    });
  }

  // ✅ 모든 뷰에서 항상 표시 (비활성화 상태로 유지)
  function setVisibleByView(viewName) {
    const el = ensureRoot();
    if (!el) return;

    // 항상 표시 (hidden 제거)
    el.classList.remove('hidden');
    syncUI(); // 항상 상태 동기화
  }

  return {
    initOnce() {
      renderOnce();
    },
    onViewChanged(viewName) {
      renderOnce();        // root 존재 시 1회만 생성
      setVisibleByView(viewName);
    },
    syncUI
  };
})();


// ============================================
// ✅ NavigationManager.render()에 "불변 컨트롤바" 후크 추가
// - view 렌더 후, 현재 뷰에 따라 컨트롤바 show/hide + 상태 동기화
// ============================================
(function wrapNavRenderOnce(){
  if (!window.__navRenderWrapped) {
    window.__navRenderWrapped = true;

    const originalRender = NavigationManager.prototype.render;

    NavigationManager.prototype.render = function(...args) {
      // ✅ PATCH: processing 락 상태면 input으로 렌더가 역전되는 상황 차단
      if (window.__MS_ANALYZE_GUARD && window.__MS_ANALYZE_GUARD.processing) {
        const cur = this.getCurrentView();
        // 어떤 이유로든 input 렌더가 시도되면 무시하고 processing 유지
        if (cur === 'input' || appState.currentView === 'input') {
          console.warn('[RENDER-LOCK] Suppress input render while processing');
          appState.currentView = 'processing';
          this.current = 'processing';
        }
      }
      
      originalRender.apply(this, args);

      // ✅ 불변 컨트롤바 동작(1회 init + 뷰별 노출)
      try {
        FixedResultControls.onViewChanged(this.getCurrentView());
      } catch (e) {
        console.error('FixedResultControls hook failed:', e);
      }
    };
  }
})();

// ============================================
// Initialize Application (DOMContentLoaded wrapper)
// ============================================
// ✅ Global navManager instance (불변조건2 유지)
const navManager = new NavigationManager();
window.navManager = navManager;

// ✅ 중복 부트 방지
let __BOOTSTRAPPED__ = false;

function bootstrapApp() {
  console.log('[BOOT] ✅ Starting app bootstrap...');
  console.log('[BOOT] Timestamp:', new Date().toISOString());
  
  try {

  // ✅ 필수 DOM 체크
  console.log('[BOOT] Step 1: DOM 체크 시작');
  const requiredIds = ['view-container', 'nav-title', 'nav-back', 'nav-forward', 'nav-home'];
  const missing = requiredIds.filter(id => !document.getElementById(id));
  if (missing.length) {
    console.error('[BOOT] ❌ Missing required DOM ids:', missing);
    alert(
      '필수 UI 요소가 누락되어 화면 전환이 작동하지 않습니다.\n' +
      `누락된 id: ${missing.join(', ')}\n\n` +
      'index.html(또는 레이아웃 파일)에 상단 네비와 view-container가 존재하는지 확인하세요.'
    );
    return;
  }
  console.log('[BOOT] ✅ DOM 체크 완료 - 모든 필수 요소 존재');

  // 1) views 전부 등록
  console.log('[BOOT] Step 2: Views 등록 시작');
  Object.keys(views).forEach(k => {
    console.log(`[BOOT]   - Registering view: ${k}`);
    navManager.registerView(k, views[k]);
  });
  console.log('[BOOT] ✅ Views 등록 완료:', Object.keys(views).length, 'views');

  // 2) 상단 네비 버튼 연결
  console.log('[BOOT] Step 3: 네비게이션 버튼 바인딩');
  const nb = document.getElementById('nav-back');
  const nf = document.getElementById('nav-forward');
  const nh = document.getElementById('nav-home');

  if (nb) {
    nb.addEventListener('click', () => navManager.navBack());
    console.log('[BOOT]   ✅ nav-back 버튼 바인딩');
  }
  if (nf) {
    nf.addEventListener('click', () => navManager.navForward());
    console.log('[BOOT]   ✅ nav-forward 버튼 바인딩');
  }
  if (nh) {
    nh.addEventListener('click', () => navManager.navHome());
    console.log('[BOOT]   ✅ nav-home 버튼 바인딩');
  }

  // 3) 불변 Result Controls 초기화
  console.log('[BOOT] Step 4: FixedResultControls 초기화');
  FixedResultControls.initOnce();
  console.log('[BOOT] ✅ FixedResultControls 초기화 완료');

  // ✅ PATCH: InputCore + STTManager 초기화
  console.log('[BOOT] Step 4.1: InputCore + STTManager 초기화');
  const textarea = document.getElementById('input-text');
  if (textarea && window.InputCore && window.sttManager) {
    window.inputCore = new window.InputCore(textarea);
    window.sttManager.setInputCore(window.inputCore);
    
    // ✅ stable 변경 시 appState 동기화 (InputCore → appState)
    window.inputCore.onStableChange = (stableText) => {
      if (window.appState) {
        window.appState.inputText = stableText;
      }
    };
    
    // ✅ appState → InputCore 역방향 동기화 함수 제공
    window.__syncInputFromAppState = function() {
      try {
        if (!window.inputCore || !window.appState) return;
        const t = window.appState.inputText || '';
        if (window.inputCore.getText() !== t) {
          window.inputCore.setText(t);
        }
      } catch (e) {
        console.warn('[SYNC] Failed to sync input from appState:', e);
      }
    };
    
    // 상태 변경 콜백 설정
    window.sttManager.onStateChange = (newState, oldState) => {
      console.log('[BOOT] STT State:', oldState, '→', newState);
      
      // 버튼 상태 업데이트
      const btnRecord = document.getElementById('btn-record');
      const btnStop = document.getElementById('btn-stop');
      
      if (btnRecord && btnStop) {
        if (newState === 'recording') {
          btnRecord.disabled = true;
          btnStop.disabled = false;
          btnRecord.classList.add('opacity-50');
          btnStop.classList.remove('opacity-50');
        } else {
          btnRecord.disabled = false;
          btnStop.disabled = true;
          btnRecord.classList.remove('opacity-50');
          btnStop.classList.add('opacity-50');
        }
      }
    };
    
    console.log('[BOOT] ✅ InputCore + STTManager 초기화 완료');
  } else {
    console.warn('[BOOT] ⚠️ InputCore or STTManager not available');
  }

  // ✅ PATCH C: 🧽 지우개 버튼 추가
  console.log('[BOOT] Step 4.5: 지우개 버튼 추가');
  (function ADD_ERASER_BUTTON() {
    const nav = document.getElementById('nav-bar');
    if (!nav || document.getElementById('btn-eraser')) {
      console.log('[ERASER] 버튼 이미 존재하거나 nav-bar 없음');
      return;
    }

    const btn = document.createElement('button');
    btn.id = 'btn-eraser';
    btn.innerHTML = '<i class="fas fa-eraser mr-2"></i>지우기';
    btn.className = 'px-4 py-2 bg-red-500 text-white rounded hover:bg-red-600';
    btn.title = '입력 내용 전체 삭제';

    btn.onclick = () => {
      console.log('[ERASER] 🧽 Clear all input');

      // 1) 전역 상태 초기화
      appState.inputText = '';
      appState.matrixData = null;
      appState.quizData = null;

      // 2) InputCore 초기화 + reset
      if (window.inputCore) {
        window.inputCore.clear();
        console.log('[ERASER] InputCore cleared');
        // ✅ 추가: 내부 상태 완전 리셋 (지우기 후 입력 불가 방지)
        if (typeof window.inputCore.reset === 'function') {
          window.inputCore.reset();
          console.log('[ERASER] InputCore reset complete');
        }
      } else {
        // Fallback: textarea 직접 초기화
        const textarea = document.querySelector('textarea#input-text');
        if (textarea) {
          textarea.value = '';
          console.log('[ERASER] Textarea cleared (fallback)');
        }
      }

      // 3) STTManager 강제 종료
      if (window.sttManager) {
        window.sttManager.stop();
        console.log('[ERASER] STTManager stopped');
      }

      // 4) Home으로 이동
      if (navManager) {
        navManager.navTo('home');
      }

      alert('입력 내용이 모두 삭제되었습니다.');
      console.log('[ERASER] ✅ All cleared, navigated to home');
    };

    // nav-bar의 왼쪽 버튼 그룹에 추가
    const leftGroup = nav.querySelector('.flex.gap-2');
    if (leftGroup) {
      leftGroup.appendChild(btn);
      console.log('[ERASER] ✅ 지우개 버튼 추가 완료');
    } else {
      nav.appendChild(btn);
      console.log('[ERASER] ✅ 지우개 버튼 추가 완료 (fallback)');
    }
  })();

  // 4) 최초 렌더 (홈 화면)
  console.log('[BOOT] Step 5: 초기 렌더링 시작');
  navManager.render();
  console.log('[BOOT] ✅ 초기 렌더링 완료');

  console.log('[BOOT] 🎉 App initialized successfully!');
  console.log('[BOOT] Views:', Object.keys(views));
  console.log('[BOOT] Current view:', navManager.getCurrentView());
  console.log('Workers Proxy API integrated: /api/matrix, /api/quiz, /api/sessions');
  console.log('Result View: summaryLevel + displayMode controls ready');
  console.log('SVG Mindmap Engine: Ticket 7 integrated');
  
  } catch (error) {
    console.error('[BOOT] ❌ Error during bootstrap:', error);
    console.error('[BOOT] Error stack:', error.stack);
    throw error; // Re-throw to be caught by DOMContentLoaded handler
  }
}

document.addEventListener('DOMContentLoaded', () => {
  console.log('[DOM] ✅ DOMContentLoaded event fired');
  
  if (__BOOTSTRAPPED__) {
    console.log('[DOM] ⚠️ Already bootstrapped, skipping');
    return;
  }
  
  __BOOTSTRAPPED__ = true;
  console.log('[DOM] Starting bootstrap...');
  
  try {
    bootstrapApp();
  } catch (e) {
    console.error('[BOOT] ❌ Bootstrap failed:', e);
    console.error('[BOOT] Error stack:', e.stack);
    alert('앱 초기화에 실패했습니다.\n\n에러: ' + e.message + '\n\n콘솔(F12)을 확인하세요.');
  }
});
