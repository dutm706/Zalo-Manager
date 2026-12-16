// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Chiến dịch gửi hàng loạt (Broadcast).
 *
 * segmentSpec: { contactIds?, listIds?, statusIds?, tagIds?, nickIds?, onlyFriends?, excludeContactedDays?, allContacts? }
 *   — listIds/contactIds là tập gốc; statusIds/tagIds lọc thêm (AND). Không có tập gốc
 *     thì phải bật allContacts (chống lỡ tay gửi toàn bộ khách).
 * pacing: { hourStart, hourEnd, gapMinSec, gapMaxSec, maxPerNickPerHour }
 * scheduleKind: now | scheduled (scheduledAt) | recurring (recurringSpec { kind: daily|weekly, time: 'HH:mm', weekdays: [0..6] })
 *
 * Bắt đầu chạy = chốt danh sách người nhận vào broadcast_recipients (mỗi khách gán 1 nick),
 * worker từng nick lấy dần và gửi theo nhịp riêng của nick đó.
 */
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { prisma } from '../../shared/database/prisma-client.js';
import { logger } from '../../shared/utils/logger.js';
import { authMiddleware } from '../../modules/auth/auth-middleware.js';
import { requireGrant } from '../../modules/rbac/rbac-middleware.js';
import { getOwnerScope, applyOwnerScope } from '../../modules/rbac/owner-scope.js';
import { zaloRateLimiter } from '../../modules/zalo/zalo-rate-limiter.js';
import { loadBlockSendTarget, sendResolvedMessages } from '../../modules/chat/block-sender.js';
import {
  asArray, asObject, clampInt, handle, HttpError, inHourWindow, randInt, vnStartOfDay, VN_OFFSET_MIN,
} from '../common.js';
import { resolveBlockContent } from '../automation/blocks.js';
import { resolveThread } from '../automation/threads.js';

// ─── Cấu hình ─────────────────────────────────────────────────────────────────
export interface Pacing { hourStart: number; hourEnd: number; gapMinSec: number; gapMaxSec: number; maxPerNickPerHour: number }

export function parsePacing(raw: unknown): Pacing {
  const p = asObject(raw);
  const range = asArray<number>(p.allowedHourRange);
  return {
    hourStart: clampInt(p.hourStart ?? range[0], 0, 23, 8),
    hourEnd: clampInt(p.hourEnd ?? range[1], 1, 24, 21),
    gapMinSec: clampInt(p.gapMinSec ?? p.randomDelayBetweenSends?.min, 10, 3600, 45),
    gapMaxSec: clampInt(p.gapMaxSec ?? p.randomDelayBetweenSends?.max, 10, 7200, 120),
    maxPerNickPerHour: clampInt(p.maxPerNickPerHour, 1, 300, 30),
  };
}

interface Segment {
  contactIds: string[]; listIds: string[]; statusIds: string[]; tagIds: string[]; nickIds: string[];
  onlyFriends: boolean; excludeContactedDays: number; allContacts: boolean;
}

function parseSegment(raw: unknown): Segment {
  const s = asObject(raw);
  return {
    contactIds: asArray<string>(s.contactIds).slice(0, 50_000),
    listIds: asArray<string>(s.listIds),
    statusIds: asArray<string>(s.statusIds),
    tagIds: asArray<string>(s.tagIds),
    nickIds: asArray<string>(s.nickIds),
    onlyFriends: !!s.onlyFriends,
    excludeContactedDays: clampInt(s.excludeContactedDays, 0, 365, 0),
    allContacts: !!s.allContacts,
  };
}

interface RecurringSpec { kind: 'daily' | 'weekly'; time: string; weekdays: number[] }

function parseRecurring(raw: unknown): RecurringSpec | null {
  const r = asObject(raw);
  if (r.kind !== 'daily' && r.kind !== 'weekly') return null;
  const time = /^\d{1,2}:\d{2}$/.test(String(r.time)) ? String(r.time) : '09:00';
  const weekdays = asArray<number>(r.weekdays).map(Number).filter((d) => d >= 0 && d <= 6);
  if (r.kind === 'weekly' && !weekdays.length) return null;
  return { kind: r.kind, time, weekdays };
}

