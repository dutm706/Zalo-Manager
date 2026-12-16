// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Lead Pool — kho lead chia cho sale.
 *
 * Nguồn lead:
 *   customer_list — khách trong tệp bật "chia vào pool" (shareableToPool) chưa có sale phụ trách
 *   forgotten     — khách bị bỏ quên (không tương tác ≥ N ngày), không ở trạng thái loại trừ
 * Luật: giới hạn lượt/ngày (+ quota thưởng), giãn cách giữa 2 lần nhận, bắt buộc ghi chú
 * trước khi nhận tiếp, tự trả lead quá hạn, khoá tự nhận lại, cooldown sau ghi chú.
 * Nhận lead = khoá hàng contact (FOR UPDATE SKIP LOCKED) → 2 sale bấm cùng lúc không trùng.
 */
import type { FastifyInstance } from 'fastify';
import { prisma } from '../../shared/database/prisma-client.js';
import { logger } from '../../shared/utils/logger.js';
import { authMiddleware } from '../../modules/auth/auth-middleware.js';
import { requireGrant } from '../../modules/rbac/rbac-middleware.js';
import { runSystemQuery } from '../../shared/tenant/tenant-context.js';
import { asArray, clampInt, handle, HttpError, vnDateKey, vnStartOfDay } from '../common.js';

const DEFAULT_GREETINGS = [
  'Dạ em chào {anh_chi} {ten_kh}, em là {ten_em}. Không biết {ac} còn quan tâm sản phẩm bên em không ạ?',
  'Em chào {anh_chi} {ten_kh} ạ! Em là {ten_em}, em liên hệ để hỗ trợ {ac} thêm thông tin ạ.',
  'Dạ {anh_chi} {ten_kh} ơi, em {ten_em} đây ạ. {anh_chi} có cần em tư vấn thêm gì không ạ?',
];

async function getConfig(orgId: string) {
  return (await prisma.leadPoolConfig.findUnique({ where: { orgId } })) ?? (await prisma.leadPoolConfig.create({ data: { orgId } }));
}
type Config = Awaited<ReturnType<typeof getConfig>>;

async function eligibility(orgId: string, userId: string, cfg: Config) {
  const since = vnStartOfDay();
  const [usedToday, bonus, last, pendingNote] = await Promise.all([
    prisma.leadRequest.count({ where: { orgId, requestedByUserId: userId, requestedAt: { gte: since } } }),
    prisma.leadPoolBonusQuota.aggregate({ where: { orgId, userId, dateKey: vnDateKey() }, _sum: { bonusCount: true } }),
    prisma.leadRequest.findFirst({ where: { orgId, requestedByUserId: userId }, orderBy: { requestedAt: 'desc' }, select: { requestedAt: true } }),
    cfg.forceNoteBeforeNext
      ? prisma.leadRequest.findFirst({ where: { orgId, requestedByUserId: userId, releaseReason: null, noteSubmittedAt: null }, select: { id: true } })
      : null,
  ]);
  const limit = cfg.maxRequestsPerDay + (bonus._sum.bonusCount ?? 0);
  const cooldownUntil = last ? new Date(last.requestedAt.getTime() + cfg.cooldownMinutes * 60_000) : null;
  let reason: string | null = null;
  if (!cfg.enabled) reason = 'Lead Pool đang tắt';
  else if (pendingNote) reason = 'Ghi chú lead đang giữ trước khi nhận lead mới';
  else if (usedToday >= limit) reason = `Đã nhận đủ ${limit} lead hôm nay`;
  else if (cooldownUntil && cooldownUntil > new Date()) reason = 'Đang trong thời gian giãn cách';
  return { canRequest: !reason, reason, usedToday, limit, cooldownUntil, pendingNoteLeadId: pendingNote?.id ?? null };
}

