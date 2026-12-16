// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Chuỗi chăm sóc (Sequence) + Phiên chăm sóc (CareSession).
 *
 * Vòng đời: enroll → CareSession(active, nextStepIdx=0, nextRunAt) → worker từng nick
 * claim phiên đến hạn → gửi Khối của bước → hẹn bước kế (delay ± jitter) → hết bước = completed.
 * Khách trả lời: theo luật chuỗi — stop (đóng phiên) | pause N giờ | continue.
 * Postgres là nguồn sự thật duy nhất (không có hàng đợi ngoài cần đồng bộ).
 */
import type { FastifyInstance } from 'fastify';
import { prisma } from '../../shared/database/prisma-client.js';
import { logger } from '../../shared/utils/logger.js';
import { authMiddleware } from '../../modules/auth/auth-middleware.js';
import { requireGrant } from '../../modules/rbac/rbac-middleware.js';
import { getOwnerScope, applyOwnerScope } from '../../modules/rbac/owner-scope.js';
import { userHasGrant } from '../../modules/rbac/permission-group-service.js';
import { zaloRateLimiter } from '../../modules/zalo/zalo-rate-limiter.js';
import { loadBlockSendTarget, sendResolvedMessages } from '../../modules/chat/block-sender.js';
import { automationEventBus } from '../../shared/ee-registry/event-bus.js';
import {
  asArray, asObject, clampInt, handle, HttpError, inHourWindow, logAutomationEvent, nextWindowOpen, randInt,
} from '../common.js';
import { resolveBlockContent } from './blocks.js';
import { resolveThread } from './threads.js';

// ─── Luật chạy ────────────────────────────────────────────────────────────────
export interface SequenceRules {
  hourStart: number;
  hourEnd: number;
  gapMinSec: number; // nghỉ giữa 2 lần gửi của cùng 1 nick
  gapMaxSec: number;
  onReply: 'stop' | 'pause' | 'continue';
  pauseHours: number;
}

export function parseRules(raw: unknown): SequenceRules {
  const r = asObject(raw);
  const range = asArray<number>(r.allowedHourRange);
  return {
    hourStart: clampInt(r.hourStart ?? range[0], 0, 23, 8),
    hourEnd: clampInt(r.hourEnd ?? range[1], 1, 24, 21),
    gapMinSec: clampInt(r.gapMinSec ?? r.randomDelayPerSend?.min, 5, 3600, 30),
    gapMaxSec: clampInt(r.gapMaxSec ?? r.randomDelayPerSend?.max, 5, 7200, 90),
    onReply: ['stop', 'pause', 'continue'].includes(r.onReply) ? r.onReply : 'stop',
    pauseHours: clampInt(r.pauseHours, 1, 24 * 30, 24),
  };
}

const LEASE_MS = 10 * 60_000;
const MAX_STEP_FAILURES = 3;
const INTEREST_WINDOW_MS = 30 * 86_400_000;

function stepDelayMs(step: { delayMinutes: number; jitterMinutes: number }): number {
  const jitter = step.jitterMinutes > 0 ? randInt(-step.jitterMinutes, step.jitterMinutes) : 0;
  return Math.max(0, step.delayMinutes + jitter) * 60_000;
}

// ─── Service ──────────────────────────────────────────────────────────────────
export interface EnrollInput {
  orgId: string;
  sequenceId: string;
  contactId: string;
  nickId?: string | null;
  triggerId?: string | null;
  enrolledByUserId?: string | null;
  startDelaySec?: number;
  closeConditions?: unknown;
}

export type EnrollResult = { ok: true; sessionId: string; existed: boolean } | { ok: false; reason: string };