/** Lần chạy kế tiếp (giờ VN) sau thời điểm `from`. */
export function nextRecurringRun(spec: RecurringSpec, from = new Date()): Date {
  const [hh, mm] = spec.time.split(':').map(Number);
  const dayStart = vnStartOfDay(from);
  for (let i = 0; i < 8; i++) {
    const candidate = new Date(dayStart.getTime() + i * 86_400_000 + (hh * 60 + mm) * 60_000);
    const vnWeekday = new Date(candidate.getTime() + VN_OFFSET_MIN * 60_000).getUTCDay();
    if (candidate > from && (spec.kind === 'daily' || spec.weekdays.includes(vnWeekday))) return candidate;
  }
  return new Date(from.getTime() + 86_400_000);
}

// ─── Chọn người nhận ─────────────────────────────────────────────────────────
async function segmentContactIds(orgId: string, seg: Segment): Promise<string[]> {
  const base: string[][] = [];
  if (seg.contactIds.length) base.push(seg.contactIds);
  if (seg.listIds.length) {
    const entries = await prisma.customerListEntry.findMany({
      where: { customerListId: { in: seg.listIds }, customerList: { orgId }, contactId: { not: null } },
      select: { contactId: true },
    });
    base.push(entries.map((e) => e.contactId!));
  }
  if (!base.length && !seg.allContacts) throw new HttpError(400, 'Chọn tệp khách hàng / danh sách khách, hoặc bật "Toàn bộ khách hàng"');

  const where: any = { orgId, mergedInto: null, consentStatus: { not: 'revoked' } };
  if (base.length) where.id = { in: [...new Set(base.flat())] };
  if (seg.statusIds.length) where.statusId = { in: seg.statusIds };
  if (seg.tagIds.length) where.tagAssignments = { some: { tagId: { in: seg.tagIds }, removedAt: null } };
  if (seg.excludeContactedDays > 0) {
    where.OR = [{ lastOutboundAt: null }, { lastOutboundAt: { lt: new Date(Date.now() - seg.excludeContactedDays * 86_400_000) } }];
  }
  const rows = await prisma.contact.findMany({ where, select: { id: true }, take: 100_000 });
  return rows.map((r) => r.id);
}

interface Assignment { contactId: string; nickId: string; conversationId: string | null }