/** Chọn + khoá 1 lead theo nguồn. Trả về contactId hoặc null. */
async function pickCandidate(tx: any, orgId: string, userId: string, cfg: Config, source: 'customer_list' | 'forgotten'): Promise<string | null> {
  const excluded = asArray<string>(cfg.excludedStatuses);
  const listIds = asArray<string>(cfg.sourceListIds);
  const requirePhone = cfg.requirePhoneInPool;
  const noteCooldown = new Date(Date.now() - cfg.cooldownAfterNoteDays * 86_400_000);
  const selfLock = new Date(Date.now() - cfg.selfReclaimLockDays * 86_400_000);
  const forgottenBefore = new Date(Date.now() - cfg.forgottenThresholdDays * 86_400_000);

  // Điều kiện chung (lead không bị giữ, không trong cooldown, không bị khoá tự nhận lại).
  const rows: Array<{ id: string }> = source === 'customer_list'
    ? await tx.$queryRaw`
        SELECT c.id FROM contacts c
        JOIN customer_list_entries e ON e.contact_id = c.id
        JOIN customer_lists l ON l.id = e.customer_list_id
        WHERE c.org_id = ${orgId} AND c.merged_into IS NULL AND c.assigned_user_id IS NULL
          AND l.org_id = ${orgId} AND l.archived_at IS NULL AND l.shareable_to_pool = true
          AND (cardinality(${listIds}::text[]) = 0 OR l.id = ANY(${listIds}::text[]))
          AND (${requirePhone} = false OR c.phone_normalized IS NOT NULL)
          AND COALESCE(c.status, '') <> ALL(${excluded}::text[])
          AND (c.status_id IS NULL OR c.status_id <> ALL(${excluded}::text[]))
          AND NOT EXISTS (SELECT 1 FROM lead_requests r WHERE r.contact_id = c.id AND r.release_reason IS NULL AND r.note_submitted_at IS NULL)
          AND NOT EXISTS (SELECT 1 FROM lead_requests r WHERE r.contact_id = c.id AND r.note_submitted_at > ${noteCooldown} AND r.release_reason = 'completed')
          AND NOT EXISTS (SELECT 1 FROM lead_requests r WHERE r.contact_id = c.id AND r.requested_by_user_id = ${userId}
                            AND r.release_reason IN ('manual_return', 'auto_return') AND r.requested_at > ${selfLock})
        ORDER BY e.created_at ASC
        LIMIT 1
        FOR UPDATE OF c SKIP LOCKED`
    : await tx.$queryRaw`
        SELECT c.id FROM contacts c
        WHERE c.org_id = ${orgId} AND c.merged_into IS NULL
          AND (c.assigned_user_id IS NULL OR c.assigned_user_id <> ${userId})
          AND COALESCE(c.last_interaction_at, c.last_activity, c.created_at) < ${forgottenBefore}
          AND (${requirePhone} = false OR c.phone_normalized IS NOT NULL)
          AND COALESCE(c.status, '') <> ALL(${excluded}::text[])
          AND (c.status_id IS NULL OR c.status_id <> ALL(${excluded}::text[]))
          AND NOT EXISTS (SELECT 1 FROM lead_requests r WHERE r.contact_id = c.id AND r.release_reason IS NULL AND r.note_submitted_at IS NULL)
          AND NOT EXISTS (SELECT 1 FROM lead_requests r WHERE r.contact_id = c.id AND r.note_submitted_at > ${noteCooldown} AND r.release_reason = 'completed')
          AND NOT EXISTS (SELECT 1 FROM lead_requests r WHERE r.contact_id = c.id AND r.requested_by_user_id = ${userId}
                            AND r.release_reason IN ('manual_return', 'auto_return') AND r.requested_at > ${selfLock})
        ORDER BY c.lead_score DESC, COALESCE(c.last_interaction_at, c.created_at) ASC
        LIMIT 1
        FOR UPDATE OF c SKIP LOCKED`;
  return rows[0]?.id ?? null;
}

