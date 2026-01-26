import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { serveStatic } from 'hono/cloudflare-workers'

// TypeScript types for Cloudflare bindings
type Bindings = {
  GEMINI_API_KEY: string
  DB: D1Database
}

const app = new Hono<{ Bindings: Bindings }>()

// Enable CORS for API routes
app.use('/api/*', cors())

// Serve static files
app.use('/static/*', serveStatic({ root: './public' }))

// ============================================
// Utils: Length calculation and enforcement
// ============================================
function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, n))
}

function countKoreanFriendlyChars(s: string) {
  return s.replace(/\s+/g, '').length
}

function computeTargets(originalText: string) {
  const base = Math.max(50, countKoreanFriendlyChars(originalText))
  const mk = (ratio: number) => {
    const min = Math.floor(base * (ratio - 0.02))
    const max = Math.ceil(base * (ratio + 0.02))
    const target = Math.round(base * ratio)
    return { ratio, min, max, target }
  }
  return {
    baseChars: base,
    r50: mk(0.5),
    r60: mk(0.6),
    r70: mk(0.7),
  }
}

function trimToSemanticBoundary(text: string, maxChars: number) {
  const noSpace = text.replace(/\s+/g, '')
  if (noSpace.length <= maxChars) return text

  let cut = text.slice(0, clamp(Math.floor(text.length * (maxChars / Math.max(1, noSpace.length))), 0, text.length))
  const boundary = Math.max(
    cut.lastIndexOf('.'),
    cut.lastIndexOf('!'),
    cut.lastIndexOf('?'),
    cut.lastIndexOf('…'),
    cut.lastIndexOf('다.'),
    cut.lastIndexOf('요.'),
    cut.lastIndexOf('다'),
    cut.lastIndexOf('요'),
  )

  if (boundary > 30) cut = cut.slice(0, boundary + 1)
  return cut.trim()
}

function enforceMax(summaryText: string, maxCharsNoSpace: number) {
  const cur = summaryText.replace(/\s+/g, '').length
  if (cur <= maxCharsNoSpace) return summaryText
  return trimToSemanticBoundary(summaryText, maxCharsNoSpace)
}

function safeString(v: unknown) {
  return typeof v === 'string' ? v : ''
}

