import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { serveStatic } from 'hono/cloudflare-workers'
import type { EngineKind, EngineRequest, EngineResponse, SummaryEngineData } from './types'

// TypeScript types for Cloudflare bindings
type Bindings = {
  GEMINI_API_KEY: string
  USE_MOCK?: string // "true" | "false" - 런타임 Mock 제어
  DB: D1Database
}

const app = new Hono<{ Bindings: Bindings }>()

// Enable CORS for API routes
app.use('/api/*', cors())

// Serve static files
app.use('/static/*', serveStatic({ root: './public' }))

// ============================================
// ONE-BLOCK PATCH: SUMMARY ENGINE FINAL - Type Definitions
// ============================================
type SummaryPack = {
  narrative: string
  structured: string
  mindmap: { title: string; nodes: { id: string; label: string }[]; edges: { from: string; to: string }[] }
  selfTest: { passScore: number; questions: { q: string; a: string }[] }
}
type MatrixNormalized = {
  summary: { simple: SummaryPack; standard: SummaryPack; detailed: SummaryPack }
  meta: { textLength: number; version: string }
}

// ============================================
// Utils: Normalize Matrix Response
// ============================================
function safeStr(v: any, fallback = '') {
  return typeof v === 'string' ? v : fallback
}
function safeArr<T>(v: any, fallback: T[] = []) {
  return Array.isArray(v) ? v : fallback
}
function defaultMindmap(title: string): SummaryPack['mindmap'] {
  return {
    title,
    nodes: [{ id: 'core', label: title || '핵심' }],
    edges: []
  }
}
function defaultSelfTest(): SummaryPack['selfTest'] {
  return { passScore: 80, questions: [] }
}
function packFallback(title: string, baseText: string): SummaryPack {
  // 최소한 "빈칸"으로 내려가지 않게 보정
  return {
    narrative: baseText ? baseText.slice(0, 600) : '',
    structured: baseText ? `- 핵심: ${baseText.slice(0, 120)}\n- 포인트: \n- 예시: \n- 정리: ` : '',
    mindmap: defaultMindmap(title),
    selfTest: defaultSelfTest()
  }
}
function normalizeMatrix(raw: any, originalText: string): MatrixNormalized {
  const title = '학습 내용'
  const base = packFallback(title, originalText)

  const getPack = (obj: any): SummaryPack => {
    const p = obj || {}
    const mm = p.mindmap || {}
    const st = p.selfTest || {}

    return {
      narrative: safeStr(p.narrative, base.narrative),
      structured: safeStr(p.structured, base.structured),
      mindmap: {
        title: safeStr(mm.title, base.mindmap.title),
        nodes: safeArr(mm.nodes, base.mindmap.nodes),
        edges: safeArr(mm.edges, base.mindmap.edges)
      },
      selfTest: {
        passScore: typeof st.passScore === 'number' ? st.passScore : 80,
        questions: safeArr(st.questions, [])
      }
    }
  }

  const summary = raw?.summary || {}
  const out: MatrixNormalized = {
    summary: {
      simple: getPack(summary.simple),
      standard: getPack(summary.standard ?? summary.detailed), // legacy 호환
      detailed: getPack(summary.detailed ?? summary.technical) // legacy 호환
    },
    meta: { textLength: (originalText || '').length, version: 'summary-engine-final-v1' }
  }

  // ✅ 혹시라도 문자열이 너무 짧으면(=모델이 비웠음) 최소 보정
  ;(['simple', 'standard', 'detailed'] as const).forEach((k) => {
    const p = out.summary[k]
    if (!p.narrative || p.narrative.trim().length < 20) p.narrative = base.narrative
    if (!p.structured || p.structured.trim().length < 20) p.structured = base.structured
    if (!p.mindmap?.nodes?.length) p.mindmap = base.mindmap

    // ✅ 최소 개수 보장: mindmap 5노드, 4에지
    if (p.mindmap.nodes.length < 5) {
      const needed = 5 - p.mindmap.nodes.length
      for (let i = 0; i < needed; i++) {
        p.mindmap.nodes.push({ id: `auto${i + 1}`, label: `포인트 ${i + 1}` })
      }
    }
    if (p.mindmap.edges.length < 4) {
      const needed = 4 - p.mindmap.edges.length
      for (let i = 0; i < needed; i++) {
        const from = i === 0 ? 'root' : p.mindmap.nodes[i % p.mindmap.nodes.length].id
        const to = p.mindmap.nodes[(i + 1) % p.mindmap.nodes.length].id
        p.mindmap.edges.push({ from, to })
      }
    }

    // ✅ 최소 개수 보장: selfTest 5문항
    if (!p.selfTest) p.selfTest = base.selfTest
    if (p.selfTest.questions.length < 5) {
      const needed = 5 - p.selfTest.questions.length
      for (let i = 0; i < needed; i++) {
        p.selfTest.questions.push({ q: `질문 ${i + 1}?`, a: `답 ${i + 1}` })
      }
    }
  })

  return out
}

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