export async function claimLead(orgId: string, userId: string) {
  const cfg = await getConfig(orgId);
  const elig = await eligibility(orgId, userId, cfg);
  if (!elig.canRequest) throw new HttpError(429, elig.reason ?? 'Chưa thể nhận lead');
  const sources = asArray<string>(cfg.enabledSources).filter((s): s is 'customer_list' | 'forgotten' => s === 'customer_list' || s === 'forgotten');
  const ordered = (['customer_list', 'forgotten'] as const).filter((s) => sources.includes(s));

  return prisma.$transaction(async (tx) => {
    for (const source of ordered) {
      const contactId = await pickCandidate(tx, orgId, userId, cfg, source);
      if (!contactId) continue;
      const contact = await tx.contact.findUnique({ where: { id: contactId }, select: { assignedUserId: true, pooledCount: true, phoneNormalized: true, leadScore: true } });
      const round = (contact?.pooledCount ?? 0) + 1;
      await tx.contact.update({ where: { id: contactId }, data: { assignedUserId: userId, pooledCount: round, lastPooledAt: new Date() } });
      const request = await tx.leadRequest.create({
        data: {
          orgId, requestedByUserId: userId, contactId, source, priorityScore: contact?.leadScore ?? 0,
          expiresAt: new Date(Date.now() + cfg.autoReturnAfterMinutes * 60_000),
          previousAssigneeId: contact?.assignedUserId ?? null,
        },
      });
      await tx.leadPoolDistribution.create({
        data: { orgId, contactId, phoneNormalized: contact?.phoneNormalized ?? null, assignedToUserId: userId, source, round, leadRequestId: request.id },
      });
      return request;
    }
    throw new HttpError(404, 'Hiện không còn lead phù hợp trong pool');
  });
}

async function leadView(requestIds: string[]) {
  const reqs = await prisma.leadRequest.findMany({
    where: { id: { in: requestIds } },
    orderBy: { requestedAt: 'desc' },
    include: {
      contact: {
        select: {
          id: true, fullName: true, crmName: true, phone: true, gender: true, avatarUrl: true, source: true, leadScore: true,
          lastInteractionAt: true, notes: true, statusRef: { select: { name: true, color: true } },
          conversations: { where: { deletedAt: null, threadType: 'user' }, select: { id: true, zaloAccountId: true }, take: 3, orderBy: { lastMessageAt: { sort: 'desc', nulls: 'last' } } },
        },
      },
    },
  });
  return reqs;
}

async function releaseLead(requestId: string, reason: 'manual_return' | 'auto_return') {
  const r = await prisma.leadRequest.findUnique({ where: { id: requestId } });
  if (!r || r.releaseReason) return false;
  await prisma.$transaction([
    prisma.leadRequest.update({ where: { id: r.id }, data: { releaseReason: reason, ...(reason === 'auto_return' ? { autoReturnedAt: new Date() } : {}) } }),
    // Chỉ trả nếu lead vẫn đang thuộc sale này (sale có thể đã được giao lại tay).
    prisma.contact.updateMany({ where: { id: r.contactId, assignedUserId: r.requestedByUserId }, data: { assignedUserId: r.previousAssigneeId } }),
  ]);
  return true;
}

/** Cron: tự trả lead quá hạn chưa ghi chú. */
export async function autoReturnExpiredLeads(): Promise<void> {
  await runSystemQuery(async () => {
    const expired = await prisma.leadRequest.findMany({
      where: { releaseReason: null, noteSubmittedAt: null, expiresAt: { lte: new Date() } },
      select: { id: true },
      take: 200,
    });
    let n = 0;
    for (const e of expired) if (await releaseLead(e.id, 'auto_return')) n++;
    if (n) logger.info(`[lead-pool] tự trả ${n} lead quá hạn`);
  });
}