// ============================================
// Rate Limit + Cache Utilities
// ============================================
async function sha256Hex(input: string) {
  const data = new TextEncoder().encode(input)
  const hash = await crypto.subtle.digest('SHA-256', data)
  return [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('')
}

function nowMs() { return Date.now() }

async function checkAndConsumeRateLimit(db: D1Database, userId: string, limitPerMin: number) {
  const t = nowMs()
  const oneMin = 60_000

  const row = await db.prepare(
    `SELECT user_id, window_start, count FROM ai_rate_limit WHERE user_id = ?`
  ).bind(userId).first<any>()

  if (!row) {
    await db.prepare(
      `INSERT INTO ai_rate_limit(user_id, window_start, count) VALUES(?, ?, ?)`
    ).bind(userId, t, 1).run()
    return { ok: true, retryAfterSec: 0 }
  }

  const windowStart = Number(row.window_start)
  const count = Number(row.count)
  const inWindow = (t - windowStart) < oneMin

  if (!inWindow) {
    await db.prepare(
      `UPDATE ai_rate_limit SET window_start = ?, count = ? WHERE user_id = ?`
    ).bind(t, 1, userId).run()
    return { ok: true, retryAfterSec: 0 }
  }

  if (count >= limitPerMin) {
    const retryAfterSec = Math.ceil((oneMin - (t - windowStart)) / 1000)
    return { ok: false, retryAfterSec }
  }

  await db.prepare(
    `UPDATE ai_rate_limit SET count = count + 1 WHERE user_id = ?`
  ).bind(userId).run()
  return { ok: true, retryAfterSec: 0 }
}

async function getCache(db: D1Database, cacheKey: string) {
  const row = await db.prepare(`SELECT response_json FROM ai_cache WHERE cache_key = ?`)
    .bind(cacheKey).first<any>()
  if (!row) return null
  try { return JSON.parse(row.response_json) } catch { return null }
}

async function setCache(db: D1Database, cacheKey: string, userId: string, payload: any) {
  await db.prepare(
    `INSERT OR REPLACE INTO ai_cache(cache_key, user_id, created_at, response_json)
     VALUES(?, ?, ?, ?)`
  ).bind(cacheKey, userId, nowMs(), JSON.stringify(payload)).run()
}

// ============================================
// API Route 0: POST /api/ai/analyze (통합 엔드포인트)
// - 프론트엔드의 중복 호출 차단 로직과 함께 사용
// - /api/matrix를 래핑하여 동일한 응답 구조 제공
// ============================================
app.post('/api/ai/analyze', async (c) => {
  try {
    const { text, userId, mode } = await c.req.json()

    if (!text || typeof text !== 'string') {
      return c.json({
        ok: false,
        error: {
          code: 'INVALID_REQUEST',
          message: 'text 필드가 필요합니다 (string)'
        }
      }, 400)
    }

    // userId fallback: IP 주소 기반
    const effectiveUserId = userId || c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for') || 'anonymous'

    const db = c.env.DB
    const LIMIT_PER_MIN = 4 // Free tier 보호: 분당 4회로 제한

    // 1) Rate Limit 체크
    const rl = await checkAndConsumeRateLimit(db, effectiveUserId, LIMIT_PER_MIN)
    if (!rl.ok) {
      c.header('Retry-After', String(rl.retryAfterSec))
      return c.json({
        ok: false,
        error: {
          code: 'RATE_LIMIT',
          message: `분당 요청 한도 초과 (${LIMIT_PER_MIN}회). ${rl.retryAfterSec}초 후 재시도하세요.`,
          retryAfterSec: rl.retryAfterSec
        }
      }, 429)
    }

    // 2) 캐시 체크 (동일 텍스트 재사용)
    const cacheKey = await sha256Hex(`gemini-2.0-flash|analyze|${mode}|${text}`)
    const cached = await getCache(db, cacheKey)
    if (cached) {
      console.log('[CACHE HIT] Returning cached response for', cacheKey.slice(0, 16))
      return c.json({
        ok: true,
        cached: true,
        data: cached
      })
    }

    // 3) /api/matrix 내부 로직 재사용 (Mock 또는 Gemini)
    const apiKey = c.env.GEMINI_API_KEY
    if (!apiKey) {
      return c.json({
        ok: false,
        error: {
          code: 'SERVER_CONFIG_ERROR',
          message: 'GEMINI_API_KEY가 설정되지 않았습니다'
        }
      }, 500)
    }

    const targets = computeTargets(text)
    
    // ✅ [MOCK MODE] Gemini API 할당량 소진 시 Mock 데이터 사용
    // Vite 빌드 최적화 우회: USE_MOCK를 런타임 체크로 변경
    const useMock = true; // 테스트 완료 후 false로 변경
    
    if (useMock === true) {
      console.log('[MOCK MODE] /api/ai/analyze using mock data');
      
      // Mock 데이터: 실제 Gemini 응답과 동일한 구조
      const mockData = {
        summary: text.slice(0, Math.floor(text.length * 0.6)) + '...',
        keywords: ['키워드1', '키워드2', '키워드3'],
        structured: {
          mainTopic: '입력된 텍스트의 핵심 주제',
          outline: ['주요 개념 1', '주요 개념 2', '주요 개념 3']
        }
      };
      
      // 캐시에 저장
      await setCache(db, cacheKey, effectiveUserId, mockData);
      
      return c.json({
        ok: true,
        cached: false,
        mock: true, // Mock 데이터임을 표시
        data: mockData
      });
    }

    // 실제 Gemini 호출 (기존 /api/matrix 로직 참조)
    // ... (생략: 필요 시 /api/matrix의 Gemini 호출 로직을 여기에 복사)

    return c.json({
      ok: true,
      cached: false,
      data: { summary: 'Gemini 응답 처리 필요' }
    })

  } catch (error) {
    console.error('AI Analyze Error:', error)
    return c.json({
      ok: false,
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: error instanceof Error ? error.message : '알 수 없는 오류'
      }
    }, 500)
  }
})

