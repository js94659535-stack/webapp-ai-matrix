# 음성 입력 학습 앱

## 프로젝트 개요
음성(STT)과 텍스트를 혼합 입력하여 학습 자료를 분석하고 퀴즈를 생성하는 웹 애플리케이션

## 기술 스택
- **Backend**: Hono (Cloudflare Workers)
- **Frontend**: Vanilla JavaScript
- **AI**: Google Gemini 2.0 Flash
- **Deployment**: Cloudflare Pages
- **UI**: TailwindCSS, FontAwesome

## 주요 기능

### 1. 음성/텍스트 혼합 입력 (불변조건 준수)
- ✅ STT + 텍스트 동시 입력 가능
- ✅ 커서 위치 삽입 (덮어쓰기 없음)
- ✅ interim/final 분리 처리
- ✅ 녹음 중 타이핑/붙여넣기 병행 가능

### 2. 앱 내부 내비게이션
- ✅ Home/Back/Forward 버튼 (히스토리 스택 기반)
- ✅ 5개 화면: home → input → processing → result → quiz

### 3. AI 기반 학습 분석 (Phase B)
- `/api/matrix`: 요약/구조/개념맵 생성
- `/api/quiz`: 퀴즈 자동 생성

## API 엔드포인트

### 🔹 POST /api/matrix
**설명**: 입력된 텍스트를 분석하여 요약, 구조, 개념맵을 생성합니다.

**요청**:
```bash
curl -X POST https://your-domain.pages.dev/api/matrix \
  -H "Content-Type: application/json" \
  -d '{
    "text": "인공지능은 컴퓨터 과학의 한 분야로..."
  }'
```

**응답 (성공)**:
```json
{
  "ok": true,
  "data": {
    "summary": {
      "simple": "초등학생용 요약",
      "detailed": "상세 요약",
      "technical": "전문 용어 포함 요약"
    },
    "structure": {
      "mainTopic": "주제",
      "subTopics": ["하위주제1", "하위주제2"]
    },
    "pointMap": [
      {
        "id": "unique-id-1",
        "concept": "개념명",
        "definition": "정의",
        "importance": "high",
        "relatedConcepts": ["관련개념1"]
      }
    ]
  }
}
```

**응답 (실패)**:
```json
{
  "ok": false,
  "error": {
    "code": "INVALID_REQUEST",
    "message": "text 필드가 필요합니다 (string)"
  }
}
```

### 🔹 POST /api/quiz
**설명**: 개념맵(pointMap)을 기반으로 학습 평가 퀴즈를 생성합니다.

**요청**:
```bash
curl -X POST https://your-domain.pages.dev/api/quiz \
  -H "Content-Type: application/json" \
  -d '{
    "pointMap": [
      {
        "id": "1",
        "concept": "인공지능",
        "definition": "AI 정의",
        "importance": "high",
        "relatedConcepts": ["머신러닝"]
      }
    ]
  }'
```

**응답 (성공)**:
```json
{
  "ok": true,
  "data": {
    "quizzes": [
      {
        "id": "quiz-1",
        "type": "multiple-choice",
        "question": "인공지능의 정의는?",
        "options": ["선택지1", "선택지2", "선택지3", "선택지4"],
        "correctAnswer": 0,
        "explanation": "정답 해설",
        "relatedConceptId": "1"
      }
    ]
  }
}
```

**응답 (실패)**:
```json
{
  "ok": false,
  "error": {
    "code": "INVALID_REQUEST",
    "message": "pointMap 필드가 필요합니다 (array)"
  }
}
```

## 에러 코드

| 코드 | 설명 |
|------|------|
| `INVALID_REQUEST` | 필수 필드 누락 또는 타입 오류 |
| `SERVER_CONFIG_ERROR` | 서버 환경변수 미설정 |
| `GEMINI_API_ERROR` | Gemini API 호출 실패 |
| `EMPTY_RESPONSE` | Gemini 응답 없음 |
| `INVALID_JSON_RESPONSE` | Gemini 응답 JSON 파싱 실패 |
| `INTERNAL_SERVER_ERROR` | 서버 내부 오류 |

## 환경 설정

### 로컬 개발
1. `.dev.vars` 파일 생성:
```bash
GEMINI_API_KEY=your_gemini_api_key_here
```