export async function enrollContact(input: EnrollInput): Promise<EnrollResult> {
  const seq = await prisma.automationSequence.findFirst({
    where: { id: input.sequenceId, orgId: input.orgId },
    include: { sequenceSteps: { orderBy: { stepOrder: 'asc' } } },
  });
  if (!seq) return { ok: false, reason: 'sequence_not_found' };
  if (!seq.enabled) return { ok: false, reason: 'sequence_disabled' };
  if (!seq.sequenceSteps.length) return { ok: false, reason: 'sequence_empty' };

  const thread = await resolveThread(input.orgId, input.contactId, { preferNickId: input.nickId, allowedNickIds: input.nickId ? [input.nickId] : null });
  if (!thread) return { ok: false, reason: 'no_zalo_thread' };

  const existing = await prisma.careSession.findFirst({
    where: { orgId: input.orgId, contactId: input.contactId, nickId: thread.nickId, sourceSequenceId: seq.id, state: 'active' },
    select: { id: true },
  });
  if (existing) return { ok: true, sessionId: existing.id, existed: true };

  const nick = await prisma.zaloAccount.findUnique({ where: { id: thread.nickId }, select: { ownerUserId: true } });
  const now = Date.now();
  const firstRun = now + Math.max(0, input.startDelaySec ?? 0) * 1000 + stepDelayMs(seq.sequenceSteps[0]);
  const session = await prisma.careSession.create({
    data: {
      orgId: input.orgId,
      contactId: input.contactId,
      nickId: thread.nickId,
      externalThreadId: thread.externalThreadId,
      ownerUserId: nick?.ownerUserId ?? input.enrolledByUserId ?? '',
      enrolledByUserId: input.enrolledByUserId ?? null,
      sourceType: input.triggerId ? 'trigger' : 'sequence_manual',
      sourceTriggerId: input.triggerId ?? null,
      sourceSequenceId: seq.id,
      closeConditions: (input.closeConditions ?? undefined) as any,
      interestWindowUntil: new Date(now + INTEREST_WINDOW_MS),
      rulesSnapshot: seq.runtimeRules as any,
      enrollEpoch: 1,
      nextStepIdx: 0,
      nextRunAt: new Date(firstRun),
      sequenceStartEnqueuedAt: new Date(now),
      events: { create: { eventId: `opened:${now}`, eventType: 'opened', payload: { conversationId: thread.conversationId } } },
    },
  });
  await prisma.automationSequence.update({ where: { id: seq.id }, data: { enrolledCount: { increment: 1 } } }).catch(() => {});
  void logAutomationEvent({
    orgId: input.orgId,
    triggerId: input.triggerId,
    contactId: input.contactId,
    nickId: thread.nickId,
    eventType: input.triggerId ? 'sequence_enrolled' : 'manual_enroll',
    summary: `Vào chuỗi "${seq.name}"`,
    metadata: { sequenceId: seq.id, sessionId: session.id },
  });
  return { ok: true, sessionId: session.id, existed: false };
}

export async function closeSession(sessionId: string, reason: string, note?: string): Promise<void> {
  const s = await prisma.careSession.findUnique({ where: { id: sessionId } });
  if (!s || s.state !== 'active') return;
  await prisma.careSession.update({
    where: { id: sessionId },
    data: {
      state: 'closed',
      closedReason: reason,
      closedAt: new Date(),
      nextRunAt: null,
      events: { create: { eventId: `closed:${Date.now()}`, eventType: 'closed', payload: { reason, note } } },
    },
  });
  if (s.sourceSequenceId) {
    const data = reason === 'completed' ? { completedCount: { increment: 1 } } : reason === 'send_failed' ? { failedCount: { increment: 1 } } : null;
    if (data) await prisma.automationSequence.update({ where: { id: s.sourceSequenceId }, data }).catch(() => {});
  }
  void logAutomationEvent({
    orgId: s.orgId, triggerId: s.sourceTriggerId, contactId: s.contactId, nickId: s.nickId,
    eventType: reason === 'completed' ? 'sequence_completed' : 'session_closed',
    summary: note ?? `Đóng phiên: ${reason}`,
    metadata: { sessionId, reason },
  });
}