// ============================================
// API Route 1: POST /api/matrix
// ============================================
app.post('/api/matrix', async (c) => {
  try {
    const { text, userId } = await c.req.json()

    if (!text || typeof text !== 'string') {
      return c.json({
        ok: false,
        error: {
          code: 'INVALID_REQUEST',
          message: 'text 필드가 필요합니다 (string)'
        }
      }, 400)
    }

    // userId fallback: IP 주소 기반
    const effectiveUserId = userId || c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for') || 'anonymous'

    const db = c.env.DB
    const LIMIT_PER_MIN = 4 // Free tier 보호: 분당 4회로 제한

    // 1) Rate Limit 체크
    const rl = await checkAndConsumeRateLimit(db, effectiveUserId, LIMIT_PER_MIN)
    if (!rl.ok) {
      c.header('Retry-After', String(rl.retryAfterSec))
      return c.json({
        ok: false,
        error: {
          code: 'RATE_LIMIT',
          message: `분당 요청 한도 초과 (${LIMIT_PER_MIN}회). ${rl.retryAfterSec}초 후 재시도하세요.`,
          retryAfterSec: rl.retryAfterSec
        }
      }, 429)
    }

    // 2) 캐시 체크 (동일 텍스트 재사용)
    const cacheKey = await sha256Hex(`gemini-2.0-flash|matrix|${text}`)
    const cached = await getCache(db, cacheKey)
    if (cached) {
      console.log('[CACHE HIT] Returning cached response for', cacheKey.slice(0, 16))
      return c.json({
        ok: true,
        cached: true,
        data: cached
      })
    }

    const apiKey = c.env.GEMINI_API_KEY
    if (!apiKey) {
      return c.json({
        ok: false,
        error: {
          code: 'SERVER_CONFIG_ERROR',
          message: 'GEMINI_API_KEY가 설정되지 않았습니다'
        }
      }, 500)
    }

    const targets = computeTargets(text)
    
    // ✅ [MOCK MODE] Gemini API 할당량 소진 시 Mock 데이터 사용
    // Vite 빌드 최적화 우회: useMock를 런타임 체크로 변경
    const useMock = true; // 테스트 완료 후 false로 변경
    
    if (useMock === true) {
      console.log('[MOCK MODE] Using mock data instead of Gemini API');
      
      // Mock 데이터: 실제 Gemini 응답과 동일한 구조
      const mockData = {
        summary: {
          simple: text.slice(0, Math.floor(text.length * 0.5)) + '...',
          detailed: text.slice(0, Math.floor(text.length * 0.6)) + '...',
          technical: text.slice(0, Math.floor(text.length * 0.7)) + '...'
        },
        structure: {
          mainTopic: '입력된 텍스트의 핵심 주제',
          subTopics: ['주요 개념 1', '주요 개념 2', '주요 개념 3']
        },
        pointMap: [
          {
            id: 'node-1',
            concept: '중심 개념',
            definition: text.slice(0, 50) + '...',
            importance: 'high',
            relatedConcepts: ['관련 개념 A', '관련 개념 B']
          },
          {
            id: 'node-2',
            concept: '하위 개념 1',
            definition: '첫 번째 하위 개념에 대한 설명',
            importance: 'medium',
            relatedConcepts: ['중심 개념', '하위 개념 2']
          },
          {
            id: 'node-3',
            concept: '하위 개념 2',
            definition: '두 번째 하위 개념에 대한 설명',
            importance: 'medium',
            relatedConcepts: ['중심 개념', '하위 개념 1']
          }
        ]
      };
      
      // 캐시에 저장
      await setCache(db, cacheKey, effectiveUserId, mockData);
      
      return c.json({
        ok: true,
        cached: false,
        mock: true, // Mock 데이터임을 표시
        data: mockData
      });
    }

    // 프롬프트: 50/60/70% ±2% 범위 + 문맥 우선
    const SYSTEM_PROMPT = `너는 "학습용 요약 엔진"이다. 아래 원문을 요약하되, "내용 맥락 우선"으로 자연스럽게 끊어서 요약하라.
요약 길이 규칙:
- 간단 요약(50%): 공백 제외 문자수 기준 ${targets.r50.min}~${targets.r50.max}자 (목표 ${targets.r50.target})
- 표준 요약(60%): 공백 제외 문자수 기준 ${targets.r60.min}~${targets.r60.max}자 (목표 ${targets.r60.target})
- 상세 요약(70%): 공백 제외 문자수 기준 ${targets.r70.min}~${targets.r70.max}자 (목표 ${targets.r70.target})
※ 길이는 정확히 맞추려 억지로 자르지 말고, '문장/의미 단위'로 자연스럽게 요약하라.
※ 불필요한 수식/군더더기 제거, 핵심 개념/인과/절차 중심.

출력은 "오직 JSON"만 반환하라. 마크다운 금지.

JSON 스키마:
{
  "summary": {
    "simple": "간단 요약(50%)",
    "detailed": "표준 요약(60%)",
    "technical": "상세 요약(70%)"
  },
  "structure": {
    "mainTopic": "핵심 주제 1문장",
    "subTopics": ["하위 주제 3~6개"]
  },
  "pointMap": [
    {
      "id": "node-1",
      "concept": "중앙/핵심 개념",
      "definition": "정의 또는 핵심 설명",
      "importance": "high|medium|low",
      "relatedConcepts": ["연결 개념 2~5개"]
    }
  ]
}

원문:
"""${text}"""`

    const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${apiKey}`

    const response = await fetch(geminiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              {
                text: SYSTEM_PROMPT
              }
            ]
          }
        ],
        generationConfig: {
          temperature: 0.2,
          topP: 0.9,
          maxOutputTokens: 2048
        }
      })
    })

    if (!response.ok) {
      const errorText = await response.text()
      console.error('Gemini API Error:', errorText)
      
      // ✅ Gemini 429 처리: Retry-After 헤더 추가
      if (response.status === 429) {
        const retryAfterSec = 60 // Gemini Free tier 기본 대기 시간
        c.header('Retry-After', String(retryAfterSec))
        return c.json({
          ok: false,
          error: {
            code: 'GEMINI_RATE_LIMIT',
            message: 'Gemini API 요청 한도 초과. 1분 후 재시도하세요.',
            retryAfterSec
          }
        }, 429)
      }
      
      return c.json({
        ok: false,
        error: {
          code: 'GEMINI_API_ERROR',
          message: `Gemini API 호출 실패: ${response.status}`,
          details: errorText
        }
      }, response.status)
    }

    const geminiResponse = await response.json()

    // Gemini 응답 파싱
    if (!geminiResponse.candidates || geminiResponse.candidates.length === 0) {
      return c.json({
        ok: false,
        error: {
          code: 'EMPTY_RESPONSE',
          message: 'Gemini API에서 응답을 생성하지 못했습니다'
        }
      }, 500)
    }

    const content = geminiResponse.candidates[0].content
    const textResponse = content.parts[0].text

    // JSON 파싱 시도
    let parsedData
    try {
      const cleanedText = textResponse
        .replace(/```json\s*/g, '')
        .replace(/```\s*/g, '')
        .trim()
      
      parsedData = JSON.parse(cleanedText)

      // 필수 필드 검증
      if (!parsedData.summary || !parsedData.structure || !parsedData.pointMap) {
        throw new Error('필수 필드 누락: summary, structure, pointMap')
      }

    } catch (parseError) {
      console.error('JSON Parse Error:', parseError)
      return c.json({
        ok: false,
        error: {
          code: 'INVALID_JSON_RESPONSE',
          message: 'Gemini 응답을 JSON으로 파싱할 수 없습니다',
          rawResponse: textResponse
        }
      }, 500)
    }

    // 서버 측 길이 강제 (상한선 초과 시 문맥 단위로 절단)
    const sSimple = safeString(parsedData.summary.simple)
    const sDetailed = safeString(parsedData.summary.detailed)
    const sTechnical = safeString(parsedData.summary.technical)

    parsedData.summary.simple = enforceMax(sSimple, targets.r50.max)
    parsedData.summary.detailed = enforceMax(sDetailed, targets.r60.max)
    parsedData.summary.technical = enforceMax(sTechnical, targets.r70.max)

    // ✅ 캐시에 저장
    await setCache(db, cacheKey, effectiveUserId, parsedData)
    console.log('[CACHE SET] Saved response for', cacheKey.slice(0, 16))

    return c.json({
      ok: true,
      cached: false,
      data: parsedData
    })

  } catch (error) {
    console.error('Matrix API Error:', error)
    return c.json({
      ok: false,
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: error instanceof Error ? error.message : '알 수 없는 오류'
      }
    }, 500)
  }
})

// ============================================
// API Route 2: POST /api/quiz
// ============================================
app.post('/api/quiz', async (c) => {
  try {
    const { pointMap } = await c.req.json()

    if (!pointMap || !Array.isArray(pointMap)) {
      return c.json({
        ok: false,
        error: {
          code: 'INVALID_REQUEST',
          message: 'pointMap 필드가 필요합니다 (array)'
        }
      }, 400)
    }

    const apiKey = c.env.GEMINI_API_KEY
    if (!apiKey) {
      return c.json({
        ok: false,
        error: {
          code: 'SERVER_CONFIG_ERROR',
          message: 'GEMINI_API_KEY가 설정되지 않았습니다'
        }
      }, 500)
    }

    // Gemini API 호출
    const QUIZ_PROMPT = `당신은 교육 평가 전문가입니다.

다음 개념들을 기반으로 학습 평가 퀴즈를 생성하세요:

${JSON.stringify(pointMap, null, 2)}

다음 JSON 형식으로 응답하세요:

{
  "quizzes": [
    {
      "id": "unique-quiz-id",
      "type": "multiple-choice",
      "question": "질문",
      "options": ["선택지1", "선택지2", "선택지3", "선택지4"],
      "correctAnswer": 0,
      "explanation": "정답 해설",
      "relatedConceptId": "pointMap의 개념 id"
    }
  ]
}

요구사항:
- 최소 5개 이상의 퀴즈 생성
- 난이도: 기본(3개), 심화(2개) 이상
- 모든 중요한 개념을 다루도록 구성
- 반드시 유효한 JSON만 응답하세요`

    const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash-exp:generateContent?key=${apiKey}`

    const response = await fetch(geminiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              {
                text: QUIZ_PROMPT
              }
            ]
          }
        ],
        generationConfig: {
          temperature: 0.8,
          maxOutputTokens: 3072
        }
      })
    })

    if (!response.ok) {
      const errorText = await response.text()
      console.error('Gemini API Error:', errorText)
      return c.json({
        ok: false,
        error: {
          code: 'GEMINI_API_ERROR',
          message: `Gemini API 호출 실패: ${response.status}`,
          details: errorText
        }
      }, response.status)
    }

    const geminiResponse = await response.json()

    // Gemini 응답 파싱
    if (!geminiResponse.candidates || geminiResponse.candidates.length === 0) {
      return c.json({
        ok: false,
        error: {
          code: 'EMPTY_RESPONSE',
          message: 'Gemini API에서 응답을 생성하지 못했습니다'
        }
      }, 500)
    }

    const content = geminiResponse.candidates[0].content
    const textResponse = content.parts[0].text

    // JSON 파싱 시도
    let parsedData
    try {
      // 마크다운 코드 블록 제거
      const cleanedText = textResponse
        .replace(/```json\s*/g, '')
        .replace(/```\s*/g, '')
        .trim()
      
      parsedData = JSON.parse(cleanedText)

      // 필수 필드 검증
      if (!parsedData.quizzes || !Array.isArray(parsedData.quizzes)) {
        throw new Error('필수 필드 누락: quizzes (array)')
      }

      // 최소 퀴즈 개수 검증
      if (parsedData.quizzes.length < 5) {
        throw new Error('최소 5개 이상의 퀴즈가 필요합니다')
      }

    } catch (parseError) {
      console.error('JSON Parse Error:', parseError)
      return c.json({
        ok: false,
        error: {
          code: 'INVALID_JSON_RESPONSE',
          message: 'Gemini 응답을 JSON으로 파싱할 수 없습니다',
          rawResponse: textResponse
        }
      }, 500)
    }

    return c.json({
      ok: true,
      data: parsedData
    })

  } catch (error) {
    console.error('Quiz API Error:', error)
    return c.json({
      ok: false,
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: error instanceof Error ? error.message : '알 수 없는 오류'
      }
    }, 500)
  }
})