export async function leadPoolRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authMiddleware);
  const P = '/api/v1/lead-pool';

  // ── Sale ──
  app.get(`${P}/me`, handle(async (req) => {
    const user = req.user!;
    const cfg = await getConfig(user.orgId);
    const elig = await eligibility(user.orgId, user.id, cfg);
    const active = await prisma.leadRequest.findMany({
      where: { orgId: user.orgId, requestedByUserId: user.id, releaseReason: null, noteSubmittedAt: null },
      select: { id: true },
    });
    const greetings = asArray<string>(cfg.greetingTemplates).length ? asArray<string>(cfg.greetingTemplates) : DEFAULT_GREETINGS;
    return {
      enabled: cfg.enabled, ...elig, noteMinLength: cfg.noteMinLength, greetings,
      activeLeads: await leadView(active.map((a) => a.id)),
    };
  }));

  app.post(`${P}/request`, handle(async (req) => {
    const user = req.user!;
    const r = await claimLead(user.orgId, user.id);
    return (await leadView([r.id]))[0];
  }));

  app.post(`${P}/requests/:id/note`, handle(async (req) => {
    const user = req.user!;
    const cfg = await getConfig(user.orgId);
    const r = await prisma.leadRequest.findFirst({ where: { id: req.params.id, orgId: user.orgId, requestedByUserId: user.id } });
    if (!r) throw new HttpError(404, 'Không tìm thấy lead');
    if (r.releaseReason) throw new HttpError(409, 'Lead đã được trả / đã ghi chú');
    const content = String(req.body?.content ?? '').trim();
    if (content.length < cfg.noteMinLength) throw new HttpError(400, `Ghi chú tối thiểu ${cfg.noteMinLength} ký tự`);
    await prisma.$transaction([
      prisma.leadRequest.update({ where: { id: r.id }, data: { noteContent: content, noteSubmittedAt: new Date(), releaseReason: 'completed' } }),
      prisma.note.create({ data: { orgId: user.orgId, contactId: r.contactId, authorUserId: user.id, body: `[Lead Pool] ${content}` } }),
    ]);
    return { ok: true };
  }));

  app.post(`${P}/requests/:id/return`, handle(async (req) => {
    const user = req.user!;
    const r = await prisma.leadRequest.findFirst({ where: { id: req.params.id, orgId: user.orgId, requestedByUserId: user.id } });
    if (!r) throw new HttpError(404, 'Không tìm thấy lead');
    if (r.releaseReason && r.releaseReason !== 'completed') throw new HttpError(409, 'Lead đã được trả');
    // Trả sau khi đã ghi chú → bỏ cooldown để sale khác nhận được ngay.
    await prisma.leadRequest.update({ where: { id: r.id }, data: { releaseReason: null } });
    await releaseLead(r.id, 'manual_return');
    return { ok: true };
  }));

  // ── Quản trị ──
  app.get(`${P}/config`, { preHandler: requireGrant('settings', 'access') }, handle(async (req) => getConfig(req.user!.orgId)));

  app.put(`${P}/config`, { preHandler: requireGrant('settings', 'edit') }, handle(async (req) => {
    const user = req.user!;
    const b = req.body ?? {};
    await getConfig(user.orgId);
    const data: Record<string, unknown> = {};
    if (b.enabled !== undefined) data.enabled = !!b.enabled;
    if (b.maxRequestsPerDay !== undefined) data.maxRequestsPerDay = clampInt(b.maxRequestsPerDay, 1, 500, 10);
    if (b.cooldownMinutes !== undefined) data.cooldownMinutes = clampInt(b.cooldownMinutes, 0, 1440, 15);
    if (b.forgottenThresholdDays !== undefined) data.forgottenThresholdDays = clampInt(b.forgottenThresholdDays, 1, 3650, 30);
    if (b.autoReturnAfterMinutes !== undefined) data.autoReturnAfterMinutes = clampInt(b.autoReturnAfterMinutes, 30, 10_080, 1440);
    if (b.requirePhoneInPool !== undefined) data.requirePhoneInPool = !!b.requirePhoneInPool;
    if (b.forceNoteBeforeNext !== undefined) data.forceNoteBeforeNext = !!b.forceNoteBeforeNext;
    if (b.noteMinLength !== undefined) data.noteMinLength = clampInt(b.noteMinLength, 0, 1000, 20);
    if (b.cooldownAfterNoteDays !== undefined) data.cooldownAfterNoteDays = clampInt(b.cooldownAfterNoteDays, 0, 365, 30);
    if (b.selfReclaimLockDays !== undefined) data.selfReclaimLockDays = clampInt(b.selfReclaimLockDays, 0, 365, 7);
    if (b.excludedStatuses !== undefined) data.excludedStatuses = asArray<string>(b.excludedStatuses);
    if (b.enabledSources !== undefined) data.enabledSources = asArray<string>(b.enabledSources).filter((s) => s === 'customer_list' || s === 'forgotten');
    if (b.sourceListIds !== undefined) data.sourceListIds = asArray<string>(b.sourceListIds);
    if (b.greetingTemplates !== undefined) data.greetingTemplates = asArray<string>(b.greetingTemplates).map((s) => String(s).trim()).filter(Boolean).slice(0, 20);
    return prisma.leadPoolConfig.update({ where: { orgId: user.orgId }, data });
  }));

  app.get(`${P}/stats`, { preHandler: requireGrant('settings', 'access') }, handle(async (req) => {
    const user = req.user!;
    const since = vnStartOfDay();
    const [today, holding, users] = await Promise.all([
      prisma.leadRequest.groupBy({ by: ['requestedByUserId'], where: { orgId: user.orgId, requestedAt: { gte: since } }, _count: { _all: true } }),
      prisma.leadRequest.groupBy({ by: ['requestedByUserId'], where: { orgId: user.orgId, releaseReason: null, noteSubmittedAt: null }, _count: { _all: true } }),
      prisma.user.findMany({ where: { orgId: user.orgId, isActive: true }, select: { id: true, fullName: true } }),
    ]);
    const t = new Map(today.map((x) => [x.requestedByUserId, x._count._all]));
    const h = new Map(holding.map((x) => [x.requestedByUserId, x._count._all]));
    return users
      .map((u) => ({ userId: u.id, fullName: u.fullName, today: t.get(u.id) ?? 0, holding: h.get(u.id) ?? 0 }))
      .sort((a, b) => b.today - a.today);
  }));

  app.get(`${P}/distributions`, { preHandler: requireGrant('settings', 'access') }, handle(async (req) => {
    const user = req.user!;
    const q = req.query as Record<string, string>;
    const where: any = { orgId: user.orgId };
    if (q.userId) where.assignedToUserId = q.userId;
    const take = Math.min(Number(q.limit) || 50, 200);
    const skip = (Math.max(Number(q.page) || 1, 1) - 1) * take;
    const [total, items] = await Promise.all([
      prisma.leadPoolDistribution.count({ where }),
      prisma.leadPoolDistribution.findMany({
        where, orderBy: { distributedAt: 'desc' }, take, skip,
        include: { contact: { select: { id: true, fullName: true, crmName: true, phone: true } }, assignedTo: { select: { fullName: true } } },
      }),
    ]);
    const reqIds = items.map((i) => i.leadRequestId).filter((x): x is string => !!x);
    const reqs = await prisma.leadRequest.findMany({ where: { id: { in: reqIds } }, select: { id: true, noteContent: true, releaseReason: true, expiresAt: true } });
    const rm = new Map(reqs.map((r) => [r.id, r]));
    return { total, items: items.map((i) => ({ ...i, request: i.leadRequestId ? rm.get(i.leadRequestId) ?? null : null })) };
  }));

  app.post(`${P}/bonus`, { preHandler: requireGrant('settings', 'edit') }, handle(async (req) => {
    const user = req.user!;
    const { userId, count, reason } = req.body ?? {};
    const target = await prisma.user.findFirst({ where: { id: userId, orgId: user.orgId }, select: { id: true } });
    if (!target) throw new HttpError(404, 'Không tìm thấy nhân viên');
    return prisma.leadPoolBonusQuota.create({
      data: { orgId: user.orgId, userId: target.id, dateKey: vnDateKey(), bonusCount: clampInt(count, 1, 100, 5), grantedByUserId: user.id, reason: reason ? String(reason).slice(0, 500) : null },
    });
  }));
}
