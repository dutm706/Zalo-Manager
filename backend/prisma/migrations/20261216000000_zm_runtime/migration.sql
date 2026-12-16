-- Zalo Manager runtime (2026-12-16) — additive, an toàn với dữ liệu cũ.
-- 1) Con trỏ bước của chuỗi chăm sóc: worker từng nick quét phiên đến hạn theo next_run_at.
ALTER TABLE "care_sessions" ADD COLUMN IF NOT EXISTS "next_step_idx" INTEGER;
ALTER TABLE "care_sessions" ADD COLUMN IF NOT EXISTS "next_run_at" TIMESTAMP(3);
CREATE INDEX IF NOT EXISTS "care_sessions_nick_due_idx" ON "care_sessions"("nick_id", "state", "next_run_at");

-- 2) Người nhận của chiến dịch gửi hàng loạt (1 dòng / khách / lượt chạy).
CREATE TABLE IF NOT EXISTS "broadcast_recipients" (
  "id"              TEXT NOT NULL,
  "org_id"          TEXT NOT NULL,
  "broadcast_id"    TEXT NOT NULL,
  "run_no"          INTEGER NOT NULL DEFAULT 1,
  "contact_id"      TEXT NOT NULL,
  "nick_id"         TEXT NOT NULL,
  "conversation_id" TEXT,
  "status"          TEXT NOT NULL DEFAULT 'pending',
  "error"           TEXT,
  "locked_at"       TIMESTAMP(3),
  "sent_at"         TIMESTAMP(3),
  "created_at"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "broadcast_recipients_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "broadcast_recipients_broadcast_id_fkey" FOREIGN KEY ("broadcast_id")
    REFERENCES "automation_broadcasts"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "broadcast_recipients_broadcast_id_run_no_contact_id_key"
  ON "broadcast_recipients"("broadcast_id", "run_no", "contact_id");
CREATE INDEX IF NOT EXISTS "broadcast_recipients_nick_id_status_idx" ON "broadcast_recipients"("nick_id", "status");
CREATE INDEX IF NOT EXISTS "broadcast_recipients_broadcast_id_status_idx" ON "broadcast_recipients"("broadcast_id", "status");