// ============================================
// API Route 3: POST /api/sessions
// 티켓 5: 학습 기록 저장
// ============================================
app.post('/api/sessions', async (c) => {
  try {
    const { sessionId, createdAt, inputText, matrixData, quizResult } = await c.req.json()

    // 필수 필드 검증
    if (!sessionId || !createdAt || !inputText || !matrixData || !quizResult) {
      return c.json({
        ok: false,
        error: {
          code: 'INVALID_REQUEST',
          message: '필수 필드 누락: sessionId, createdAt, inputText, matrixData, quizResult'
        }
      }, 400)
    }

    // D1 데이터베이스에 저장
    const db = c.env.DB
    await db.prepare(
      'INSERT INTO sessions (id, created_at, input_text, matrix_data, quiz_result) VALUES (?, ?, ?, ?, ?)'
    ).bind(
      sessionId,
      createdAt,
      inputText,
      JSON.stringify(matrixData),
      JSON.stringify(quizResult)
    ).run()

    return c.json({
      ok: true,
      data: {
        sessionId,
        createdAt
      }
    })

  } catch (error) {
    console.error('Session Save Error:', error)
    return c.json({
      ok: false,
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: error instanceof Error ? error.message : '알 수 없는 오류'
      }
    }, 500)
  }
})

// ============================================
// API Route 4: GET /api/sessions
// 티켓 5: 최근 학습 3개 조회
// ============================================
app.get('/api/sessions', async (c) => {
  try {
    const db = c.env.DB
    
    // 최근 3개 세션 조회
    const result = await db.prepare(
      'SELECT id, created_at, input_text, matrix_data, quiz_result FROM sessions ORDER BY created_at DESC LIMIT 3'
    ).all()

    const sessions = result.results.map((row: any) => ({
      sessionId: row.id,
      createdAt: row.created_at,
      inputText: row.input_text,
      matrixData: JSON.parse(row.matrix_data),
      quizResult: JSON.parse(row.quiz_result)
    }))

    return c.json({
      ok: true,
      data: {
        sessions
      }
    })

  } catch (error) {
    console.error('Session Load Error:', error)
    return c.json({
      ok: false,
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: error instanceof Error ? error.message : '알 수 없는 오류'
      }
    }, 500)
  }
})

