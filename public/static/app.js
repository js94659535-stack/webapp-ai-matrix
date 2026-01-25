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

    // 현재 위치 이후의 히스토리 제거 (새로운 경로)
    this.history = this.history.slice(0, this.currentIndex + 1);
    this.history.push(viewName);
    this.currentIndex++;
    
    this.render();
  }

  navBack() {
    if (this.currentIndex > 0) {
      this.currentIndex--;
      this.render();
    }
  }

  navForward() {
    if (this.currentIndex < this.history.length - 1) {
      this.currentIndex++;
      this.render();
    }
  }

  navHome() {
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
      
      // View의 이벤트 리스너 초기화
      if (view.init) {
        view.init();
      }
    }

    console.log('Navigation:', this.history, 'Index:', this.currentIndex);
  }
}

// ============================================
// STT Manager (불변조건 1)
// ============================================
class STTManager {
  constructor() {
    this.recognition = null;
    this.isRecording = false;
    this.textarea = null;
    this.interimText = '';
    this.cursorPosition = 0;
  }

  init(textarea) {
    this.textarea = textarea;
    
    // Web Speech API 초기화
    if ('webkitSpeechRecognition' in window) {
      this.recognition = new webkitSpeechRecognition();
      this.recognition.continuous = true;
      this.recognition.interimResults = true;
      this.recognition.lang = 'ko-KR';

      this.recognition.onresult = (event) => {
        let interim = '';
        let final = '';

        for (let i = event.resultIndex; i < event.results.length; i++) {
          const transcript = event.results[i][0].transcript;
          if (event.results[i].isFinal) {
            final += transcript;
          } else {
            interim += transcript;
          }
        }

        // Final 결과 처리 (확정된 텍스트)
        if (final) {
          this.insertText(final);
          this.interimText = '';
        }

        // Interim 결과 표시 (실시간 텍스트)
        if (interim) {
          this.interimText = interim;
          this.showInterim(interim);
        }
      };

      this.recognition.onerror = (event) => {
        console.error('Speech recognition error:', event.error);
      };

      this.recognition.onend = () => {
        if (this.isRecording) {
          // 자동으로 다시 시작
          this.recognition.start();
        }
      };

      return true;
    } else {
      console.warn('Speech recognition not supported');
      return false;
    }
  }

  start() {
    if (!this.recognition || this.isRecording) return;
    
    // 현재 커서 위치 저장
    this.cursorPosition = this.textarea.selectionStart;
    this.isRecording = true;
    this.interimText = '';
    
    try {
      this.recognition.start();
      console.log('STT started at cursor position:', this.cursorPosition);
    } catch (e) {
      console.error('Failed to start STT:', e);
    }
  }

  stop() {
    if (!this.recognition || !this.isRecording) return;
    
    this.isRecording = false;
    this.recognition.stop();
    this.interimText = '';
    console.log('STT stopped');
  }

  insertText(text) {
    // 현재 textarea 값
    const currentValue = this.textarea.value;
    
    // 사용자가 타이핑/붙여넣기로 커서를 옮겼을 수 있으므로 현재 커서 위치 확인
    const actualCursorPos = this.textarea.selectionStart;
    
    // 커서 위치에 텍스트 삽입
    const before = currentValue.substring(0, actualCursorPos);
    const after = currentValue.substring(actualCursorPos);
    
    this.textarea.value = before + text + after;
    
    // 새로운 커서 위치 설정
    const newCursorPos = actualCursorPos + text.length;
    this.textarea.selectionStart = newCursorPos;
    this.textarea.selectionEnd = newCursorPos;
    this.cursorPosition = newCursorPos;
    
    console.log('Inserted text:', text, 'at position:', actualCursorPos);
  }

  showInterim(text) {
    // Interim 텍스트를 임시로 표시 (회색으로 표시)
    const statusElement = document.getElementById('stt-status');
    if (statusElement) {
      statusElement.textContent = `🎤 인식 중: ${text}`;
    }
  }
}