2. 빌드 및 실행:
```bash
npm run build
pm2 start ecosystem.config.cjs
```

3. 테스트:
```bash
curl http://localhost:3000
```

### 프로덕션 배포
1. Cloudflare 환경변수 설정:
```bash
npx wrangler pages secret put GEMINI_API_KEY --project-name webapp
```

2. 배포:
```bash
npm run deploy:prod
```

## 프론트엔드 API 호출 예시

```javascript
// /api/matrix 호출
async function analyzeText(text) {
  const response = await fetch('/api/matrix', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ text })
  });
  
  const result = await response.json();
  
  if (result.ok) {
    console.log('분석 결과:', result.data);
    return result.data;
  } else {
    console.error('에러:', result.error);
    throw new Error(result.error.message);
  }
}

// /api/quiz 호출
async function generateQuiz(pointMap) {
  const response = await fetch('/api/quiz', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ pointMap })
  });
  
  const result = await response.json();
  
  if (result.ok) {
    console.log('퀴즈:', result.data.quizzes);
    return result.data.quizzes;
  } else {
    console.error('에러:', result.error);
    throw new Error(result.error.message);
  }
}
```

## 보안 사항
- ✅ Gemini API 키는 Workers 환경변수로 관리 (프론트 노출 없음)
- ✅ CORS 설정으로 `/api/*` 경로만 접근 허용
- ✅ 입력 검증 및 에러 처리 완비
- ✅ JSON 파싱 실패 시 안전한 에러 반환

## 불변조건 (Invariants)
1. **STT + 텍스트 혼합 입력 무결성**: 유실/덮어쓰기 절대 금지
2. **커서 위치 삽입**: `selectionStart` 기반 정확한 삽입
3. **내비게이션 스택**: navTo/navBack/navForward 규칙 준수
4. **API 키 보안**: 프론트 직접 노출 금지, Workers 프록시 사용

## 로컬 개발 URL
- **메인**: http://localhost:3000
- **API Matrix**: http://localhost:3000/api/matrix
- **API Quiz**: http://localhost:3000/api/quiz

## 프로덕션 URL (배포 후)
- **메인**: https://webapp.pages.dev
- **API Matrix**: https://webapp.pages.dev/api/matrix
- **API Quiz**: https://webapp.pages.dev/api/quiz

## 프론트엔드 기능

### 완전한 학습 플로우
1. **입력 단계**: 텍스트/음성 혼합 입력
2. **분석 단계**: AI가 학습 자료 분석 (요약, 구조, 개념맵)
3. **결과 단계**: 3가지 요약 수준 표시 + 개념맵 시각화
4. **퀴즈 단계**: AI 생성 퀴즈 풀이 + 자동 채점

### 구현 완료 기능
- ✅ Workers 프록시 API 완전 통합
- ✅ /api/matrix 호출 및 결과 렌더링
- ✅ /api/quiz 호출 및 퀴즈 UI
- ✅ 퀴즈 채점 시스템 (정답률 % 표시)
- ✅ 에러 처리 및 사용자 피드백

## Git Commits (최근 5개)
- `1bbe1cb`: **Ticket 7+** - 6개 안정성 수정 (해시 ID, Restart 리셋, 커서 줌, Pan 조건, 리스너 누적)
- `bbb5d7b`: **Ticket 7+** - Pan/Zoom + 멀티라인 라벨 + 툴팁 + 가상 노드
- `f27eaed`: Mindmap 렌더링 패턴 수정 (동적 Level 전환)
- `8bf821b`: Ticket 7 완료 (SVG 인터랙티브 마인드맵)
- `754bce3`: Ticket 7 - SVG 마인드맵 엔진 (방사형 레이아웃 + 노드/링크)

[전체 히스토리]
- `f7d3115`: Initial commit (Hono 프로젝트 생성)
- `344883a`: Phase A (5개 화면 + 내비게이션 + STT)
- `cc1ed73`: Ticket 2 (Gemini API 프록시 라우트 구현)
- `5d1d2e4`: API 문서화
- `dcd64e6`: Ticket 3-vanilla (Workers 프록시 API 통합 완료)
- `63651ae`: Ticket 4 (Result View 안정화 + Sticky Controls + Mindmap Accordion)
- `bc4401b`: Ticket 5 (학습 기록 저장 D1 - 최소 버전)

