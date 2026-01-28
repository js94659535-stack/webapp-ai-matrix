/* =========================================================
   STT MANAGER (Compat Patch)
   - app.js 호환: window.sttManager.isSupported()
   - 기존 모듈 유지: window.STTManager
   - alias: window.sttManager = window.STTManager
   ========================================================= */
window.STTManager = (function () {
  console.log('[STTManager] 로드 시작');

  const config = {
    lang: 'ko-KR',
    continuous: true,
    interimResults: true,
    maxAlternatives: 1,
    autoReconnectDelay: 1500,
    duplicateWindowMs: 600,
    mobilePrimeDelay: 800,
  };

  let recognition = null;
  let isRunning = false;
  let isManualStop = false;
  let lastFinalText = '';
  let lastFinalTime = 0;
  let finalBuffer = [];
  let interimBuffer = '';
  let statusCallback = null;

  let inputCore = null;

  function isSupported() {
    return !!(window.SpeechRecognition || window.webkitSpeechRecognition);
  }

  function isMobile() {
    return /Mobi|Android/i.test(navigator.userAgent);
  }

  function updateStatus(msg, isError = false) {
    console.log('[STTManager] 상태:', msg, isError ? '(에러)' : '');
    if (statusCallback) statusCallback(msg, isError);
  }

  function autoConnectInputCore() {
    // InputCore 이름 혼재 대비
    if (!inputCore) {
      inputCore = window.InputCore || window.inputCore || null;
      if (inputCore) console.log('[STTManager] InputCore 연결됨');
    }
  }

  function init(onStatus) {
    console.log('[STTManager] init() 호출');

    statusCallback = onStatus || null;

    if (!isSupported()) {
      console.error('[STTManager] Web Speech API 미지원');
      updateStatus('음성인식 미지원 브라우저', true);
      return false;
    }

    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    recognition = new SR();
    recognition.lang = config.lang;
    recognition.continuous = config.continuous;
    recognition.interimResults = config.interimResults;
    recognition.maxAlternatives = config.maxAlternatives;

    recognition.onstart = function () {
      isRunning = true;
      isManualStop = false;
      finalBuffer = [];
      interimBuffer = '';
      updateStatus('음성인식 시작됨');
    };

    recognition.onend = function () {
      isRunning = false;
      if (!isManualStop) {
        updateStatus('음성인식 중단, 재연결 중...');
        setTimeout(() => {
          if (!isManualStop) start();
        }, config.autoReconnectDelay);
      } else {
        updateStatus('음성인식 정지됨');
      }
    };

    recognition.onerror = function (event) {
      console.error('[STTManager] onerror:', event && event.error);
      let errMsg = '음성인식 오류';
      const e = event && event.error;
      if (e === 'no-speech') errMsg = '음성이 감지되지 않음';
      else if (e === 'audio-capture') errMsg = '마이크 접근 실패';
      else if (e === 'not-allowed') errMsg = '마이크 권한이 거부됨';
      else if (e === 'network') errMsg = '네트워크 오류';
      updateStatus(errMsg, true);
      isRunning = false;
    };

    recognition.onresult = function (event) {
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const transcript = (result[0].transcript || '').trim();

        if (result.isFinal) {
          const now = Date.now();
          const isDup =
            transcript === lastFinalText &&
            now - lastFinalTime < config.duplicateWindowMs;

          if (!isDup) {
            finalBuffer.push(transcript);
            lastFinalText = transcript;
            lastFinalTime = now;

            autoConnectInputCore();

            if (inputCore && inputCore.insertTextAtAnchor) {
              const anchor = inputCore.getAnchorPos && inputCore.getAnchorPos();
              if (anchor !== null && anchor !== undefined) {
                inputCore.insertTextAtAnchor(' ' + transcript);
              } else if (inputCore.insertTextAtCursor) {
                inputCore.insertTextAtCursor(' ' + transcript);
              }
            } else if (inputCore && inputCore.insertTextAtCursor) {
              inputCore.insertTextAtCursor(' ' + transcript);
            }
          }

          interimBuffer = '';
        } else {
          interimBuffer = transcript;
        }
      }
    };

    console.log('[STTManager] init 완료');
    return true;
  }

  function start() {
    if (!recognition) {
      updateStatus('음성인식 초기화 필요', true);
      return;
    }
    if (isRunning) return;

    autoConnectInputCore();

    // 시작 시 커서 위치를 anchor로 고정
    if (inputCore && inputCore.getTextarea && inputCore.setAnchorPos) {
      const ta = inputCore.getTextarea();
      if (ta) inputCore.setAnchorPos(ta.selectionStart || 0);
    }

    isManualStop = false;

    const doStart = () => {
      try {
        recognition.start();
      } catch (err) {
        console.error('[STTManager] start 실패:', err);
        updateStatus('음성인식 시작 실패', true);
      }
    };

    if (isMobile()) setTimeout(doStart, config.mobilePrimeDelay);
    else doStart();
  }

  function stop() {
    if (!recognition || !isRunning) return;
    isManualStop = true;
    try {
      recognition.stop();
    } catch (err) {
      console.error('[STTManager] stop 실패:', err);
    }
  }

  function toggle() {
    if (isRunning) stop();
    else start();
  }

  function getState() {
    return {
      isRunning,
      finalBuffer: finalBuffer.slice(),
      interimBuffer,
    };
  }

  console.log('[STTManager] 모듈 로드 완료');

  return {
    // ✅ app.js가 찾는 함수
    isSupported,

    // 기존 API
    init,
    start,
    stop,
    toggle,
    getState,
  };
})();

// ✅ 핵심: app.js 호환 별칭
window.sttManager = window.STTManager;
console.log('[STTManager] ✅ alias set: window.sttManager -> window.STTManager');