// ✅ 런타임 Mock 플래그 (Vite dead-code 제거 회피 + 배포환경 제어)
function isMockEnabled(c: any) {
  return String(c.env.USE_MOCK || 'false').toLowerCase() === 'true'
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

    // ✅ [PROXY-ONLY] analyze는 matrix로 "완전 위임" (이중 레이트리밋 제거)
    // Rate Limit/Cache는 /api/matrix에서만 체크 → 1회 호출 = 1회 차감
    // 프론트는 /api/matrix 직접 호출 권장 (analyze는 호환성 유지용)
    const req = new Request(new URL('/api/matrix', c.req.url).toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, userId: effectiveUserId })
    })
    return await app.fetch(req, c.env, c.executionCtx)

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
// API Route: POST /api/engine (통합 엔진 시스템)
// ============================================
app.post('/api/engine', async (c) => {
  try {
    const body: Partial<EngineRequest> = await c.req.json()
    const { kind, text, mode, viewType, options } = body

    // 1) 입력 검증
    if (!kind || !['summary', 'concept', 'exam'].includes(kind)) {
      return c.json<EngineResponse>({
        ok: false,
        error: {
          code: 'INVALID_ENGINE_KIND',
          message: 'kind는 "summary", "concept", "exam" 중 하나여야 합니다'
        }
      }, 400)
    }

    if (!text || typeof text !== 'string') {
      return c.json<EngineResponse>({
        ok: false,
        error: {
          code: 'INVALID_REQUEST',
          message: 'text 필드가 필요합니다 (string)'
        }
      }, 400)
    }

    // 2) 엔진별 분기
    const startTime = Date.now()
    const requestId = `${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`

    if (kind === 'summary') {
      // ✅ summary 엔진: 기존 /api/matrix 로직 재사용
      const userId = options?.userId || c.req.header('cf-connecting-ip') || 'anonymous'
      const level = options?.level || mode || 'standard' // level 우선, 없으면 mode, 최종 fallback 'standard'
      const display = options?.display || viewType || 'narrative' // display 우선, 없으면 viewType
      
      console.log('[/api/engine] Summary request:', {
        userId,
        level,
        display,
        textLength: text.length
      })
      
      const req = new Request(new URL('/api/matrix', c.req.url).toString(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, userId })
      })
      const matrixRes = await app.fetch(req, c.env, c.executionCtx)
      const matrixData = await matrixRes.json() as any

      if (!matrixData.ok) {
        return c.json<EngineResponse>({
          ok: false,
          error: matrixData.error,
          meta: {
            requestId,
            elapsedMs: Date.now() - startTime,
            promptVersion: 'summary-engine-final-v1',
            level,
            display
          }
        }, matrixRes.status)
      }

      return c.json<EngineResponse>({
        ok: true,
        data: matrixData.data,
        meta: {
          requestId,
          elapsedMs: Date.now() - startTime,
          promptVersion: 'summary-engine-final-v1',
          cached: matrixData.cached,
          mock: matrixData.mock,
          level,
          display
        }
      })
    }

    if (kind === 'concept') {
      // ✅ concept 엔진: 개념 추출 (추후 구현)
      return c.json<EngineResponse>({
        ok: false,
        error: {
          code: 'NOT_IMPLEMENTED',
          message: 'concept 엔진은 아직 구현되지 않았습니다'
        },
        meta: {
          requestId,
          elapsedMs: Date.now() - startTime
        }
      }, 501)
    }

    if (kind === 'exam') {
      // ✅ exam 엔진: 시험 문제 생성 (추후 구현)
      return c.json<EngineResponse>({
        ok: false,
        error: {
          code: 'NOT_IMPLEMENTED',
          message: 'exam 엔진은 아직 구현되지 않았습니다'
        },
        meta: {
          requestId,
          elapsedMs: Date.now() - startTime
        }
      }, 501)
    }

    // Fallback (도달 불가)
    return c.json<EngineResponse>({
      ok: false,
      error: {
        code: 'UNKNOWN_ENGINE',
        message: '알 수 없는 엔진 타입입니다'
      }
    }, 500)

  } catch (error) {
    console.error('Engine API Error:', error)
    return c.json<EngineResponse>({
      ok: false,
      error: {
        code: 'INTERNAL_ERROR',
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
    
    /* ============================
       ✅ [원블록] 서버 요약 엔진 통째 교체 - 1회 호출로 3레벨×3표현 완전 생성
       목표:
       - brief(30% 남김), standard(40% 남김), detail(50% 남김) ±2%
       - 각 레벨마다 narrative/structured/mindmap 전부 채움
       - "글자수 자르기" 금지, 의미 요약만 허용
       - API 재호출 없이 프론트가 모든 조합을 렌더링 가능
       ============================ */
    
    // ✅ ONE-BLOCK PATCH: 헬퍼 함수들
    function targetRangeByLevel(original: string, level: 'brief' | 'standard' | 'detail') {
      const base = Math.max(50, countKoreanFriendlyChars(original));
      const keep = level === 'brief' ? 0.30 : level === 'standard' ? 0.40 : 0.50;
      const min = Math.floor(base * (keep - 0.02));
      const max = Math.ceil(base * (keep + 0.02));
      return { base, keep, min: Math.max(30, min), max: Math.max(40, max) };
    }

    function buildSystemPrompt(): string {
      return [
        `당신은 학습 콘텐츠를 '시험/이해/기억'에 최적화해 요약하는 전문가입니다.`,
        `절대 규칙:`,
        `- 글자수 맞추려고 문장을 '중간에서 자르기' 금지.`,
        `- 의미 단위로 재서술하여 요약할 것.`,
        `- 결과는 반드시 JSON 하나로만 출력(코드블록/설명문 금지).`,
        `- 'structured'는 참고서처럼 위계를 분명히: 대단원→중단원→소단원.`,
        `- 'glossary'는 반드시 "용어: 정의" 형식으로 8~20개.`,
        `- 'mindmap'은 nodes/edges를 제공: 주장-근거-세부 관계가 드러나게.`,
      ].join('\n');
    }

    function buildUserPrompt(originalText: string): string {
      const brief = targetRangeByLevel(originalText, 'brief');
      const standard = targetRangeByLevel(originalText, 'standard');
      const detail = targetRangeByLevel(originalText, 'detail');

      return [
        `아래 원문을 3단계(brief/standard/detail)×3표현(summary/structure/mindmap)으로 생성하세요.`,
        ``,
        `압축 규칙(공백 제외 글자수 기준, 허용오차 ±2%):`,
        `- brief: ${brief.min}~${brief.max} 글자(원문 대비 약 30% 남김)`,
        `- standard: ${standard.min}~${standard.max} 글자(원문 대비 약 40% 남김)`,
        `- detail: ${detail.min}~${detail.max} 글자(원문 대비 약 50% 남김)`,
        ``,
        `출력 JSON 스키마(반드시 이 키를 모두 채울 것):`,
        `{`,
        `  "levels": {`,
        `    "brief": {`,
        `      "narrative": { "text": "..." },`,
        `      "structured": { "outline": [...], "glossary": ["용어: 정의", ...] },`,
        `      "mindmap": { "center": "핵심주제", "nodes": [{"id":"n1","label":"..."},...], "edges": [{"from":"n1","to":"n2","label":"근거/세부/원인/결과"},...] }`,
        `    },`,
        `    "standard": { ... 동일 ... },`,
        `    "detail": { ... 동일 ... }`,
        `  }`,
        `}`,
        ``,
        `structured.outline 형식(예시):`,
        `[`,
        `  {"title":"대주제", "items":[`,
        `    {"title":"중주제", "items":[ "소주제: 핵심요지", "소주제: 핵심요지" ]}`,
        `  ]}`,
        `]`,
        ``,
        `원문:`,
        originalText
      ].join('\n');
    }

    function validateLevelsPayload(payload: any): boolean {
      const levels: ('brief' | 'standard' | 'detail')[] = ['brief', 'standard', 'detail'];
      for (const lv of levels) {
        const block = payload?.levels?.[lv];
        if (!block?.narrative?.text) return false;
        if (!Array.isArray(block?.structured?.outline)) return false;
        if (!Array.isArray(block?.structured?.glossary) || block.structured.glossary.length < 3) return false;
        if (!block?.mindmap?.center) return false;
        if (!Array.isArray(block?.mindmap?.nodes) || block.mindmap.nodes.length < 3) return false;
        if (!Array.isArray(block?.mindmap?.edges)) return false;
      }
      return true;
    }

    function enforceLengthHint(original: string, textContent: string, level: 'brief' | 'standard' | 'detail') {
      const { min, max } = targetRangeByLevel(original, level);
      const n = countKoreanFriendlyChars(textContent);
      return { ok: n >= min && n <= max, n, min, max };
    }

    // ✅ 프롬프트 생성
    const systemPrompt = buildSystemPrompt();
    const userPrompt = buildUserPrompt(text);
    
    // ✅ [MOCK MODE] Gemini API 할당량 소진 시 Mock 데이터 사용
    // 런타임 환경변수로 제어: USE_MOCK=true/false
    if (isMockEnabled(c)) {
      console.log('[MOCK MODE] Using mock data instead of Gemini API');
      
      // ✅ PATCH A: Mock 데이터도 3-level × 4-mode 스키마로 통일
      const mockData = {
        summary: {
          simple: {
            narrative: text.slice(0, 100) + '...',
            structured: '- 핵심 요약\n- 주요 포인트',
            mindmap: { title: '간단 마인드맵', nodes: [{ id: 'n1', label: '핵심' }], edges: [] },
            selfTest: { passScore: 80, questions: [{ q: '질문1?', a: '답1' }] }
          },
          standard: {
            narrative: text.slice(0, 200) + '...',
            structured: '- 핵심 요약\n- 주요 포인트\n- 근거',
            mindmap: { title: '표준 마인드맵', nodes: [{ id: 'n1', label: '핵심' }], edges: [] },
            selfTest: { passScore: 80, questions: [{ q: '질문1?', a: '답1' }] }
          },
          detailed: {
            narrative: text.slice(0, 300) + '...',
            structured: '- 개념\n- 논리\n- 예시\n- 정리',
            mindmap: { title: '상세 마인드맵', nodes: [{ id: 'n1', label: '핵심' }], edges: [] },
            selfTest: { passScore: 80, questions: [{ q: '질문1?', a: '답1' }] }
          }
        }
      };
      
      const normalized = normalizeMatrix(mockData, text);
      await setCache(db, cacheKey, effectiveUserId, normalized);
      
      return c.json({
        ok: true,
        cached: false,
        mock: true,
        data: normalized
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
            role: 'user',
            parts: [
              { text: systemPrompt + '\n\n' + userPrompt }
            ]
          }
        ],
        generationConfig: {
          temperature: 0.2,
          topP: 0.9,
          maxOutputTokens: 8192  // ✅ 3×3 스키마 전체 생성 위해 증가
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
    let validationPassed = false
    
    try {
      const cleanedText = textResponse
        .replace(/```json\s*/g, '')
        .replace(/```\s*/g, '')
        .trim()
      
      parsedData = JSON.parse(cleanedText)
      
      // ✅ ONE-BLOCK PATCH: 스키마 검증
      validationPassed = validateLevelsPayload(parsedData)
      
      if (!validationPassed) {
        console.log('[SCHEMA-VALIDATION] First attempt failed, retrying...')
        
        // 1회 재시도
        const retryPrompt = `JSON이 깨졌거나 스키마가 누락되었습니다. 오직 JSON 하나로, 모든 키를 채워서 다시 출력하세요.\n\n${userPrompt}`
        
        const retryResponse = await fetch(geminiUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [
              {
                role: 'user',
                parts: [{ text: systemPrompt + '\n\n' + retryPrompt }]
              }
            ],
            generationConfig: {
              temperature: 0.2,
              topP: 0.9,
              maxOutputTokens: 8192
            }
          })
        })
        
        if (retryResponse.ok) {
          const retryGeminiResponse = await retryResponse.json()
          const retryTextResponse = retryGeminiResponse.candidates?.[0]?.content?.parts?.[0]?.text
          
          if (retryTextResponse) {
            const retryCleanedText = retryTextResponse
              .replace(/```json\s*/g, '')
              .replace(/```\s*/g, '')
              .trim()
            
            parsedData = JSON.parse(retryCleanedText)
            validationPassed = validateLevelsPayload(parsedData)
            
            if (validationPassed) {
              console.log('[SCHEMA-VALIDATION] Retry succeeded')
            }
          }
        }
      }
      
      // 검증 실패 시 에러 반환
      if (!validationPassed) {
        console.error('[SCHEMA-VALIDATION] All attempts failed')
        return c.json({
          ok: false,
          error: {
            code: 'SUMMARY_SCHEMA_INVALID',
            message: 'AI 응답이 요구사항을 충족하지 못했습니다. 다시 시도해주세요.'
          }
        }, 500)
      }
      
      // ✅ 길이 검사 (디버그용, 강제 컷팅은 하지 않음)
      const briefCheck = enforceLengthHint(text, parsedData.levels.brief.narrative.text, 'brief')
      const stdCheck = enforceLengthHint(text, parsedData.levels.standard.narrative.text, 'standard')
      const detCheck = enforceLengthHint(text, parsedData.levels.detail.narrative.text, 'detail')
      
      console.log('[LENGTH-CHECK]', {
        brief: `${briefCheck.n}자 (목표: ${briefCheck.min}~${briefCheck.max}, ${briefCheck.ok ? 'OK' : 'NG'})`,
        standard: `${stdCheck.n}자 (목표: ${stdCheck.min}~${stdCheck.max}, ${stdCheck.ok ? 'OK' : 'NG'})`,
        detail: `${detCheck.n}자 (목표: ${detCheck.min}~${detCheck.max}, ${detCheck.ok ? 'OK' : 'NG'})`
      })
      
      // 메타 정보 추가
      parsedData._meta = {
        lengthCheck: { brief: briefCheck, standard: stdCheck, detail: detCheck }
      }

      // ✅ 새 스키마(levels) → 기존 스키마(summary) 변환
      if (parsedData.levels && !parsedData.summary) {
        console.log('[SCHEMA-CONVERSION] Converting levels → summary schema')
        parsedData.summary = {
          simple: {
            narrative: parsedData.levels.brief?.narrative?.text || '',
            structured: JSON.stringify(parsedData.levels.brief?.structured || {}),
            mindmap: parsedData.levels.brief?.mindmap || {},
            selfTest: { passScore: 80, questions: [] }
          },
          standard: {
            narrative: parsedData.levels.standard?.narrative?.text || '',
            structured: JSON.stringify(parsedData.levels.standard?.structured || {}),
            mindmap: parsedData.levels.standard?.mindmap || {},
            selfTest: { passScore: 80, questions: [] }
          },
          detailed: {
            narrative: parsedData.levels.detail?.narrative?.text || '',
            structured: JSON.stringify(parsedData.levels.detail?.structured || {}),
            mindmap: parsedData.levels.detail?.mindmap || {},
            selfTest: { passScore: 80, questions: [] }
          }
        }
      }

      // ✅ 기본 필드 검증
      if (!parsedData.summary) {
        throw new Error('필수 필드 누락: summary')
      }
      
      // ✅ semanticTree 존재 시 로깅
      if (parsedData.semanticTree) {
        console.log('[SEMANTIC-TREE] Generated:', {
          centerConcept: parsedData.semanticTree.centerConcept,
          level1Count: parsedData.semanticTree.level1Concepts?.length || 0,
          level2Count: parsedData.semanticTree.level2Details?.length || 0,
          relationshipsCount: parsedData.semanticTree.relationships?.length || 0
        })
      }
      
      // ✅ 요약률 검증 (공백 제외 문자수)
      if (parsedData.summary) {
        ;(['simple', 'standard', 'detailed'] as const).forEach((level) => {
          const narrative = parsedData.summary[level]?.narrative
          if (narrative) {
            const actualChars = countKoreanFriendlyChars(narrative)
            const actualRatio = actualChars / baseChars
            console.log(`[RATIO-CHECK] ${level}: ${actualChars}자 / ${baseChars}자 = ${(actualRatio * 100).toFixed(1)}%`)
          }
        })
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

    // ✅ [A] Normalize to standard schema + semanticTree 포함
    const normalized = normalizeMatrix(parsedData, text)
    
    // ✅ semanticTree를 응답에 포함 (캐시 및 클라이언트 전달용)
    if (parsedData.semanticTree) {
      (normalized as any).semanticTree = parsedData.semanticTree
    }
    
    // ✅ meta에 요약률 정보 추가
    if (parsedData.meta) {
      (normalized as any).meta = {
        ...normalized.meta,
        targetRatios: parsedData.meta.targetRatios,
        baseChars: parsedData.meta.baseChars
      }
    }

    // ✅ 캐시에 저장
    await setCache(db, cacheKey, effectiveUserId, normalized)
    console.log('[CACHE SET] Saved normalized response for', cacheKey.slice(0, 16))

    return c.json({
      ok: true,
      cached: false,
      data: normalized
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

        <!-- ✅ SAFE BOOTSTRAP: 가장 먼저 로드 (init 실패 시에도 버튼 동작 보장) -->
        <script src="/static/safe-bootstrap.js"></script>
        
        <!-- ✅ INPUT CORE SYSTEM: STT 시스템 기반 -->
        <script src="/static/input-core.js"></script>
        <script src="/static/stt-manager.js"></script>
        
        <!-- ✅ ENGINE SYSTEM: 통합 엔진 API (EngineRouter가 의존) -->
        <script src="/static/engine-api-client.js"></script>
        <script src="/static/engine-router.js"></script>
        <script src="/static/summary-pipeline.js"></script>
        
        <!-- ✅ RESULT UI SYSTEM: result-content가 의존 -->
        <script src="/static/result-ui.js"></script>
        
        <!-- ✅ BOOTSTRAP SAFE ORDER: app.js 먼저, PATCH는 나중에 -->
        <script src="/static/app.js"></script>
        
        <!-- ✅ RESULT RENDER ENTRY: MS_renderResultBody 제공(엔트리포인트 단일화) -->
        <script src="/static/result-content-v2.js"></script>
        
        <script src="/static/matrix-dedupe-patch.js"></script>
        <script src="/static/ms-session-patch.js"></script>
        <script src="/static/mode-switch-monitor.js"></script>
        <script src="/static/result-controls-delegate.js"></script>
        <script src="/static/result-content-v2.js"></script>
    </body>
    </html>
  `)
})

export default app
