# API Schema Documentation

## POST /api/engine

### Request Body

```json
{
  "kind": "summary",
  "text": "원문 텍스트...",
  "mode": "simple" | "standard" | "detail",
  "viewType": "narrative" | "structured" | "mindmap" | "selftest",
  "options": {
    // ✅ Core Parameters
    "level": "brief" | "standard" | "detail",
    "display": "narrative" | "structured" | "mindmap",
    "language": "ko",
    "userId": "ms_anon_xxx_xxx",
    
    // ✅ Summary Control (Lazy Generate용)
    "summaryLevel": "brief" | "standard" | "detail",
    "displayMode": "narrative" | "structured" | "mindmap",
    "viewType": "narrative" | "structured" | "mindmap",
    
    // ✅ Target Length Control (요약률 제어)
    "targetKeepRatio": 0.30 | 0.40 | 0.50,
    "targetMinChars": 280,
    "targetMaxChars": 320,
    
    // ✅ Debug Metadata
    "__meta": {
      "baseChars": 1000,
      "keep": 0.30,
      "tol": 0.02
    }
  }
}
```

### Response Body

```json
{
  "ok": true,
  "data": {
    "summary": {
      "simple": {
        "narrative": "간단 서술형 요약...",
        "structured": "- 핵심\n- 요점",
        "mindmap": {
          "title": "간단 마인드맵",
          "nodes": [
            { "id": "n1", "label": "개념1" },
            { "id": "n2", "label": "개념2" }
          ],
          "edges": [
            { "from": "root", "to": "n1" }
          ]
        },
        "selfTest": {
          "passScore": 80,
          "questions": [
            { "q": "질문1?", "a": "답변1" }
          ]
        }
      },
      "standard": {
        "narrative": "표준 서술형 요약...",
        "structured": "...",
        "mindmap": { ... },
        "selfTest": { ... }
      },
      "detailed": {
        "narrative": "상세 서술형 요약...",
        "structured": "...",
        "mindmap": { ... },
        "selfTest": { ... }
      }
    },
    "meta": {
      "textLength": 1109,
      "version": "summary-engine-final-v1"
    }
  },
  "meta": {
    "requestId": "summary-1738123456789-abc123",
    "elapsedMs": 3245,
    "promptVersion": "summary-engine-final-v1",
    "cached": false,
    "mock": false,
    "level": "standard",
    "display": "narrative"
  }
}
```

---

## Alternative Simple Schema (권장)

더 간단하고 명확한 스키마로 **향후 마이그레이션 권장**:

### Request (Frontend → Backend)
```json
{
  "sourceText": "원문 텍스트 입력...",
  "summaryLevel": "brief" | "standard" | "detail",
  "displayMode": "narrative" | "structural" | "mindmap",
  "language": "ko"
}
```

### Response (Backend → Frontend)
```json
{
  "ok": true,
  "result": {
    "narrative": "서술형 요약 결과...",
    "structural": "- 핵심 포인트\n- 세부 내용",
    "mindmap": {
      "title": "마인드맵 제목",
      "nodes": [...],
      "edges": [...]
    }
  },
  "meta": {
    "sourceLength": 1109,
    "summaryLevel": "standard",
    "displayMode": "narrative",
    "language": "ko",
    "elapsedMs": 3245,
    "version": "v2.0"
  }
}
```

### 장점
1. **파라미터 명확성**: `sourceText`, `summaryLevel`, `displayMode`
2. **응답 단순화**: 선택한 level만 반환 (전체 3×4 대신)
3. **언어 지원**: `language` 파라미터로 다국어 확장 용이
4. **네이밍 일관성**: Frontend/Backend 동일한 용어 사용

---

## 파라미터 매핑

### Level (요약 깊이)
| Frontend | Backend (mode) | 설명 | 요약률 |
|----------|----------------|------|--------|
| `brief` | `simple` | 간단 요약 (핵심만) | 30% ±2% |
| `standard` | `standard` | 표준 요약 (핵심+맥락) | 40% ±2% |
| `detail` | `detailed` | 상세 요약 (개념+논리+예시) | 50% ±2% |

### Display (표현 방식)
| Frontend | Backend (viewType) | 설명 |
|----------|-------------------|------|
| `narrative` | `narrative` | 서술형 (자연어 문장) |
| `structural` | `structured` | 구조화형 (불릿 포인트) |
| `mindmap` | `mindmap` | 마인드맵 (노드+엣지) |