/** Gán mỗi khách 1 nick: ưu tiên hội thoại gần nhất, chia đều khi khách có nhiều nick. */
async function assignNicks(orgId: string, contactIds: string[], seg: Segment): Promise<{ assigned: Assignment[]; unreachable: number }> {
  const nickFilter = seg.nickIds.length ? { in: seg.nickIds } : undefined;
  const load = new Map<string, number>();
  const assigned: Assignment[] = [];
  for (let i = 0; i < contactIds.length; i += 1000) {
    const chunk = contactIds.slice(i, i + 1000);
    const [convs, friends] = await Promise.all([
      prisma.conversation.findMany({
        where: {
          orgId, contactId: { in: chunk }, threadType: 'user', isVirtual: false, deletedAt: null,
          externalThreadId: { not: null }, zaloAccount: { archivedAt: null }, ...(nickFilter ? { zaloAccountId: nickFilter } : {}),
        },
        select: { id: true, contactId: true, zaloAccountId: true, lastMessageAt: true },
      }),
      prisma.friend.findMany({
        where: {
          orgId, contactId: { in: chunk }, removedAt: null, zaloUidInNick: { not: '' },
          zaloAccount: { archivedAt: null }, ...(nickFilter ? { zaloAccountId: nickFilter } : {}),
          ...(seg.onlyFriends ? { friendshipStatus: 'accepted' } : {}),
        },
        select: { contactId: true, zaloAccountId: true },
      }),
    ]);
    const friendNicks = new Map<string, Set<string>>();
    for (const f of friends) {
      if (!friendNicks.has(f.contactId)) friendNicks.set(f.contactId, new Set());
      friendNicks.get(f.contactId)!.add(f.zaloAccountId);
    }
    const convsBy = new Map<string, typeof convs>();
    for (const c of convs) {
      if (!c.contactId) continue;
      if (seg.onlyFriends && !friendNicks.get(c.contactId)?.has(c.zaloAccountId)) continue;
      if (!convsBy.has(c.contactId)) convsBy.set(c.contactId, []);
      convsBy.get(c.contactId)!.push(c);
    }
    for (const contactId of chunk) {
      const options: Array<{ nickId: string; conversationId: string | null; recency: number }> = (convsBy.get(contactId) ?? []).map((c) => ({
        nickId: c.zaloAccountId, conversationId: c.id, recency: c.lastMessageAt?.getTime() ?? 0,
      }));
      for (const nickId of friendNicks.get(contactId) ?? []) {
        if (!options.some((o) => o.nickId === nickId)) options.push({ nickId, conversationId: null, recency: -1 });
      }
      if (!options.length) continue;
      // Ít tải nhất trước, cùng tải thì hội thoại gần đây hơn.
      options.sort((a, b) => (load.get(a.nickId) ?? 0) - (load.get(b.nickId) ?? 0) || b.recency - a.recency);
      const pick = options[0];
      load.set(pick.nickId, (load.get(pick.nickId) ?? 0) + 1);
      assigned.push({ contactId, nickId: pick.nickId, conversationId: pick.conversationId });
    }
  }
  return { assigned, unreachable: contactIds.length - assigned.length };
}

export async function previewAudience(orgId: string, segRaw: unknown) {
  const seg = parseSegment(segRaw);
  const ids = await segmentContactIds(orgId, seg);
  const { assigned, unreachable } = await assignNicks(orgId, ids, seg);
  const perNick: Record<string, number> = {};
  for (const a of assigned) perNick[a.nickId] = (perNick[a.nickId] ?? 0) + 1;
  const nicks = await prisma.zaloAccount.findMany({ where: { id: { in: Object.keys(perNick) } }, select: { id: true, displayName: true, status: true } });
  return {
    matched: ids.length,
    reachable: assigned.length,
    unreachable,
    perNick: nicks.map((n) => ({ nickId: n.id, name: n.displayName, status: n.status, count: perNick[n.id] })),
  };
}

const runNoOf = (b: { workerStats: unknown }) => Number(asObject(b.workerStats).runNo) || 1;

/** Chốt người nhận cho 1 lượt chạy và chuyển sang running. */
export async function materialize(broadcastId: string): Promise<number> {
  const b = await prisma.automationBroadcast.findUnique({ where: { id: broadcastId } });
  if (!b) return 0;
  const seg = parseSegment(b.segmentSpec);
  const ids = await segmentContactIds(b.orgId, seg).catch(() => [] as string[]);
  const { assigned } = await assignNicks(b.orgId, ids, seg);
  const stats = asObject(b.workerStats);
  const runNo = (Number(stats.runNo) || 0) + 1;
  for (let i = 0; i < assigned.length; i += 1000) {
    await prisma.broadcastRecipient.createMany({
      data: assigned.slice(i, i + 1000).map((a) => ({ id: randomUUID(), orgId: b.orgId, broadcastId: b.id, runNo, ...a })),
      skipDuplicates: true,
    });
  }
  await prisma.automationBroadcast.update({
    where: { id: b.id },
    data: {
      state: 'running', startedAt: new Date(), completedAt: null, totalRecipients: assigned.length,
      sentCount: 0, deliveredCount: 0, failedCount: 0, resumeCursor: null,
      workerStats: { ...stats, runNo, lastRunAt: new Date().toISOString() },
    },
  });
  logger.info(`[ee.broadcast] "${b.name}" lượt ${runNo}: ${assigned.length} người nhận`);
  return assigned.length;
}

