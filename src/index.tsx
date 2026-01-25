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
// API Route 1: POST /api/matrix
// ============================================
app.post('/api/matrix', async (c) => {
  try {
    const { text } = await c.req.json()

    if (!text || typeof text !== 'string') {
      return c.json({
        ok: false,
        error: {
          code: 'INVALID_REQUEST',
          message: 'text 필드가 필요합니다 (string)'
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
    const SYSTEM_PROMPT = `당신은 학습 자료 분석 전문가입니다.

주어진 텍스트를 분석하여 다음 JSON 형식으로 응답하세요:

{
  "summary": {
    "simple": "초등학생도 이해할 수 있는 1-2문장 요약",
    "detailed": "핵심 내용을 포함한 3-5문장 요약",
    "technical": "전문 용어를 사용한 정확한 요약"
  },
  "structure": {
    "mainTopic": "주제",
    "subTopics": ["하위주제1", "하위주제2", ...]
  },
  "pointMap": [
    {
      "id": "unique-id-1",
      "concept": "개념명",
      "definition": "정의",
      "importance": "high|medium|low",
      "relatedConcepts": ["관련개념1", "관련개념2"]
    }
  ]
}

반드시 유효한 JSON만 응답하세요. 설명이나 추가 텍스트 없이 JSON만 출력하세요.`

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
                text: `${SYSTEM_PROMPT}\n\n분석할 텍스트:\n${text}`
              }
            ]
          }
        ],
        generationConfig: {
          temperature: 0.7,
          maxOutputTokens: 2048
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
      // 마크다운 코드 블록 제거 (```json ... ```)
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

    return c.json({
      ok: true,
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

        <!-- View Container -->
        <div id="view-container" class="container mx-auto p-6">
            <!-- Views will be rendered here -->
        </div>

        <script src="/static/app.js"></script>
    </body>
    </html>
  `)
})

export default app
