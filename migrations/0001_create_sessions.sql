-- 학습 세션 저장 테이블
-- 티켓 5: 학습 기록 저장(D1) - 최소 버전

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,                    -- sessionId (UUID)
  created_at TEXT NOT NULL,               -- createdAt (ISO timestamp)
  input_text TEXT NOT NULL,               -- 원문
  matrix_data TEXT NOT NULL,              -- matrixData (JSON string)
  quiz_result TEXT NOT NULL               -- quizResult (JSON string)
);

-- 생성일 기준 인덱스 (최근 3개 조회 최적화)
CREATE INDEX IF NOT EXISTS idx_sessions_created_at ON sessions(created_at DESC);