// ============================================
// Views Definition
// ============================================
const views = {
  home: {
    title: 'Home',
    render: () => `
      <div class="bg-white rounded-lg shadow-lg p-8 max-w-2xl mx-auto">
        <h1 class="text-4xl font-bold text-center text-gray-800 mb-6">
          <i class="fas fa-microphone text-blue-500"></i> 음성 입력 앱
        </h1>
        <p class="text-gray-600 text-center mb-8">
          음성과 텍스트를 혼합하여 입력하고 처리할 수 있습니다.
        </p>
        <button id="btn-start" class="w-full bg-blue-500 hover:bg-blue-600 text-white font-bold py-4 px-6 rounded-lg text-xl">
          시작하기 <i class="fas fa-arrow-right ml-2"></i>
        </button>
      </div>
    `,
    init: () => {
      document.getElementById('btn-start').addEventListener('click', () => {
        navManager.navTo('input');
      });
    }
  },

  input: {
    title: 'Input',
    render: () => `
      <div class="bg-white rounded-lg shadow-lg p-8 max-w-4xl mx-auto">
        <h2 class="text-3xl font-bold text-gray-800 mb-6">
          <i class="fas fa-edit"></i> 텍스트 입력
        </h2>
        
        <div class="mb-4">
          <label class="block text-gray-700 font-bold mb-2">
            텍스트 입력 (타이핑 또는 음성)
          </label>
          <textarea 
            id="input-text" 
            class="w-full h-64 p-4 border-2 border-gray-300 rounded-lg focus:border-blue-500 focus:outline-none"
            placeholder="여기에 타이핑하거나 음성 녹음 버튼을 눌러주세요..."
          ></textarea>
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

        <button id="btn-next" class="w-full bg-blue-500 hover:bg-blue-600 text-white font-bold py-4 px-6 rounded-lg text-xl">
          다음 단계 <i class="fas fa-arrow-right ml-2"></i>
        </button>

        <div class="mt-6 p-4 bg-yellow-50 border border-yellow-200 rounded-lg">
          <h3 class="font-bold text-yellow-800 mb-2"><i class="fas fa-info-circle"></i> 테스트 가이드</h3>
          <ul class="text-sm text-yellow-700 space-y-1">
            <li>• T1: 먼저 "인공지능은 "을 타이핑 → 녹음 버튼 → "머신러닝입니다" 말하기</li>
            <li>• T2: 문장 중간에 커서 놓고 녹음 → 그 위치에 삽입되는지 확인</li>
            <li>• T3: 녹음 중에 타이핑이나 붙여넣기 → 텍스트 유실 없는지 확인</li>
          </ul>
        </div>
      </div>
    `,
    init: () => {
      const textarea = document.getElementById('input-text');
      const btnRecord = document.getElementById('btn-record');
      const btnStop = document.getElementById('btn-stop');
      const btnNext = document.getElementById('btn-next');
      const statusDiv = document.getElementById('stt-status');

      // STT 초기화
      const stt = new STTManager();
      const supported = stt.init(textarea);

      if (!supported) {
        statusDiv.textContent = '⚠️ 이 브라우저는 음성 인식을 지원하지 않습니다. Chrome을 사용해주세요.';
        statusDiv.className = 'text-sm text-red-500 mt-2 min-h-6';
        btnRecord.disabled = true;
      }

      btnRecord.addEventListener('click', () => {
        stt.start();
        btnRecord.disabled = true;
        btnStop.disabled = false;
        btnRecord.classList.add('opacity-50');
        btnStop.classList.remove('opacity-50');
      });

      btnStop.addEventListener('click', () => {
        stt.stop();
        btnRecord.disabled = false;
        btnStop.disabled = true;
        btnRecord.classList.remove('opacity-50');
        btnStop.classList.add('opacity-50');
        statusDiv.textContent = '';
      });

      btnNext.addEventListener('click', () => {
        const text = textarea.value.trim();
        if (!text) {
          alert('텍스트를 입력해주세요!');
          return;
        }
        
        // 텍스트를 localStorage에 저장
        localStorage.setItem('inputText', text);
        navManager.navTo('processing');
      });
    }
  },

  processing: {
    title: 'Processing',
    render: () => `
      <div class="bg-white rounded-lg shadow-lg p-8 max-w-2xl mx-auto text-center">
        <div class="mb-8">
          <i class="fas fa-spinner fa-spin text-6xl text-blue-500"></i>
        </div>
        <h2 class="text-3xl font-bold text-gray-800 mb-4">처리 중...</h2>
        <p class="text-gray-600 mb-8">입력된 텍스트를 분석하고 있습니다.</p>
        <div id="processing-progress" class="w-full bg-gray-200 rounded-full h-4">
          <div class="bg-blue-500 h-4 rounded-full transition-all duration-300" style="width: 0%"></div>
        </div>
      </div>
    `,
    init: () => {
      const progressBar = document.querySelector('#processing-progress > div');
      let progress = 0;
      
      const interval = setInterval(() => {
        progress += 10;
        progressBar.style.width = `${progress}%`;
        
        if (progress >= 100) {
          clearInterval(interval);
          setTimeout(() => {
            const inputText = localStorage.getItem('inputText') || '';
            // 간단한 처리: 단어 수 세기
            const wordCount = inputText.split(/\s+/).length;
            localStorage.setItem('result', JSON.stringify({
              originalText: inputText,
              wordCount: wordCount,
              charCount: inputText.length
            }));
            navManager.navTo('result');
          }, 500);
        }
      }, 300);
    }
  },

  result: {
    title: 'Result',
    render: () => {
      const resultData = JSON.parse(localStorage.getItem('result') || '{}');
      return `
        <div class="bg-white rounded-lg shadow-lg p-8 max-w-4xl mx-auto">
          <h2 class="text-3xl font-bold text-gray-800 mb-6">
            <i class="fas fa-check-circle text-green-500"></i> 처리 결과
          </h2>
          
          <div class="mb-6">
            <h3 class="text-xl font-bold text-gray-700 mb-2">원본 텍스트</h3>
            <div class="p-4 bg-gray-100 rounded-lg">
              ${resultData.originalText || ''}
            </div>
          </div>

          <div class="grid grid-cols-2 gap-4 mb-6">
            <div class="p-4 bg-blue-50 rounded-lg">
              <div class="text-3xl font-bold text-blue-600">${resultData.wordCount || 0}</div>
              <div class="text-gray-600">단어 수</div>
            </div>
            <div class="p-4 bg-green-50 rounded-lg">
              <div class="text-3xl font-bold text-green-600">${resultData.charCount || 0}</div>
              <div class="text-gray-600">글자 수</div>
            </div>
          </div>

          <button id="btn-quiz" class="w-full bg-purple-500 hover:bg-purple-600 text-white font-bold py-4 px-6 rounded-lg text-xl mb-4">
            퀴즈 풀기 <i class="fas fa-question-circle ml-2"></i>
          </button>

          <button id="btn-restart" class="w-full bg-gray-500 hover:bg-gray-600 text-white font-bold py-3 px-6 rounded-lg">
            처음부터 다시 <i class="fas fa-redo ml-2"></i>
          </button>
        </div>
      `;
    },
    init: () => {
      document.getElementById('btn-quiz').addEventListener('click', () => {
        navManager.navTo('quiz');
      });
      
      document.getElementById('btn-restart').addEventListener('click', () => {
        localStorage.clear();
        navManager.navHome();
      });
    }
  },

  quiz: {
    title: 'Quiz',
    render: () => `
      <div class="bg-white rounded-lg shadow-lg p-8 max-w-2xl mx-auto">
        <h2 class="text-3xl font-bold text-gray-800 mb-6">
          <i class="fas fa-question-circle text-purple-500"></i> 간단한 퀴즈
        </h2>
        
        <div class="mb-6">
          <p class="text-xl text-gray-700 mb-4">음성 입력과 텍스트 입력을 혼합할 때, 기존 텍스트는 어떻게 되나요?</p>
          
          <div class="space-y-3">
            <button class="quiz-option w-full text-left p-4 border-2 border-gray-300 rounded-lg hover:border-blue-500 hover:bg-blue-50" data-answer="wrong">
              A. 덮어쓰기 된다
            </button>
            <button class="quiz-option w-full text-left p-4 border-2 border-gray-300 rounded-lg hover:border-blue-500 hover:bg-blue-50" data-answer="correct">
              B. 커서 위치에 삽입된다
            </button>
            <button class="quiz-option w-full text-left p-4 border-2 border-gray-300 rounded-lg hover:border-blue-500 hover:bg-blue-50" data-answer="wrong">
              C. 텍스트가 삭제된다
            </button>
          </div>
        </div>

        <div id="quiz-result" class="hidden p-4 rounded-lg mb-4"></div>
        
        <button id="btn-back-result" class="w-full bg-blue-500 hover:bg-blue-600 text-white font-bold py-3 px-6 rounded-lg">
          결과 화면으로 <i class="fas fa-arrow-right ml-2"></i>
        </button>
      </div>
    `,
    init: () => {
      const options = document.querySelectorAll('.quiz-option');
      const resultDiv = document.getElementById('quiz-result');
      
      options.forEach(option => {
        option.addEventListener('click', () => {
          const isCorrect = option.dataset.answer === 'correct';
          
          resultDiv.classList.remove('hidden');
          if (isCorrect) {
            resultDiv.className = 'p-4 rounded-lg mb-4 bg-green-100 border border-green-300';
            resultDiv.innerHTML = '<i class="fas fa-check-circle text-green-600"></i> <strong>정답입니다!</strong> 음성 입력은 커서 위치에 삽입됩니다.';
          } else {
            resultDiv.className = 'p-4 rounded-lg mb-4 bg-red-100 border border-red-300';
            resultDiv.innerHTML = '<i class="fas fa-times-circle text-red-600"></i> <strong>틀렸습니다.</strong> 음성 입력은 커서 위치에 삽입되며, 기존 텍스트를 유지합니다.';
          }
          
          options.forEach(opt => opt.disabled = true);
        });
      });
      
      document.getElementById('btn-back-result').addEventListener('click', () => {
        navManager.navTo('result');
      });
    }
  }
};

// ============================================
// Initialize Application
// ============================================
const navManager = new NavigationManager();

// Register all views
Object.keys(views).forEach(viewName => {
  navManager.registerView(viewName, views[viewName]);
});

// Setup navigation buttons
document.getElementById('nav-home').addEventListener('click', () => {
  navManager.navHome();
});

document.getElementById('nav-back').addEventListener('click', () => {
  navManager.navBack();
});

document.getElementById('nav-forward').addEventListener('click', () => {
  navManager.navForward();
});

// Initial render
navManager.render();

console.log('App initialized. Views:', Object.keys(views));