---

## Frontend Usage Example

### SummaryPipeline 호출
```javascript
// 1) 첫 분석 (standard × narrative)
await window.SummaryPipeline.runSummaryOnce()

// 내부 동작:
const options = {
  level: 'standard',        // brief/standard/detail
  display: 'narrative',     // narrative/structured/mindmap
  language: 'ko',
  userId: getUserIdSafe(),
  targetKeepRatio: 0.40,    // 40% 요약
  targetMinChars: 380,
  targetMaxChars: 420
}

// 2) 탭 변경 시 Lazy Generate
// User clicks "간단" tab
resultUI.setMode('simple')
// → SummaryPipeline 자동으로 brief::narrative 생성

// User clicks "마인드맵" tab
resultUI.setViewType('mindmap')
// → SummaryPipeline 자동으로 standard::mindmap 생성
```

---

## Backend Processing Flow

```
POST /api/engine
  ↓
kind === 'summary'
  ↓
Extract params:
  - userId = options.userId || IP
  - level = options.level || mode || 'standard'
  - display = options.display || viewType || 'narrative'
  ↓
Delegate to /api/matrix (전체 3×4 스키마 생성)
  ↓
Return response with meta.level, meta.display
```

---

## Caching Strategy

### Frontend Cache
```javascript
// SummaryPipeline.state.cache
cache = new Map()
cache.set('brief::narrative', normalized1)
cache.set('standard::narrative', normalized2)
cache.set('detail::narrative', normalized3)
// ... 최대 9개 조합
```

### Backend Cache (D1)
```sql
-- ai_cache 테이블
cache_key = sha256('gemini-2.0-flash|matrix|원문텍스트')
-- 전체 3×4 스키마를 JSON으로 저장
```

---

## Error Codes

| Code | Message | 해결 방법 |
|------|---------|----------|
| `INVALID_ENGINE_KIND` | kind는 "summary", "concept", "exam" 중 하나 | kind 검증 |
| `INVALID_REQUEST` | text 필드 필요 | text 전달 확인 |
| `RATE_LIMIT` | 분당 요청 한도 초과 | Retry-After 헤더 확인 |
| `GEMINI_RATE_LIMIT` | Gemini API 한도 초과 | 60초 대기 |
| `MATRIX_NULL` | 분석 결과가 null | 재시도 또는 에러 리포트 |
| `EMPTY_TEXT` | 입력 텍스트가 비어있음 | 텍스트 입력 확인 |

---

## Performance Metrics

### Lazy Generate 효과
| 시나리오 | API 호출 | 응답 시간 | 메모리 |
|---------|---------|----------|--------|
| 첫 분석 (v1 전체 생성) | 9회 | ~27초 | 9개 캐시 |
| 첫 분석 (v2 Lazy) | 1회 | ~3초 | 1개 캐시 |
| 탭 변경 (캐시 히트) | 0회 | ~0.01초 | 유지 |
| 탭 변경 (캐시 미스) | 1회 | ~3초 | +1개 캐시 |

### 요약률 제어 효과
| Level | 입력 1000자 | 목표 요약률 | 목표 문자수 | 실제 범위 |
|-------|-----------|------------|-----------|----------|
| brief | 1000자 | 30% | 300자 | 280-320자 |
| standard | 1000자 | 40% | 400자 | 380-420자 |
| detail | 1000자 | 50% | 500자 | 480-520자 |

---

## Migration Guide

### v1 → v2 호환성
```javascript
// v1 (전체 생성)
await callMatrixAPI(text)  // ❌ Deprecated

// v2 (Lazy Generate)
await SummaryPipeline.runSummaryOnce()  // ✅ Recommended

// 호환성 유지
window.appState.matrixData = cached.data  // v1 구조와 동일
```

### Legacy Key 매핑
```javascript
// Backend 응답의 legacy key 지원
{
  summary: {
    simple: { ... },      // ✅ 표준
    brief: { ... },       // ✅ Alias for simple
    standard: { ... },    // ✅ 표준
    detailed: { ... },    // ✅ 표준
    technical: { ... }    // ✅ Alias for detailed
  }
}
```