/** Khách trả lời → áp luật onReply của từng phiên đang mở (idempotent theo messageId). */
async function onCustomerReply(evt: { orgId: string; contactId?: string; payload?: any }) {
  const p = evt.payload ?? {};
  if (!evt.contactId || !p.nickId) return;
  const sessions = await prisma.careSession.findMany({
    where: {
      orgId: evt.orgId, contactId: evt.contactId, nickId: p.nickId, state: 'active',
      OR: [{ externalThreadId: p.externalThreadId ?? undefined }, { externalThreadId: null }],
    },
  });
  for (const s of sessions) {
    try {
      await prisma.careSessionEvent.create({
        data: { sessionId: s.id, eventId: `reply:${p.messageId ?? Date.now()}`, eventType: 'reply', payload: { content: String(p.content ?? '').slice(0, 500) } },
      });
    } catch {
      continue; // đã xử lý tin này
    }
    const rules = parseRules(s.rulesSnapshot);
    const now = new Date();
    await prisma.careSession.update({ where: { id: s.id }, data: { lastReplyAt: now, lastCustomerActivityAt: now } });
    if (s.sourceSequenceId) {
      await prisma.automationSequence.update({ where: { id: s.sourceSequenceId }, data: { replyCountCached: { increment: 1 } } }).catch(() => {});
    }
    if (rules.onReply === 'stop') {
      await closeSession(s.id, 'customer_replied', 'Khách đã trả lời — dừng chuỗi');
    } else if (rules.onReply === 'pause') {
      const until = new Date(now.getTime() + rules.pauseHours * 3_600_000);
      await prisma.careSession.update({
        where: { id: s.id },
        data: {
          pausedUntil: until,
          pauseEpoch: (s.pauseEpoch ?? 0) + 1,
          nextRunAt: s.nextRunAt && s.nextRunAt > until ? s.nextRunAt : until,
        },
      });
    }
  }
}

/**
 * Claim phiên đến hạn của 1 nick (lease 10 phút chống 2 worker cùng chạy).
 * Trả về sessionId hoặc null.
 */
