// ============================================
// ONE-BLOCK PATCH: ENGINE ROUTER
// 목표: 요약/개념/평가 엔진을 동일한 호출 방식으로 연결
// ============================================

import type { EngineRequest, EngineResponse, EngineRouterFn } from './types'

/**
 * EngineRouter 클래스
 * - 엔진 종류에 관계없이 동일한 인터페이스로 호출
 * - 내부적으로 적절한 엔진으로 라우팅
 */
export class EngineRouter {
  private apiCall: EngineRouterFn

  /**
   * @param apiCall - 실제 API 호출 함수 (fetch wrapper)
   */
  constructor(apiCall: EngineRouterFn) {
    this.apiCall = apiCall
  }

  /**
   * 엔진 실행
   * @param req - 엔진 요청
   * @returns 엔진 응답
   */
  async run(req: EngineRequest): Promise<EngineResponse> {
    console.log('[EngineRouter] Running engine:', req.kind, {
      textLength: req.text?.length,
      mode: req.mode,
      viewType: req.viewType
    })

    const startTime = Date.now()
    
    try {
      const response = await this.apiCall(req)
      const elapsedMs = Date.now() - startTime

      console.log('[EngineRouter] Engine response:', {
        ok: response.ok,
        elapsedMs,
        cached: response.meta?.cached,
        mock: response.meta?.mock
      })

      return response
    } catch (error) {
      console.error('[EngineRouter] Engine error:', error)
      
      return {
        ok: false,
        error: {
          code: 'ENGINE_EXECUTION_ERROR',
          message: error instanceof Error ? error.message : '알 수 없는 오류'
        },
        meta: {
          elapsedMs: Date.now() - startTime
        }
      }
    }
  }

  /**
   * Summary 엔진 실행 (편의 메서드)
   * @param text - 입력 텍스트
   * @param mode - 요약 모드
   * @returns 엔진 응답
   */
  async runSummary(text: string, mode?: 'simple' | 'standard' | 'detail'): Promise<EngineResponse> {
    return this.run({
      kind: 'summary',
      text,
      mode,
      options: {}
    })
  }

  /**
   * Concept 엔진 실행 (편의 메서드)
   * @param text - 입력 텍스트
   * @returns 엔진 응답
   */
  async runConcept(text: string): Promise<EngineResponse> {
    return this.run({
      kind: 'concept',
      text,
      options: {}
    })
  }

  /**
   * Exam 엔진 실행 (편의 메서드)
   * @param text - 입력 텍스트
   * @returns 엔진 응답
   */
  async runExam(text: string): Promise<EngineResponse> {
    return this.run({
      kind: 'exam',
      text,
      options: {}
    })
  }
}