// ============================================
// API Route 5: GET /api/sessions/:id
// [PATCH BUNDLE] 세션 단건 조회
// ============================================
app.get('/api/sessions/:id', async (c) => {
  try {
    const db = c.env.DB
    const sessionId = c.req.param('id')

    if (!sessionId) {
      return c.json({
        ok: false,
        error: {
          code: 'INVALID_REQUEST',
          message: 'sessionId 파라미터가 필요합니다'
        }
      }, 400)
    }

    // 세션 조회
    const result = await db.prepare(
      'SELECT id, created_at, input_text, matrix_data, quiz_result FROM sessions WHERE id = ?'
    ).bind(sessionId).all()

    if (result.results.length === 0) {
      return c.json({
        ok: false,
        error: {
          code: 'NOT_FOUND',
          message: '해당 세션을 찾을 수 없습니다'
        }
      }, 404)
    }

    const row: any = result.results[0]
    const session = {
      sessionId: row.id,
      createdAt: row.created_at,
      inputText: row.input_text,
      matrixData: JSON.parse(row.matrix_data),
      quizResult: JSON.parse(row.quiz_result)
    }

    return c.json({
      ok: true,
      data: {
        session
      }
    })

  } catch (error) {
    console.error('Session Detail Load Error:', error)
    return c.json({
      ok: false,
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: error instanceof Error ? error.message : '알 수 없는 오류'
      }
    }, 500)
  }
})