export async function claimDueSession(nickId: string): Promise<string | null> {
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    UPDATE care_sessions SET next_run_at = NOW() + (${LEASE_MS} * INTERVAL '1 millisecond')
    WHERE id = (
      SELECT id FROM care_sessions
      WHERE nick_id = ${nickId} AND state = 'active' AND next_run_at <= NOW()
        AND (paused_until IS NULL OR paused_until <= NOW())
      ORDER BY next_run_at ASC
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id`;
  return rows[0]?.id ?? null;
}

const reschedule = (id: string, at: Date) => prisma.careSession.update({ where: { id }, data: { nextRunAt: at } });

/** Chạy 1 bước của phiên. Trả về true nếu đã thực sự gửi tin (worker nghỉ gap sau đó). */
export async function runSessionStep(sessionId: string): Promise<{ sent: boolean; gapSec: number }> {
  const s = await prisma.careSession.findUnique({ where: { id: sessionId } });
  if (!s || s.state !== 'active' || !s.sourceSequenceId) return { sent: false, gapSec: 0 };
  const seq = await prisma.automationSequence.findUnique({
    where: { id: s.sourceSequenceId },
    include: { sequenceSteps: { orderBy: { stepOrder: 'asc' }, include: { block: true } } },
  });
  if (!seq) {
    await closeSession(s.id, 'source_done', 'Chuỗi đã bị xoá');
    return { sent: false, gapSec: 0 };
  }
  const rules = parseRules(s.rulesSnapshot ?? seq.runtimeRules);
  const gapSec = randInt(rules.gapMinSec, rules.gapMaxSec);
  if (!seq.enabled) {
    await reschedule(s.id, new Date(Date.now() + 60 * 60_000)); // chuỗi tạm tắt → chờ
    return { sent: false, gapSec: 0 };
  }

  // Điều kiện đóng theo trạng thái khách (vd đã chốt đơn).
  const closeOn = asArray<string>(asObject(s.closeConditions).onStatusIds);
  if (closeOn.length) {
    const c = await prisma.contact.findUnique({ where: { id: s.contactId }, select: { statusId: true } });
    if (c?.statusId && closeOn.includes(c.statusId)) {
      await closeSession(s.id, 'status_reached', 'Khách đã đạt trạng thái đóng phiên');
      return { sent: false, gapSec: 0 };
    }
  }

  const idx = s.nextStepIdx ?? 0;
  const step = seq.sequenceSteps[idx];
  if (!step) {
    await closeSession(s.id, 'completed');
    return { sent: false, gapSec: 0 };
  }
  if (!inHourWindow(rules.hourStart, rules.hourEnd)) {
    await reschedule(s.id, nextWindowOpen(rules.hourStart, rules.hourEnd));
    return { sent: false, gapSec: 0 };
  }
  const quota = await zaloRateLimiter.checkLimits(s.nickId, 'message');
  if (!quota.allowed) {
    await reschedule(s.id, new Date(Date.now() + 60 * 60_000));
    void logAutomationEvent({ orgId: s.orgId, triggerId: s.sourceTriggerId, contactId: s.contactId, nickId: s.nickId, eventType: 'send_error', category: 'quota_message_exhausted', summary: quota.reason ?? 'Hết quota tin nhắn' });
    return { sent: false, gapSec: 0 };
  }

  const advance = async () => {
    const next = seq.sequenceSteps[idx + 1];
    if (!next) {
      await prisma.careSession.update({ where: { id: s.id }, data: { nextStepIdx: idx + 1 } });
      return closeSession(s.id, 'completed');
    }
    await prisma.careSession.update({
      where: { id: s.id },
      data: { nextStepIdx: idx + 1, nextRunAt: new Date(Date.now() + stepDelayMs(next)) },
    });
  };

  const block = step.block;
  if (!block || block.archivedAt) {
    await advance(); // bước trống / Khối đã lưu trữ → bỏ qua
    return { sent: false, gapSec: 0 };
  }
  if (block.actionType === 'update_status') {
    const statusId = asObject(block.content).statusId;
    if (typeof statusId === 'string') {
      await prisma.contact.updateMany({ where: { id: s.contactId, orgId: s.orgId }, data: { statusId } });
    }
    await advance();
    return { sent: false, gapSec: 0 };
  }

  const conv = await prisma.conversation.findFirst({
    where: { zaloAccountId: s.nickId, contactId: s.contactId, threadType: 'user', isVirtual: false, deletedAt: null, ...(s.externalThreadId ? { externalThreadId: s.externalThreadId } : {}) },
    select: { id: true },
  });
  if (!conv) {
    await closeSession(s.id, 'no_thread', 'Không còn hội thoại Zalo với khách');
    return { sent: false, gapSec: 0 };
  }
  const target = await loadBlockSendTarget(conv.id);
  if (!target.ok) {
    if (target.error === 'nick_not_connected') {
      await reschedule(s.id, new Date(Date.now() + 15 * 60_000));
      return { sent: false, gapSec: 0 };
    }
    await closeSession(s.id, 'no_thread', target.error);
    return { sent: false, gapSec: 0 };
  }
  const resolved = resolveBlockContent(block.actionType, asObject(block.content));
  if (!resolved.ok) {
    await advance();
    return { sent: false, gapSec: 0 };
  }

  const res = await sendResolvedMessages(target.target, resolved.resolved, {
    sender: { kind: 'bot_automation', name: seq.name, detail: `Bước ${idx + 1}: ${block.name}`, blockId: block.id },
    sentVia: 'automation',
    userId: null,
  });

  if (res.sentCount === 0) {
    const err = res.errors[0]?.message ?? 'unknown';
    await prisma.careSessionEvent.create({ data: { sessionId: s.id, eventId: `fail:${idx}:${Date.now()}`, eventType: 'step_failed', payload: { idx, err } } }).catch(() => {});
    const fails = await prisma.careSessionEvent.count({ where: { sessionId: s.id, eventType: 'step_failed', payload: { path: ['idx'], equals: idx } } });
    void logAutomationEvent({ orgId: s.orgId, triggerId: s.sourceTriggerId, contactId: s.contactId, nickId: s.nickId, eventType: 'sequence_step_failed', eventPriority: 'warning', summary: `Bước ${idx + 1} lỗi: ${err}` });
    if (fails >= MAX_STEP_FAILURES) await closeSession(s.id, 'send_failed', `Bước ${idx + 1} lỗi ${fails} lần: ${err}`);
    else await reschedule(s.id, new Date(Date.now() + 30 * 60_000));
    return { sent: true, gapSec }; // đã chạm Zalo → vẫn nghỉ gap
  }

  await prisma.block.update({ where: { id: block.id }, data: { usageCount: { increment: 1 }, lastUsedAt: new Date() } }).catch(() => {});
  void logAutomationEvent({
    orgId: s.orgId, triggerId: s.sourceTriggerId, contactId: s.contactId, nickId: s.nickId,
    eventType: 'sequence_step_sent', summary: `${seq.name} — bước ${idx + 1}/${seq.sequenceSteps.length}: ${block.name}`,
    metadata: { sessionId: s.id, stepIdx: idx, sentCount: res.sentCount },
  });
  await advance();
  return { sent: true, gapSec };
}

export function registerSequenceListeners(): void {
  automationEventBus.onType(['customer_reply'], (evt) => onCustomerReply(evt));
}

// ─── Routes ───────────────────────────────────────────────────────────────────
interface StepInput { blockId?: string | null; delayMinutes?: number; jitterMinutes?: number }

function normalizeSteps(raw: unknown): Array<{ blockId: string | null; delayMinutes: number; jitterMinutes: number; stepOrder: number }> {
  const steps = asArray<StepInput>(raw).slice(0, 50);
  return steps.map((st, i) => ({
    blockId: st.blockId || null,
    delayMinutes: clampInt(st.delayMinutes, 0, 60 * 24 * 365, 0),
    jitterMinutes: clampInt(st.jitterMinutes, 0, 60 * 24, 0),
    stepOrder: i,
  }));
}

async function assertBlocksInOrg(orgId: string, steps: Array<{ blockId: string | null }>) {
  const ids = [...new Set(steps.map((s) => s.blockId).filter((x): x is string => !!x))];
  if (!ids.length) return;
  const n = await prisma.block.count({ where: { id: { in: ids }, orgId } });
  if (n !== ids.length) throw new HttpError(400, 'Có Khối không thuộc tổ chức');
}

export async function sequenceRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authMiddleware);
  const P = '/api/v1/automation';

  app.get(`${P}/sequences`, { preHandler: requireGrant('sequence', 'access') }, handle(async (req) => {
    const user = req.user!;
    const scope = await getOwnerScope({ userId: user.id, orgId: user.orgId, legacyRole: user.role, resource: 'sequence' });
    const list = await prisma.automationSequence.findMany({
      where: { orgId: user.orgId, ...applyOwnerScope(scope) },
      orderBy: { updatedAt: 'desc' },
      include: { _count: { select: { sequenceSteps: true } }, createdBy: { select: { fullName: true } } },
    });
    const active = await prisma.careSession.groupBy({
      by: ['sourceSequenceId'],
      where: { orgId: user.orgId, state: 'active', sourceSequenceId: { in: list.map((s) => s.id) } },
      _count: { _all: true },
    });
    const activeMap = new Map(active.map((a) => [a.sourceSequenceId, a._count._all]));
    return list.map((s) => ({ ...s, stepCount: s._count.sequenceSteps, activeSessions: activeMap.get(s.id) ?? 0, rules: parseRules(s.runtimeRules) }));
  }));

  app.get(`${P}/sequences/:id`, { preHandler: requireGrant('sequence', 'access') }, handle(async (req) => {
    const user = req.user!;
    const seq = await prisma.automationSequence.findFirst({
      where: { id: req.params.id, orgId: user.orgId },
      include: { sequenceSteps: { orderBy: { stepOrder: 'asc' }, include: { block: { select: { id: true, name: true, actionType: true, archivedAt: true } } } } },
    });
    if (!seq) throw new HttpError(404, 'Không tìm thấy chuỗi');
    return { ...seq, rules: parseRules(seq.runtimeRules) };
  }));

  const save = async (req: any, existingId?: string) => {
    const user = req.user!;
    const body = req.body ?? {};
    const name = String(body.name ?? '').trim();
    if (!existingId && !name) throw new HttpError(400, 'Tên chuỗi không được trống');
    const steps = body.steps !== undefined ? normalizeSteps(body.steps) : null;
    if (steps) await assertBlocksInOrg(user.orgId, steps);
    const data: Record<string, unknown> = {};
    if (name) data.name = name.slice(0, 200);
    if (body.description !== undefined) data.description = body.description ? String(body.description).slice(0, 2000) : null;
    if (body.rules !== undefined) data.runtimeRules = parseRules(body.rules);
    if (body.enabled !== undefined) data.enabled = !!body.enabled;
    if (steps) data.blockCountCached = steps.filter((s) => s.blockId).length;

    return prisma.$transaction(async (tx) => {
      const seq = existingId
        ? await tx.automationSequence.update({ where: { id: existingId }, data })
        : await tx.automationSequence.create({
            data: { ...(data as any), runtimeRules: data.runtimeRules ?? parseRules({}), orgId: user.orgId, createdById: user.id },
          });
      if (steps) {
        await tx.sequenceStep.deleteMany({ where: { sequenceId: seq.id } });
        if (steps.length) await tx.sequenceStep.createMany({ data: steps.map((s) => ({ ...s, sequenceId: seq.id })) });
      }
      return seq;
    });
  };

  app.post(`${P}/sequences`, { preHandler: requireGrant('sequence', 'create') }, handle((req) => save(req)));

  app.patch(`${P}/sequences/:id`, { preHandler: requireGrant('sequence', 'edit') }, handle(async (req) => {
    const seq = await prisma.automationSequence.findFirst({ where: { id: req.params.id, orgId: req.user!.orgId }, select: { id: true } });
    if (!seq) throw new HttpError(404, 'Không tìm thấy chuỗi');
    // Phiên đang chạy giữ rulesSnapshot cũ; bước mới áp dụng từ bước kế tiếp.
    return save(req, seq.id);
  }));

  app.delete(`${P}/sequences/:id`, { preHandler: requireGrant('sequence', 'delete') }, handle(async (req) => {
    const user = req.user!;
    const seq = await prisma.automationSequence.findFirst({ where: { id: req.params.id, orgId: user.orgId }, select: { id: true } });
    if (!seq) throw new HttpError(404, 'Không tìm thấy chuỗi');
    const sessions = await prisma.careSession.findMany({ where: { sourceSequenceId: seq.id, state: 'active' }, select: { id: true } });
    for (const s of sessions) await closeSession(s.id, 'source_done', 'Chuỗi đã bị xoá');
    await prisma.automationSequence.delete({ where: { id: seq.id } });
    return { ok: true, closedSessions: sessions.length };
  }));

  // Gắn tay khách vào chuỗi (tối đa 500 khách / lần).
  app.post(`${P}/sequences/:id/enroll`, { preHandler: requireGrant('sequence', 'edit') }, handle(async (req) => {
    const user = req.user!;
    const { contactIds, nickId, startDelaySec } = (req.body ?? {}) as { contactIds?: string[]; nickId?: string; startDelaySec?: number };
    const ids = [...new Set(asArray<string>(contactIds))].slice(0, 500);
    if (!ids.length) throw new HttpError(400, 'Chưa chọn khách hàng');
    const owned = await prisma.contact.findMany({ where: { id: { in: ids }, orgId: user.orgId, mergedInto: null }, select: { id: true } });
    const summary: Record<string, number> = { enrolled: 0, existed: 0 };
    for (const c of owned) {
      const r = await enrollContact({
        orgId: user.orgId, sequenceId: req.params.id, contactId: c.id, nickId: nickId || null,
        enrolledByUserId: user.id, startDelaySec: clampInt(startDelaySec, 0, 86_400 * 30, 0),
      });
      const key = r.ok ? (r.existed ? 'existed' : 'enrolled') : r.reason;
      summary[key] = (summary[key] ?? 0) + 1;
      if (!r.ok && (r.reason === 'sequence_not_found' || r.reason === 'sequence_empty' || r.reason === 'sequence_disabled')) {
        throw new HttpError(422, r.reason);
      }
    }
    summary.notFound = ids.length - owned.length;
    return summary;
  }));

  // ── Phiên chăm sóc ──
  app.get(`${P}/care-sessions`, { preHandler: requireGrant('care_session', 'access') }, handle(async (req) => {
    const user = req.user!;
    const q = req.query as Record<string, string>;
    const viewAll = await userHasGrant(user.id, 'care_session', 'view_all');
    const where: any = { orgId: user.orgId };
    if (!viewAll) where.ownerUserId = user.id;
    if (q.state) where.state = q.state;
    if (q.sequenceId) where.sourceSequenceId = q.sequenceId;
    if (q.triggerId) where.sourceTriggerId = q.triggerId;
    if (q.contactId) where.contactId = q.contactId;
    const take = Math.min(Number(q.limit) || 50, 200);
    const skip = (Math.max(Number(q.page) || 1, 1) - 1) * take;
    const [total, rows] = await Promise.all([
      prisma.careSession.count({ where }),
      prisma.careSession.findMany({ where, orderBy: { openedAt: 'desc' }, take, skip }),
    ]);
    const [contacts, nicks, seqs] = await Promise.all([
      prisma.contact.findMany({ where: { id: { in: rows.map((r) => r.contactId) } }, select: { id: true, fullName: true, crmName: true, phone: true, avatarUrl: true } }),
      prisma.zaloAccount.findMany({ where: { id: { in: rows.map((r) => r.nickId) } }, select: { id: true, displayName: true } }),
      prisma.automationSequence.findMany({ where: { id: { in: rows.map((r) => r.sourceSequenceId).filter((x): x is string => !!x) } }, select: { id: true, name: true, _count: { select: { sequenceSteps: true } } } }),
    ]);
    const cm = new Map(contacts.map((c) => [c.id, c]));
    const nm = new Map(nicks.map((n) => [n.id, n]));
    const sm = new Map(seqs.map((s) => [s.id, s]));
    return {
      total,
      items: rows.map((r) => ({
        ...r,
        contact: cm.get(r.contactId) ?? null,
        nick: nm.get(r.nickId) ?? null,
        sequence: r.sourceSequenceId ? { id: r.sourceSequenceId, name: sm.get(r.sourceSequenceId)?.name, stepCount: sm.get(r.sourceSequenceId)?._count.sequenceSteps ?? 0 } : null,
      })),
    };
  }));

  const ownSession = async (req: any) => {
    const user = req.user!;
    const s = await prisma.careSession.findFirst({ where: { id: req.params.id, orgId: user.orgId } });
    if (!s) throw new HttpError(404, 'Không tìm thấy phiên');
    if (s.ownerUserId !== user.id && !(await userHasGrant(user.id, 'care_session', 'view_all'))) throw new HttpError(403, 'Không có quyền');
    return s;
  };

  app.get(`${P}/care-sessions/:id/events`, { preHandler: requireGrant('care_session', 'access') }, handle(async (req) => {
    const s = await ownSession(req);
    return prisma.careSessionEvent.findMany({ where: { sessionId: s.id }, orderBy: { createdAt: 'asc' }, take: 200 });
  }));

  app.post(`${P}/care-sessions/:id/close`, { preHandler: requireGrant('care_session', 'access') }, handle(async (req) => {
    const s = await ownSession(req);
    await closeSession(s.id, 'sale_resolved', 'Sale đóng phiên');
    return { ok: true };
  }));

  app.post(`${P}/care-sessions/:id/pause`, { preHandler: requireGrant('care_session', 'access') }, handle(async (req) => {
    const s = await ownSession(req);
    if (s.state !== 'active') throw new HttpError(409, 'Phiên đã đóng');
    const hours = clampInt(req.body?.hours, 1, 24 * 90, 24);
    const until = new Date(Date.now() + hours * 3_600_000);
    await prisma.careSession.update({ where: { id: s.id }, data: { pausedUntil: until, nextRunAt: s.nextRunAt && s.nextRunAt > until ? s.nextRunAt : until } });
    return { ok: true, pausedUntil: until };
  }));

  app.post(`${P}/care-sessions/:id/resume`, { preHandler: requireGrant('care_session', 'access') }, handle(async (req) => {
    const s = await ownSession(req);
    if (s.state !== 'active') throw new HttpError(409, 'Phiên đã đóng');
    await prisma.careSession.update({ where: { id: s.id }, data: { pausedUntil: null, nextRunAt: new Date() } });
    return { ok: true };
  }));

  // ── Nhật ký automation ──
  app.get(`${P}/events`, { preHandler: requireGrant('trigger', 'access') }, handle(async (req) => {
    const user = req.user!;
    const q = req.query as Record<string, string>;
    const where: any = { orgId: user.orgId };
    if (q.triggerId) where.triggerId = q.triggerId;
    if (q.contactId) where.contactId = q.contactId;
    if (q.eventType) where.eventType = q.eventType;
    return prisma.automationEventLog.findMany({ where, orderBy: { createdAt: 'desc' }, take: Math.min(Number(q.limit) || 100, 500) });
  }));

  logger.info('[ee] sequence routes registered');
}
