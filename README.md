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

## Git Commits
- `f7d3115`: Initial commit (Hono 프로젝트 생성)
- `344883a`: Phase A (5개 화면 + 내비게이션 + STT)
- `cc1ed73`: Ticket 2 (Gemini API 프록시 라우트 구현)
- `5d1d2e4`: API 문서화
- `dcd64e6`: Ticket 3-vanilla (Workers 프록시 API 통합 완료)

## 다음 단계
- [x] 프론트엔드에서 API 호출 통합
- [ ] Result View 안정화 및 요약 모드 UI 개선
- [ ] Cloudflare Pages 배포

## 문의
문제 발생 시 콘솔 로그 및 API 응답 에러 확인:
```bash
pm2 logs webapp --nostream
```