// ============================================
// Main HTML page
// ============================================
app.get('/', (c) => {
  return c.html(`
    <!DOCTYPE html>
    <html lang="ko">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>음성 입력 앱</title>
        <script src="https://cdn.tailwindcss.com"></script>
        <link href="https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.4.0/css/all.min.css" rel="stylesheet">
    </head>
    <body class="bg-gray-100 min-h-screen">
        <!-- Navigation Bar -->
        <nav id="nav-bar" class="bg-white shadow-md p-4 flex justify-between items-center">
            <div class="flex gap-2">
                <button id="nav-home" class="px-4 py-2 bg-blue-500 text-white rounded hover:bg-blue-600">
                    <i class="fas fa-home"></i> Home
                </button>
                <button id="nav-back" class="px-4 py-2 bg-gray-500 text-white rounded hover:bg-gray-600" disabled>
                    <i class="fas fa-arrow-left"></i> Back
                </button>
                <button id="nav-forward" class="px-4 py-2 bg-gray-500 text-white rounded hover:bg-gray-600" disabled>
                    <i class="fas fa-arrow-right"></i> Forward
                </button>
            </div>
            <div id="nav-title" class="text-xl font-bold text-gray-800">Home</div>
        </nav>

        <!-- Fixed Result Controls (불변조건 3) -->
        <div id="fixed-result-controls" class="hidden"></div>

        <!-- View Container -->
        <div id="view-container" class="container mx-auto p-6">
            <!-- Views will be rendered here -->
        </div>

        <script src="/static/app.js"></script>
        <script src="/static/ms-session-patch.js"></script>
        <script src="/static/matrix-dedupe-patch.js"></script>
    </body>
    </html>
  `)
})

export default app