/** materialize có bảo vệ: lỗi → đưa về fallbackState kèm lỗi, không kẹt ở 'materializing'. */
async function safeMaterialize(broadcastId: string, fallbackState: string): Promise<number> {
  try {
    return await materialize(broadcastId);
  } catch (err: any) {
    logger.error(`[ee.broadcast] materialize ${broadcastId} lỗi:`, err);
    const b = await prisma.automationBroadcast.findUnique({ where: { id: broadcastId }, select: { workerStats: true } });
    await prisma.automationBroadcast.update({
      where: { id: broadcastId },
      data: { state: fallbackState, workerStats: { ...asObject(b?.workerStats), lastError: String(err?.message ?? err) } },
    });
    return 0;
  }
}

async function finalizeIfDone(broadcastId: string): Promise<void> {
  const b = await prisma.automationBroadcast.findUnique({ where: { id: broadcastId } });
  if (!b || b.state !== 'running') return;
  const left = await prisma.broadcastRecipient.count({ where: { broadcastId, runNo: runNoOf(b), status: { in: ['pending', 'sending'] } } });
  if (left) return;
  const spec = b.scheduleKind === 'recurring' ? parseRecurring(b.recurringSpec) : null;
  await prisma.automationBroadcast.update({
    where: { id: b.id },
    data: spec
      ? { state: 'scheduled', completedAt: new Date(), scheduledAt: nextRecurringRun(spec) }
      : { state: 'completed', completedAt: new Date() },
  });
}

// ─── Worker API (gọi từ nick-workers) ────────────────────────────────────────
/** Các chiến dịch đang chạy có việc cho nick này và đang trong khung giờ / chưa chạm trần giờ. */
async function openBroadcastsForNick(nickId: string): Promise<Map<string, Pacing>> {
  const rows = await prisma.$queryRaw<Array<{ id: string; pacing: unknown }>>`
    SELECT DISTINCT b.id, b.pacing FROM broadcast_recipients r
    JOIN automation_broadcasts b ON b.id = r.broadcast_id
    WHERE r.nick_id = ${nickId} AND r.status = 'pending' AND b.state = 'running'`;
  const open = new Map<string, Pacing>();
  for (const r of rows) {
    const pacing = parsePacing(r.pacing);
    if (!inHourWindow(pacing.hourStart, pacing.hourEnd)) continue;
    const lastHour = await prisma.broadcastRecipient.count({
      where: { broadcastId: r.id, nickId, status: { in: ['sent', 'failed'] }, sentAt: { gte: new Date(Date.now() - 3_600_000) } },
    });
    if (lastHour < pacing.maxPerNickPerHour) open.set(r.id, pacing);
  }
  return open;
}

export async function hasPendingBroadcastWork(nickId: string): Promise<boolean> {
  return (await openBroadcastsForNick(nickId)).size > 0;
}

export async function claimRecipient(nickId: string): Promise<{ id: string; pacing: Pacing } | null> {
  const open = await openBroadcastsForNick(nickId);
  if (!open.size) return null;
  const ids = [...open.keys()];
  const rows = await prisma.$queryRaw<Array<{ id: string; broadcast_id: string }>>`
    UPDATE broadcast_recipients SET status = 'sending', locked_at = NOW()
    WHERE id = (
      SELECT r.id FROM broadcast_recipients r
      JOIN automation_broadcasts b ON b.id = r.broadcast_id
      WHERE r.nick_id = ${nickId} AND r.status = 'pending' AND r.broadcast_id = ANY(${ids})
        AND r.run_no = COALESCE((b.worker_stats->>'runNo')::int, 1)
      ORDER BY r.created_at ASC
      LIMIT 1
      FOR UPDATE OF r SKIP LOCKED
    )
    RETURNING id, broadcast_id`;
  const row = rows[0];
  return row ? { id: row.id, pacing: open.get(row.broadcast_id)! } : null;
}

