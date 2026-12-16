// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Worker từng nick — mỗi nick Zalo đang kết nối có 1 vòng lặp riêng:
 *   1. Ưu tiên bước chuỗi chăm sóc đến hạn (care_sessions.next_run_at)
 *   2. Sau đó tới người nhận chiến dịch (broadcast_recipients)
 *   3. Sau mỗi lần gửi thật → nghỉ ngẫu nhiên theo nhịp của nguồn việc (chống bot)
 * Nick mất kết nối / hết việc 5 phút → vòng lặp tự dừng; manager quét 15s/lần để bật lại.
 * Claim bằng UPDATE … FOR UPDATE SKIP LOCKED nên an toàn kể cả khi chạy nhiều instance.
 */
import { prisma } from '../../shared/database/prisma-client.js';
import { logger } from '../../shared/utils/logger.js';
import { runSystemQuery } from '../../shared/tenant/tenant-context.js';
import { zaloPool } from '../../modules/zalo/zalo-pool.js';
import { sleep } from '../common.js';
import { claimDueSession, runSessionStep } from '../automation/sequences.js';
import { claimRecipient, runRecipient, broadcastSchedulerTick } from '../marketing/broadcasts.js';

const IDLE_SLEEP_MS = 15_000;
const IDLE_EXIT_ROUNDS = 20; // ~5 phút không có việc → dừng

export interface NickWorkerStatus {
  nickId: string;
  startedAt: string;
  lastActionAt: string | null;
  nextAllowedAt: string | null;
  processed: number;
  lastError: string | null;
}

class NickWorker {
  private stopped = false;
  private nextAllowedAt = 0;
  readonly status: NickWorkerStatus;

  constructor(readonly nickId: string, private onExit: () => void) {
    this.status = { nickId, startedAt: new Date().toISOString(), lastActionAt: null, nextAllowedAt: null, processed: 0, lastError: null };
  }

  stop() {
    this.stopped = true;
  }

  private connected() {
    return !!zaloPool.getInstance(this.nickId)?.api;
  }

  private rest(sec: number) {
    this.nextAllowedAt = Date.now() + sec * 1000;
    this.status.nextAllowedAt = new Date(this.nextAllowedAt).toISOString();
  }

  /** 1 lượt: trả về true nếu có việc (kể cả việc không gửi). */
  private async tick(): Promise<boolean> {
    const sid = await claimDueSession(this.nickId);
    if (sid) {
      const r = await runSessionStep(sid);
      if (r.sent) this.rest(r.gapSec);
      return true;
    }
    const rec = await claimRecipient(this.nickId);
    if (rec) {
      const r = await runRecipient(rec.id, rec.pacing);
      if (r.backoffSec) this.rest(r.backoffSec);
      else if (r.sent) this.rest(r.gapSec);
      return true;
    }
    return false;
  }

  async run() {
    let idle = 0;
    logger.info(`[nick-worker:${this.nickId}] start`);
    try {
      while (!this.stopped && this.connected()) {
        const wait = this.nextAllowedAt - Date.now();
        if (wait > 0) {
          await sleep(Math.min(wait, 5000));
          continue;
        }
        let worked = false;
        try {
          worked = await runSystemQuery(() => this.tick());
        } catch (err: any) {
          this.status.lastError = String(err?.message ?? err);
          logger.error(`[nick-worker:${this.nickId}] tick lỗi:`, err);
          this.rest(60);
        }
        if (worked) {
          idle = 0;
          this.status.processed++;
          this.status.lastActionAt = new Date().toISOString();
        } else {
          if (++idle >= IDLE_EXIT_ROUNDS) break;
          await sleep(IDLE_SLEEP_MS);
        }
      }
    } finally {
      logger.info(`[nick-worker:${this.nickId}] stop (processed=${this.status.processed})`);
      this.onExit();
    }
  }
}

class NickWorkerManager {
  private workers = new Map<string, NickWorker>();
  private timers: NodeJS.Timeout[] = [];

  /** Nick nào đang có việc đến hạn (chuỗi) hoặc người nhận chờ gửi (chiến dịch). */
  private async nicksWithWork(): Promise<string[]> {
    const rows = await prisma.$queryRaw<Array<{ nick_id: string }>>`
      SELECT DISTINCT nick_id FROM care_sessions
        WHERE state = 'active' AND next_run_at <= NOW() + INTERVAL '1 minute'
      UNION
      SELECT DISTINCT r.nick_id FROM broadcast_recipients r
        JOIN automation_broadcasts b ON b.id = r.broadcast_id
        WHERE r.status = 'pending' AND b.state = 'running'`;
    return rows.map((r) => r.nick_id);
  }

  kick(nickId: string) {
    if (this.workers.has(nickId) || !zaloPool.getInstance(nickId)?.api) return;
    const w = new NickWorker(nickId, () => this.workers.delete(nickId));
    this.workers.set(nickId, w);
    void w.run();
  }

  async scan() {
    try {
      const nicks = await runSystemQuery(() => this.nicksWithWork());
      for (const id of nicks) this.kick(id);
    } catch (err) {
      logger.error('[nick-workers] scan lỗi:', err);
    }
  }

  start() {
    this.timers.push(setInterval(() => void this.scan(), 15_000));
    this.timers.push(setInterval(() => void runSystemQuery(broadcastSchedulerTick).catch((e) => logger.error('[broadcast-scheduler]', e)), 30_000));
    setTimeout(() => void this.scan(), 5_000);
    logger.info('[nick-workers] manager started');
  }

  stop() {
    for (const t of this.timers) clearInterval(t);
    for (const w of this.workers.values()) w.stop();
  }

  list(): NickWorkerStatus[] {
    return [...this.workers.values()].map((w) => w.status);
  }
}

export const nickWorkers = new NickWorkerManager();
