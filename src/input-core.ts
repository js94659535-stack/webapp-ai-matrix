// ============================================
// ONE-BLOCK PATCH: INPUT CORE SYSTEM
// 목표: textarea를 만질 수 있는 유일한 곳 (단일 진실 소스)
// ============================================

/**
 * InputCore 클래스
 * - textarea의 유일한 제어자
 * - STT interim/final 처리
 * - 사용자 입력과 STT 입력 충돌 방지
 */
export class InputCore {
  private textarea: HTMLTextAreaElement
  private baseText = ''           // STT 시작 시점의 텍스트
  private cursorPos = 0           // STT 시작 시점의 커서 위치
  private lastStableText = ''     // 최종 확정 텍스트 (단일 진실 소스)
  private interimText = ''        // 실시간 표시용 (임시)
  private sttActive = false       // STT 활성 상태

  constructor(textarea: HTMLTextAreaElement) {
    this.textarea = textarea
    this.lastStableText = textarea.value
    this.setupListeners()
  }

  /**
   * textarea 이벤트 리스너 설정
   */
  private setupListeners() {
    // 사용자 직접 입력 감지
    this.textarea.addEventListener('input', () => {
      if (!this.sttActive) {
        this.onUserInput()
      }
    })

    // 붙여넣기 감지
    this.textarea.addEventListener('paste', () => {
      setTimeout(() => this.onUserInput(), 0)
    })
  }

  /**
   * 사용자 입력 핸들러
   * - 타이핑/붙여넣기 시 stable 업데이트
   */
  private onUserInput() {
    this.lastStableText = this.textarea.value
    console.log('[InputCore] User input detected:', this.lastStableText.length, 'chars')
  }

  /**
   * STT 시작
   * - 현재 텍스트와 커서 위치 저장
   */
  onSttStart() {
    this.baseText = this.lastStableText
    this.cursorPos = this.textarea.selectionStart || this.lastStableText.length
    this.interimText = ''
    this.sttActive = true
    console.log('[InputCore] STT started at position:', this.cursorPos)
  }

  /**
   * STT interim 결과 적용
   * - 실시간 표시만 (stable은 건드리지 않음)
   * @param transcript - interim 텍스트
   */
  applyInterim(transcript: string) {
    if (!this.sttActive) return
    
    this.interimText = transcript
    this.render(this.baseText, this.cursorPos, this.interimText, false)
    console.log('[InputCore] Interim applied:', transcript.slice(0, 50))
  }

  /**
   * STT final 결과 적용
   * - stable에 반영 (확정)
   * @param transcript - final 텍스트
   */
  applyFinal(transcript: string) {
    if (!this.sttActive) return

    const trimmed = transcript.trim()
    if (trimmed) {
      this.lastStableText = this.merge(this.baseText, this.cursorPos, ' ' + trimmed)
      this.textarea.value = this.lastStableText
      console.log('[InputCore] Final applied:', trimmed.slice(0, 50))
    }
    
    this.interimText = ''
    
    // STT가 계속 실행 중이면 baseText 업데이트 (연속 인식)
    this.baseText = this.lastStableText
    this.cursorPos = this.lastStableText.length
  }

  /**
   * STT 종료
   */
  onSttStop() {
    this.sttActive = false
    this.interimText = ''
    this.textarea.value = this.lastStableText
    console.log('[InputCore] STT stopped, final text:', this.lastStableText.length, 'chars')
  }

  /**
   * 현재 확정된 텍스트 가져오기
   * @returns stable 텍스트
   */
  getText(): string {
    return this.lastStableText
  }

  /**
   * 텍스트 설정 (외부에서 강제 설정)
   * @param text - 설정할 텍스트
   */
  setText(text: string) {
    this.lastStableText = text
    this.textarea.value = text
    console.log('[InputCore] Text set externally:', text.length, 'chars')
  }

  /**
   * 텍스트 초기화
   */
  clear() {
    this.lastStableText = ''
    this.baseText = ''
    this.interimText = ''
    this.cursorPos = 0
    this.textarea.value = ''
    console.log('[InputCore] Cleared')
  }

  /**
   * 텍스트 병합
   * @param base - 기본 텍스트
   * @param pos - 삽입 위치
   * @param insert - 삽입할 텍스트
   * @returns 병합된 텍스트
   */
  private merge(base: string, pos: number, insert: string): string {
    const before = base.slice(0, pos)
    const after = base.slice(pos)
    return before + insert + after
  }

  /**
   * textarea 렌더링
   * @param base - 기본 텍스트
   * @param pos - 삽입 위치
   * @param interim - interim 텍스트
   * @param commit - 확정 여부
   */
  private render(base: string, pos: number, interim: string, commit: boolean) {
    const merged = this.merge(base, pos, interim)
    this.textarea.value = merged
    
    // interim 상태에서는 커서를 끝으로 이동
    if (!commit && interim) {
      this.textarea.selectionStart = merged.length
      this.textarea.selectionEnd = merged.length
    }
  }
}