/** Gửi cho 1 người nhận. backoffSec > 0 → nick nên nghỉ (hết quota / mất kết nối). */
export async function runRecipient(recipientId: string, pacing: Pacing): Promise<{ sent: boolean; gapSec: number; backoffSec: number }> {
  const rec = await prisma.broadcastRecipient.findUnique({ where: { id: recipientId }, include: { broadcast: true } });
  if (!rec) return { sent: false, gapSec: 0, backoffSec: 0 };
  const b = rec.broadcast;
  const release = () => prisma.broadcastRecipient.update({ where: { id: rec.id }, data: { status: 'pending', lockedAt: null } });
  const finish = async (status: 'sent' | 'failed' | 'skipped', error?: string) => {
    await prisma.broadcastRecipient.update({ where: { id: rec.id }, data: { status, error: error?.slice(0, 500) ?? null, sentAt: new Date(), lockedAt: null } });
    const inc = status === 'sent' ? { sentCount: { increment: 1 }, deliveredCount: { increment: 1 } } : status === 'failed' ? { failedCount: { increment: 1 } } : null;
    if (inc) await prisma.automationBroadcast.update({ where: { id: b.id }, data: inc });
    await finalizeIfDone(b.id);
  };

  if (b.state !== 'running') {
    await release();
    return { sent: false, gapSec: 0, backoffSec: 0 };
  }
  const quota = await zaloRateLimiter.checkLimits(rec.nickId, 'message');
  if (!quota.allowed) {
    await release();
    return { sent: false, gapSec: 0, backoffSec: 3600 };
  }
  const block = await prisma.block.findUnique({ where: { id: b.blockId } });
  const resolved = block && !block.archivedAt ? resolveBlockContent(block.actionType, asObject(block.content)) : null;
  if (!block || !resolved?.ok) {
    await finish('failed', 'Khối nội dung không hợp lệ hoặc đã lưu trữ');
    return { sent: false, gapSec: 0, backoffSec: 0 };
  }
  let conversationId = rec.conversationId;
  if (!conversationId) {
    const t = await resolveThread(rec.orgId, rec.contactId, { allowedNickIds: [rec.nickId] }).catch(() => null);
    conversationId = t?.conversationId ?? null;
  }
  if (!conversationId) {
    await finish('skipped', 'Không có hội thoại Zalo với khách trên nick này');
    return { sent: false, gapSec: 0, backoffSec: 0 };
  }
  const target = await loadBlockSendTarget(conversationId);
  if (!target.ok) {
    if (target.error === 'nick_not_connected') {
      await release();
      return { sent: false, gapSec: 0, backoffSec: 300 };
    }
    await finish('skipped', target.error);
    return { sent: false, gapSec: 0, backoffSec: 0 };
  }
  const res = await sendResolvedMessages(target.target, resolved.resolved, {
    sender: { kind: 'bot_automation', name: `Chiến dịch: ${b.name}`, detail: block.name, blockId: block.id },
    sentVia: 'automation',
    userId: null,
  });
  await finish(res.sentCount > 0 ? 'sent' : 'failed', res.errors[0]?.message);
  if (res.sentCount > 0) {
    await prisma.block.update({ where: { id: block.id }, data: { usageCount: { increment: 1 }, lastUsedAt: new Date() } }).catch(() => {});
  }
  return { sent: true, gapSec: randInt(pacing.gapMinSec, pacing.gapMaxSec), backoffSec: 0 };
}