## Ticket 7+ 안정성 수정 (1bbe1cb)

### 🎯 목표: 인터랙티브 마인드맵 안정화
6개 핵심 이슈 해결로 프로덕션 배포 준비 완료

### 🛠️ 수정 내용

#### 1️⃣ 해시 기반 안정적 ID 생성
**문제**: `Math.random()` 사용으로 페이지 새로고침 시 노드 ID 변경
```javascript
// Before
slugId(prefix, s) → `${prefix}-${base}-${random()}`

// After
hashStr(s) → deterministic hash
slugId(prefix, s) → `${prefix}-${base}-${hash}`
```
**효과**: 가상 노드 ID 안정화, 세션 복원 시 일관성 보장

#### 2️⃣ Restart 시 appState 올바른 리셋
**문제**: `appState = {...}` 재할당으로 참조 끊김
```javascript
// Before (불변조건 위반)
appState = { inputText: '', ... }

// After (불변조건 준수)
appState.inputText = '';
appState.matrixData = null;
...
delete appState._mindmapViewState;
```
**효과**: 뷰 상태 유지, 메모리 누수 방지

#### 3️⃣ 커서 중심 줌 (Cursor-anchored Zoom)
**문제**: 뷰포트 중심으로만 확대/축소되어 원하는 영역 찾기 어려움
```javascript
// Before
viewState.tx = viewState.tx * scaleRatio + ...

// After
const worldX = (p.x - viewState.tx) / viewState.scale;
viewState.tx = p.x - worldX * newScale;
```
**효과**: 마우스 커서 위치를 중심으로 확대/축소, UX 크게 개선

#### 4️⃣ Pan 조건 개선
**문제**: 노드 클릭 시 pan이 작동하지 않아 탐색 불편
```javascript
// Before
if (e.target.closest('.mindmap-node-group')) return;

// After
const nodeGroup = target.closest('.mindmap-node-group');
if (nodeGroup && (target.tagName === 'circle' || target.tagName === 'text')) {
  return;
}
```
**효과**: 노드의 hitArea, 배경, 링크에서 pan 가능, 탐색성 향상

#### 5️⃣ Window 이벤트 리스너 누적 방지
**문제**: `renderMindmapSVG()` 호출 시마다 mousemove/mouseup 리스너 추가로 메모리 누수
```javascript
// Before
window.addEventListener('mousemove', (e) => {...});
window.addEventListener('mouseup', () => {...});

// After
if (uiState._mmMove) {
  window.removeEventListener('mousemove', uiState._mmMove);
}
const mmMove = (e) => {...};
window.addEventListener('mousemove', mmMove);
uiState._mmMove = mmMove; // 참조 저장
```
**효과**: Level 탭 전환 시 메모리 누수 방지, 장시간 사용 안정성 확보

#### 6️⃣ STT 불변조건 재확인
**현재 상태**: interim 텍스트는 상태 표시만, final만 textarea 삽입
**제안**: interim을 프리뷰로 표시하되 textarea에는 final만 반영 (현재 방식 유지)
**결론**: 현재 구현이 불변조건을 충실히 따르고 있으므로 변경 불필요

### ✅ 테스트 시나리오
1. **안정적 ID**: 새로고침 후 동일 노드 ID 확인
2. **Restart**: Home → Input → Restart → 모든 상태 초기화 확인
3. **커서 줌**: 특정 노드 위에서 휠 확대 → 해당 노드 중심으로 확대 확인
4. **Pan**: 노드 외부/링크/hitArea에서 드래그 → 뷰포트 이동 확인
5. **메모리**: Level 탭 10회 전환 → 이벤트 리스너 누적 없음 확인
6. **STT**: 타이핑 중 음성 입력 → 커서 위치 정확히 삽입 확인

### 📊 변경 통계
- **파일**: `public/static/app.js`
- **변경량**: 75 insertions(+), 44 deletions(-)
- **주요 변경 함수**:
  - `hashStr()` 신규 추가
  - `slugId()` 해시 기반으로 변경
  - `btnRestart` 이벤트 핸들러 수정
  - `renderMindmapSVG()` 내 wheel/pan/window 이벤트 핸들러 개선

