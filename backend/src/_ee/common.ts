// SPDX-License-Identifier: AGPL-3.0-or-later
/** Tiện ích dùng chung cho bundle Extension (automation / marketing / lead pool / facebook). */
import { prisma } from '../shared/database/prisma-client.js';
import { logger } from '../shared/utils/logger.js';

export const VN_OFFSET_MIN = 7 * 60;

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function randInt(min: number, max: number): number {
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  return lo + Math.floor(Math.random() * (hi - lo + 1));
}

/** Giờ hiện tại theo giờ Việt Nam (0-23). */
export function vnHour(d = new Date()): number {
  return new Date(d.getTime() + VN_OFFSET_MIN * 60_000).getUTCHours();
}

/** Ngày theo giờ VN dạng YYYY-MM-DD (dùng làm dateKey quota). */
export function vnDateKey(d = new Date()): string {
  return new Date(d.getTime() + VN_OFFSET_MIN * 60_000).toISOString().slice(0, 10);
}

/** Đầu ngày VN (UTC Date). */
export function vnStartOfDay(d = new Date()): Date {
  const key = vnDateKey(d);
  return new Date(Date.parse(`${key}T00:00:00.000Z`) - VN_OFFSET_MIN * 60_000);
}

/** Khung giờ được gửi [start, end) theo giờ VN. start>=end hiểu là cả ngày. */
export function inHourWindow(start: number, end: number, d = new Date()): boolean {
  if (start >= end) return true;
  const h = vnHour(d);
  return h >= start && h < end;
}

/** Thời điểm mở khung giờ kế tiếp (nếu đang trong khung → now). */
export function nextWindowOpen(start: number, end: number, d = new Date()): Date {
  if (inHourWindow(start, end, d)) return d;
  const startOfToday = vnStartOfDay(d);
  let candidate = new Date(startOfToday.getTime() + start * 3_600_000);
  if (candidate <= d) candidate = new Date(candidate.getTime() + 86_400_000);
  return new Date(candidate.getTime() + randInt(0, 10) * 60_000); // rải 0-10 phút, tránh dồn cục
}

export function pickRandom<T>(arr: T[]): T | undefined {
  return arr.length ? arr[Math.floor(Math.random() * arr.length)] : undefined;
}

export function asArray<T = string>(v: unknown): T[] {
  return Array.isArray(v) ? (v as T[]) : [];
}

export function asObject(v: unknown): Record<string, any> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : {};
}

export function clampInt(v: unknown, min: number, max: number, dflt: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return dflt;
  return Math.max(min, Math.min(max, Math.round(n)));
}

/** Ghi AutomationEventLog (append-only). Không bao giờ throw. */
export interface AutomationLogInput {
  orgId: string;
  eventType: string;
  triggerId?: string | null;
  taskId?: string | null;
  contactId?: string | null;
  nickId?: string | null;
  eventPriority?: string;
  summary?: string | null;
  detail?: string | null;
  category?: string | null;
  metadata?: Record<string, unknown> | null;
}

export async function logAutomationEvent(input: AutomationLogInput): Promise<void> {
  try {
    await prisma.automationEventLog.create({
      data: {
        orgId: input.orgId,
        triggerId: input.triggerId ?? null,
        taskId: input.taskId ?? null,
        contactId: input.contactId ?? null,
        nickId: input.nickId ?? null,
        eventType: input.eventType,
        eventPriority: input.eventPriority ?? 'info',
        summary: input.summary ?? null,
        detail: input.detail ?? null,
        category: input.category ?? null,
        metadata: (input.metadata ?? undefined) as any,
      },
    });
  } catch (err) {
    logger.warn('[ee] logAutomationEvent failed:', err);
  }
}

/** Lỗi nghiệp vụ trả về HTTP status cụ thể. */
export class HttpError extends Error {
  constructor(public statusCode: number, message: string, public code?: string) {
    super(message);
  }
}

/** Bọc handler: HttpError → status + {error}; lỗi khác → 500. */
export function handle<T>(fn: (req: any, reply: any) => Promise<T>) {
  return async (req: any, reply: any) => {
    try {
      return await fn(req, reply);
    } catch (err: any) {
      if (err instanceof HttpError) return reply.status(err.statusCode).send({ error: err.message, code: err.code });
      logger.error(`[ee] ${req.method} ${req.url} failed:`, err);
      return reply.status(500).send({ error: 'internal_error' });
    }
  };
}