/** Tick định kỳ: kích hoạt chiến dịch đến giờ, gỡ khoá treo, đóng chiến dịch đã xong. */
export async function broadcastSchedulerTick(): Promise<void> {
  const due = await prisma.automationBroadcast.findMany({
    where: { state: 'scheduled', scheduledAt: { lte: new Date() } },
    select: { id: true },
    take: 20,
  });
  for (const d of due) {
    // Chuyển trạng thái có điều kiện để 2 tick song song không chạy trùng.
    const { count } = await prisma.automationBroadcast.updateMany({ where: { id: d.id, state: 'scheduled' }, data: { state: 'materializing' } });
    if (count) await safeMaterialize(d.id, 'paused');
  }
  // 'sending' treo > 15 phút (crash giữa chừng) → đánh lỗi, KHÔNG gửi lại (tránh trùng tin).
  await prisma.broadcastRecipient.updateMany({
    where: { status: 'sending', lockedAt: { lt: new Date(Date.now() - 15 * 60_000) } },
    data: { status: 'failed', error: 'Gián đoạn khi đang gửi (không gửi lại để tránh trùng)', lockedAt: null },
  });
  const running = await prisma.automationBroadcast.findMany({ where: { state: 'running' }, select: { id: true } });
  for (const r of running) await finalizeIfDone(r.id);
}

// ─── Routes ───────────────────────────────────────────────────────────────────
function parseBody(body: any, partial: boolean) {
  const data: Record<string, unknown> = {};
  if (!partial || body.name !== undefined) {
    const name = String(body.name ?? '').trim();
    if (!name) throw new HttpError(400, 'Tên chiến dịch không được trống');
    data.name = name.slice(0, 200);
  }
  if (body.description !== undefined) data.description = body.description ? String(body.description).slice(0, 2000) : null;
  if (!partial || body.blockId !== undefined) {
    if (!body.blockId) throw new HttpError(400, 'Chưa chọn Khối nội dung');
    data.blockId = body.blockId;
  }
  if (!partial || body.segmentSpec !== undefined) data.segmentSpec = parseSegment(body.segmentSpec);
  if (body.pacing !== undefined || !partial) data.pacing = parsePacing(body.pacing);
  if (body.scheduleKind !== undefined || !partial) {
    const kind = ['now', 'scheduled', 'recurring'].includes(body.scheduleKind) ? body.scheduleKind : 'now';
    data.scheduleKind = kind;
    data.scheduledAt = kind === 'scheduled' && body.scheduledAt ? new Date(body.scheduledAt) : null;
    data.recurringSpec = kind === 'recurring' ? parseRecurring(body.recurringSpec) : null;
    if (kind === 'scheduled' && (!data.scheduledAt || isNaN((data.scheduledAt as Date).getTime()))) throw new HttpError(400, 'Thời gian hẹn không hợp lệ');
    if (kind === 'recurring' && !data.recurringSpec) throw new HttpError(400, 'Lịch lặp không hợp lệ');
  }
  return data;
}