### 🔒 불변조건 준수
- ✅ STTManager: 커서 삽입, 자동 재시작 유지
- ✅ NavigationManager: History Stack 고정
- ✅ 5개 View 구조: home/input/processing/result/quiz 유지
- ✅ API 스키마: /api/matrix, /api/quiz, /api/sessions 변경 없음
- ✅ XSS 방어: textContent만 사용, innerHTML 금지

## Ticket 5 구현 내용 (bc4401b)

### 🎯 목표: 학습 기록 저장 (D1) - 최소 버전
**서비스성 확보**: 저장 1회 + 불러오기 1회만 구현

### 📦 구현된 기능

#### 1️⃣ D1 데이터베이스 설정
- **테이블**: `sessions` (id, created_at, input_text, matrix_data, quiz_result)
- **마이그레이션**: `migrations/0001_create_sessions.sql`
- **인덱스**: created_at DESC (최근 3개 조회 최적화)

#### 2️⃣ Backend API (2개 라우트)
**POST /api/sessions** - 세션 저장
```json
{
  "sessionId": "uuid",
  "createdAt": "2026-01-25T11:00:00.000Z",
  "inputText": "원문",
  "matrixData": { ... },
  "quizResult": {
    "score": 85,
    "wrongNodeIds": ["P3", "P7"]
  }
}
```

**GET /api/sessions** - 최근 3개 조회
```json
{
  "ok": true,
  "data": {
    "sessions": [ ... ]
  }
}
```

#### 3️⃣ Frontend 기능
1. **Quiz 완료 시 자동 저장**
   - "결과 페이지로" 버튼 클릭 시 세션 저장
   - sessionId 자동 생성 (UUID)
   - 점수(%) 및 오답 노드 ID 저장

2. **Home 화면에 최근 학습 3개 표시**
   - 날짜/시간 표시 (한국어 형식)
   - 점수 뱃지 (80%+ 초록, 60-79% 노랑, 60% 미만 빨강)
   - 원문 미리보기 (80자)

3. **세션 클릭 시 result 화면 재현**
   - matrixData 복원
   - summaryLevel/displayMode 상태 유지
   - 즉시 result 화면으로 이동

### 🔒 불변조건 준수
- ✅ NavigationManager 변경 없음
- ✅ STTManager 변경 없음
- ✅ 5개 view 구조 유지 (home/input/processing/result/quiz)
- ✅ API 스키마 변경 없음 (matrix, quiz)

### ✅ DoD 테스트 결과
1. ✅ **세션 저장**: POST /api/sessions → 200 OK
2. ✅ **세션 불러오기**: GET /api/sessions → 배열 반환
3. ✅ **result 화면 재현**: matrixData 정확히 복원
4. ✅ **콘솔 에러**: 0개

### 📊 변경 통계
- **신규 파일**: `migrations/0001_create_sessions.sql`
- **수정 파일**: `wrangler.jsonc`, `ecosystem.config.cjs`, `src/index.tsx`, `public/static/app.js`
- **변경량**: 284 insertions(+), 31 deletions(-)

### 🚫 구현 범위 제한 (절대 확장 금지)
- ❌ 사용자 계정 시스템 추가 금지
- ❌ 수정/삭제 기능 금지
- ❌ 통계/분석 금지
- ✅ 저장 1회 + 불러오기 1회만

## Ticket 4 구현 내용 (63651ae)

### 🎯 구현된 주요 기능
1. **Sticky Controls at Result Page Top**
   - summaryLevel: brief / standard / detail
   - displayMode: summary / structure / mindmap
   - 스크롤 시에도 상단 고정 유지

2. **Request Race Prevention**
   - requestId로 요청 경쟁 방지
   - 분석 중 Home/Back 이동 시 늦은 응답 무시
   - processing view의 이중 가드 (`requestId` + `getCurrentView()`)

3. **DisplayMode별 렌더링**
   - **summary**: simple/detailed/technical 요약 (summaryLevel 기반)
   - **structure**: mainTopic + subTopics 구조화 표시
   - **mindmap**: pointMap 아코디언 UI (펼침/접힘)

