// ============================================
// ONE-BLOCK PATCH: ENGINE SYSTEM TYPES
// 목표: summary/concept/exam 3가지 엔진을 동일 규격으로 통합
// ============================================

// 1) 엔진 종류
export type EngineKind = 'summary' | 'concept' | 'exam'

// 2) 요약 모드 (summary 엔진 전용)
export type SummaryMode = 'simple' | 'standard' | 'detail'

// 3) 뷰 타입 (공통)
export type ViewType = 'narrative' | 'structured' | 'mindmap' | 'selftest'

// 4) 엔진 요청
export type EngineRequest = {
  kind: EngineKind
  text: string
  mode?: SummaryMode        // summary 엔진 전용
  viewType?: ViewType       // 선택적 뷰 힌트
  options?: Record<string, any>  // 확장 가능
}

// 5) 엔진 응답
export type EngineResponse = {
  ok: boolean
  data?: any
  error?: { code: string; message: string }
  meta?: {
    promptVersion?: string
    elapsedMs?: number
    requestId?: string
    cached?: boolean
    mock?: boolean
  }
}

// 6) Summary 엔진 데이터 구조
export type SummaryPack = {
  narrative: string
  structured: string
  mindmap: {
    title: string
    nodes: Array<{ id: string; label: string; group?: string }>
    edges: Array<{ from: string; to: string; label?: string }>
  }
  selfTest: {
    passScore: number
    questions: Array<{ q: string; a: string }>
  }
}

export type SummaryEngineData = {
  summary: {
    simple: SummaryPack
    standard: SummaryPack
    detailed: SummaryPack
  }
  meta: {
    textLength: number
    version: string
  }
}

// 7) Concept 엔진 데이터 구조 (예시 - 추후 확장)
export type ConceptEngineData = {
  concepts: Array<{
    id: string
    name: string
    definition: string
    examples: string[]
    relatedIds: string[]
  }>
  meta: {
    version: string
  }
}

// 8) Exam 엔진 데이터 구조 (예시 - 추후 확장)
export type ExamEngineData = {
  questions: Array<{
    id: string
    question: string
    options: string[]
    correctAnswer: string
    explanation: string
  }>
  meta: {
    version: string
  }
}

// 9) 엔진 라우터 타입
export type EngineRouterFn = (req: EngineRequest) => Promise<EngineResponse>