export async function broadcastRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authMiddleware);
  const P = '/api/v1/marketing/broadcasts';

  const load = async (req: any) => {
    const b = await prisma.automationBroadcast.findFirst({ where: { id: req.params.id, orgId: req.user!.orgId } });
    if (!b) throw new HttpError(404, 'Không tìm thấy chiến dịch');
    return b;
  };
  const assertBlock = async (orgId: string, blockId: unknown) => {
    if (blockId && !(await prisma.block.count({ where: { id: blockId as string, orgId, archivedAt: null } }))) throw new HttpError(400, 'Khối không tồn tại');
  };

  app.get(P, { preHandler: requireGrant('broadcast', 'access') }, handle(async (req) => {
    const user = req.user!;
    const scope = await getOwnerScope({ userId: user.id, orgId: user.orgId, legacyRole: user.role, resource: 'broadcast' });
    const list = await prisma.automationBroadcast.findMany({
      where: { orgId: user.orgId, ...applyOwnerScope(scope) },
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: { createdBy: { select: { fullName: true } } },
    });
    const blocks = await prisma.block.findMany({ where: { id: { in: list.map((b) => b.blockId) } }, select: { id: true, name: true } });
    const bm = new Map(blocks.map((b) => [b.id, b.name]));
    return list.map((b) => ({ ...b, blockName: bm.get(b.blockId) ?? null, runNo: runNoOf(b) }));
  }));

  app.post(`${P}/preview-audience`, { preHandler: requireGrant('broadcast', 'access') }, handle((req) => previewAudience(req.user!.orgId, req.body?.segmentSpec)));

  app.get(`${P}/:id`, { preHandler: requireGrant('broadcast', 'access') }, handle(async (req) => {
    const b = await load(req);
    const runNo = runNoOf(b);
    const [byStatus, byNick, block] = await Promise.all([
      prisma.broadcastRecipient.groupBy({ by: ['status'], where: { broadcastId: b.id, runNo }, _count: { _all: true } }),
      prisma.broadcastRecipient.groupBy({ by: ['nickId', 'status'], where: { broadcastId: b.id, runNo }, _count: { _all: true } }),
      prisma.block.findUnique({ where: { id: b.blockId }, select: { id: true, name: true, content: true } }),
    ]);
    const nicks = await prisma.zaloAccount.findMany({ where: { id: { in: [...new Set(byNick.map((n) => n.nickId))] } }, select: { id: true, displayName: true, status: true } });
    return {
      ...b, runNo, block,
      statusCounts: Object.fromEntries(byStatus.map((s) => [s.status, s._count._all])),
      perNick: nicks.map((n) => ({
        nickId: n.id, name: n.displayName, status: n.status,
        counts: Object.fromEntries(byNick.filter((x) => x.nickId === n.id).map((x) => [x.status, x._count._all])),
      })),
    };
  }));

  app.get(`${P}/:id/recipients`, { preHandler: requireGrant('broadcast', 'access') }, handle(async (req) => {
    const b = await load(req);
    const q = req.query as Record<string, string>;
    const where: any = { broadcastId: b.id, runNo: runNoOf(b) };
    if (q.status) where.status = q.status;
    const take = Math.min(Number(q.limit) || 50, 200);
    const skip = (Math.max(Number(q.page) || 1, 1) - 1) * take;
    const [total, rows] = await Promise.all([
      prisma.broadcastRecipient.count({ where }),
      prisma.broadcastRecipient.findMany({ where, orderBy: { createdAt: 'asc' }, take, skip }),
    ]);
    const contacts = await prisma.contact.findMany({ where: { id: { in: rows.map((r) => r.contactId) } }, select: { id: true, fullName: true, crmName: true, phone: true } });
    const cm = new Map(contacts.map((c) => [c.id, c]));
    return { total, items: rows.map((r) => ({ ...r, contact: cm.get(r.contactId) ?? null })) };
  }));

  app.post(P, { preHandler: requireGrant('broadcast', 'create') }, handle(async (req) => {
    const user = req.user!;
    const data = parseBody(req.body ?? {}, false);
    await assertBlock(user.orgId, data.blockId);
    return prisma.automationBroadcast.create({ data: { ...(data as any), orgId: user.orgId, createdById: user.id, state: 'draft' } });
  }));

  app.patch(`${P}/:id`, { preHandler: requireGrant('broadcast', 'edit') }, handle(async (req) => {
    const b = await load(req);
    const data = parseBody(req.body ?? {}, true);
    if (b.state === 'running' && (data.segmentSpec || data.blockId)) throw new HttpError(409, 'Tạm dừng chiến dịch trước khi đổi nội dung / tệp khách');
    await assertBlock(b.orgId, data.blockId);
    return prisma.automationBroadcast.update({ where: { id: b.id }, data: data as any });
  }));

  app.delete(`${P}/:id`, { preHandler: requireGrant('broadcast', 'delete') }, handle(async (req) => {
    const b = await load(req);
    if (b.state === 'running') throw new HttpError(409, 'Dừng chiến dịch trước khi xoá');
    await prisma.automationBroadcast.delete({ where: { id: b.id } });
    return { ok: true };
  }));

  app.post(`${P}/:id/duplicate`, { preHandler: requireGrant('broadcast', 'create') }, handle(async (req) => {
    const b = await load(req);
    return prisma.automationBroadcast.create({
      data: {
        orgId: b.orgId, name: `${b.name} (bản sao)`.slice(0, 200), description: b.description, blockId: b.blockId,
        segmentSpec: b.segmentSpec as any, pacing: b.pacing as any, scheduleKind: b.scheduleKind,
        recurringSpec: (b.recurringSpec ?? undefined) as any, createdById: req.user!.id, state: 'draft',
      },
    });
  }));

  app.post(`${P}/:id/start`, { preHandler: requireGrant('broadcast', 'edit') }, handle(async (req) => {
    const b = await load(req);
    if (!['draft', 'completed', 'cancelled'].includes(b.state)) throw new HttpError(409, `Chiến dịch đang ở trạng thái ${b.state}`);
    if (b.scheduleKind === 'scheduled') {
      if (!b.scheduledAt || b.scheduledAt <= new Date()) throw new HttpError(400, 'Thời gian hẹn phải ở tương lai');
      await prisma.automationBroadcast.update({ where: { id: b.id }, data: { state: 'scheduled' } });
      return { ok: true, state: 'scheduled', scheduledAt: b.scheduledAt };
    }
    if (b.scheduleKind === 'recurring') {
      const spec = parseRecurring(b.recurringSpec);
      if (!spec) throw new HttpError(400, 'Lịch lặp không hợp lệ');
      const at = nextRecurringRun(spec);
      await prisma.automationBroadcast.update({ where: { id: b.id }, data: { state: 'scheduled', scheduledAt: at } });
      return { ok: true, state: 'scheduled', scheduledAt: at };
    }
    await prisma.automationBroadcast.update({ where: { id: b.id }, data: { state: 'materializing' } });
    const total = await safeMaterialize(b.id, b.state);
    if (!total) {
      await prisma.automationBroadcast.updateMany({ where: { id: b.id, state: 'running' }, data: { state: 'completed', completedAt: new Date() } });
      throw new HttpError(422, 'Không có khách nào nhắn được qua Zalo trong tệp đã chọn');
    }
    return { ok: true, state: 'running', totalRecipients: total };
  }));

  app.post(`${P}/:id/pause`, { preHandler: requireGrant('broadcast', 'edit') }, handle(async (req) => {
    const b = await load(req);
    if (b.state !== 'running' && b.state !== 'scheduled') throw new HttpError(409, 'Chỉ tạm dừng được chiến dịch đang chạy / đã hẹn');
    await prisma.automationBroadcast.update({ where: { id: b.id }, data: { state: 'paused', workerStats: { ...asObject(b.workerStats), pausedFrom: b.state } } });
    return { ok: true };
  }));

  app.post(`${P}/:id/resume`, { preHandler: requireGrant('broadcast', 'edit') }, handle(async (req) => {
    const b = await load(req);
    if (b.state !== 'paused') throw new HttpError(409, 'Chiến dịch không ở trạng thái tạm dừng');
    const back = asObject(b.workerStats).pausedFrom === 'scheduled' ? 'scheduled' : 'running';
    await prisma.automationBroadcast.update({ where: { id: b.id }, data: { state: back } });
    return { ok: true, state: back };
  }));

  app.post(`${P}/:id/cancel`, { preHandler: requireGrant('broadcast', 'edit') }, handle(async (req) => {
    const b = await load(req);
    if (['completed', 'cancelled', 'draft'].includes(b.state)) throw new HttpError(409, 'Chiến dịch không chạy');
    await prisma.automationBroadcast.update({ where: { id: b.id }, data: { state: 'cancelled', completedAt: new Date() } });
    const { count } = await prisma.broadcastRecipient.updateMany({ where: { broadcastId: b.id, status: 'pending' }, data: { status: 'skipped', error: 'Chiến dịch bị huỷ' } });
    return { ok: true, skipped: count };
  }));
}