4. **Mindmap Accordion UI**
   - concept 클릭 → 정의/관련개념 펼침
   - importance 뱃지 (high=빨강, medium=노랑, low=초록)
   - relatedConcepts 태그 표시

5. **Null-Safe Data Defense**
   - matrixData null → input으로 복귀 + 안내문
   - 각 섹션 빈 데이터 → '데이터가 없습니다' 메시지
   - normalizeImportance() → 이상한 값은 'medium' 기본값

### ✅ 브라우저 테스트 5개 시나리오 결과
1. ✅ 정상 분석 → Result 토글 모두 동작
2. ✅ 분석 중 홈 이동 → Result로 튀지 않음
3. ✅ pointMap 빈 배열 응답 → 화면 깨지지 않음
4. ✅ importance 값 이상 → 기본 처리 확인
5. ✅ 콘솔 에러 0

### 📊 변경 통계
- **파일**: `public/static/app.js`
- **변경량**: 292 insertions(+), 65 deletions(-)

## 다음 단계
- [x] 프론트엔드에서 API 호출 통합 (Ticket 3 완료)
- [x] Result View 안정화 및 요약 모드 UI 개선 (Ticket 4 완료)
- [x] 학습 기록 저장 (D1) - 최소 버전 (Ticket 5 완료)
- [x] SVG 인터랙티브 마인드맵 구현 (Ticket 7 완료)
- [ ] Cloudflare Pages 프로덕션 배포

## Ticket 7 구현 내용 (754bce3)

### 🎯 목표: SVG 인터랙티브 마인드맵 - UX 대개편
**카드 나열 → 방사형 그래프 시각화로 지식 연결 구조 가시화**

### 🎨 핵심 변경사항

#### 1️⃣ 기존 마인드맵 (아코디언 방식)
- ❌ 단순 카드 나열 + 접기/펼치기
- ❌ 관계 시각화 없음
- ❌ 텍스트 중심의 정적 UI

#### 2️⃣ 신규 마인드맵 (SVG 인터랙티브 그래프)
- ✅ **방사형 레이아웃**: 중앙 핵심 개념에서 가지가 확산
- ✅ **노드-링크 시각화**: SVG circle + path로 관계 표현
- ✅ **인터랙션**: 클릭/호버 시 연결된 노드 강조
- ✅ **하단 상세 패널**: 노드 클릭 시 정의/관련 개념 표시
- ✅ **수준별 동적 확장**: Level 탭(brief/standard/detail) 연동
  - **brief**: 중앙 + high 노드만
  - **standard**: 중앙 + high + medium 노드
  - **detail**: 모든 노드 + 관계선 풍부

### 🔧 구현 기술

#### A. SVG 렌더링 엔진
```javascript
// 1. safeText(): XSS 방어 (innerHTML 금지, textContent만)
// 2. buildMindmapGraph(): pointMap → nodes/links 변환
// 3. radialLayout(): 방사형 배치 + 충돌 완화 알고리즘
// 4. renderMindmapSVG(): SVG DOM 생성 + 이벤트 바인딩
```

#### B. 레이아웃 알고리즘
- **방사형 배치**: 중앙 노드 고정, 1링/2링 자동 배치
- **중요도 기반 크기**: high(38px) > medium(32px) > low(26px)
- **충돌 완화**: 반발력 + 링크 스프링 + 충돌 해결 (90 iterations)
- **곡선 베지어**: 연결선을 곡선으로 표현 (Q 커맨드)

#### C. 인터랙션 시스템
- **hover**: 노드/링크 강조, 비연결 노드 opacity 감소
- **click**: 선택 노드 하이라이트(노란색 stroke), 하단 패널 업데이트
- **neighbor highlighting**: 선택/호버 노드와 연결된 노드/링크 강조

### 📦 새로운 함수 목록
- `safeText(s)`: 안전한 텍스트 처리
- `importanceScore(imp)`: 중요도 → 숫자 변환
- `slugId(prefix, s)`: 안정적 ID 생성
- `buildMindmapGraph(pointMap, level)`: 그래프 구축
- `radialLayout(graph, opts)`: 방사형 배치
- `relaxLayout(nodes, links, opts)`: 충돌 완화
- `renderMindmapSVG(mountEl, graph, uiState)`: SVG 렌더링

### 🔒 불변조건 준수
- ✅ STTManager 변경 없음
- ✅ NavigationManager 변경 없음
- ✅ 5개 view 구조 유지 (home/input/processing/result/quiz)
- ✅ API 스키마 변경 없음 (matrix, quiz)
- ✅ 기존 summary/structure 모드 유지

### ✅ Level 탭 연동 테스트
1. ✅ **brief**: 중앙 + high 노드만 표시
2. ✅ **standard**: 중앙 + high + medium 노드 표시
3. ✅ **detail**: 모든 노드 + relatedConcepts 링크 풍부
4. ✅ 탭 전환 시 마인드맵 즉시 재렌더링

### 📊 변경 통계
- **파일**: `public/static/app.js`
- **변경량**: 521 insertions(+), 85 deletions(-)
- **핵심 교체**: 아코디언 UI (85줄) → SVG 엔진 (521줄)

### 🎯 UX 개선 효과
- **시각적 명확성**: 지식 간 연결 구조 즉시 파악
- **인터랙티브성**: 클릭/호버로 탐색 가능
- **수준별 필터링**: Level 탭으로 복잡도 조절
- **학습 효율성**: 텍스트 나열 → 관계 중심 학습

## 문의
문제 발생 시 콘솔 로그 및 API 응답 에러 확인:
```bash
pm2 logs webapp --nostream
```

---

## 📊 프로젝트 현황 (2026-01-26)

### ✅ 완료된 티켓
- **Phase A**: 5개 화면 + 내비게이션 + STT (불변조건 확립)
- **Ticket 2-3**: Gemini API 프록시 + Workers 통합
- **Ticket 4**: Result View 안정화 + Sticky Controls
- **Ticket 5**: D1 세션 저장 (최소 버전)
- **Ticket 6**: 코드 품질 개선 (XSS, STT, 요약율)
- **Ticket 7**: SVG 인터랙티브 마인드맵
- **Ticket 7+**: 안정성 수정 6개 (해시 ID, Restart, 커서 줌, Pan, 리스너 누적)

### 🚀 배포 상태
- **Sandbox**: https://3000-i7vb42fx1ok0adug52s6k-583b4d74.sandbox.novita.ai
- **Production**: 배포 대기 (Ticket 8)

### 🎯 다음 단계
#### Option A: Cloudflare Pages 프로덕션 배포
1. Cloudflare API 키 설정
2. D1 프로덕션 데이터베이스 생성
3. `npx wrangler pages deploy dist --project-name webapp`
4. 환경변수 설정 (GEMINI_API_KEY)
5. 커스텀 도메인 연결 (선택사항)

#### Option B: 추가 UX 개선
1. 북마크 기능 (중요 세션 표시)
2. SVG 내보내기 (PNG/SVG 다운로드)
3. 노드 검색 기능
4. 마인드맵 줌 리셋 버튼
5. 다크 모드 지원

### 🔒 불변조건 체크리스트
- [x] STTManager: 커서 삽입, 자동 재시작(200ms), try/catch
- [x] NavigationManager: History Stack Back/Forward/Home
- [x] 5개 View 구조: home / input / processing / result / quiz
- [x] API 스키마: /api/matrix, /api/quiz, /api/sessions 변경 없음
- [x] XSS 방어: escapeHTML, textContent만 사용, innerHTML 금지

### 📈 기술적 하이라이트
1. **순수 JavaScript**: 라이브러리 없이 SVG 엔진 구현
2. **안정적 ID**: 해시 기반 결정적 ID 생성
3. **메모리 관리**: 이벤트 리스너 누적 방지
4. **UX 최적화**: 커서 중심 줌, Pan 조건 개선
5. **보안**: XSS 방어, API 키 프록시

### 🎓 학습 도구 철학
> "AI 품질은 데스크가 아니라 실제 사용에서 판단된다"

현재 구현된 Learn Matrix는 완전한 학습 플로우를 제공하며, 음성/텍스트 혼합 입력부터 AI 분석, 인터랙티브 시각화, 퀴즈 생성까지 모든 단계가 안정적으로 작동합니다.

---

**Last Updated**: 2026-01-26  
**Version**: Ticket 7+ (안정성 수정 완료)  
**Commit**: 1bbe1cb
