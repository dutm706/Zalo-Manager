// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Trigger — sự kiện tự động đưa khách vào chuỗi chăm sóc.
 *
 * eventType hỗ trợ (lõi đã phát qua automationEventBus):
 *   first_message_received · message_received · keyword_match · friendship_accepted
 *   contact_created · customer_list_entry_created
 * eventFilter: { nickIds?: string[], keywords?: string[], matchMode?: 'contains'|'exact',
 *                listId?: string, allowReenter?: boolean }
 * Mỗi khách chỉ vào 1 trigger 1 lần (trừ khi allowReenter).
 */
import type { FastifyInstance } from 'fastify';
import { prisma } from '../../shared/database/prisma-client.js';
import { logger } from '../../shared/utils/logger.js';
import { authMiddleware } from '../../modules/auth/auth-middleware.js';
import { requireGrant } from '../../modules/rbac/rbac-middleware.js';
import { automationEventBus, type AutomationEvent } from '../../shared/ee-registry/event-bus.js';
import { asArray, asObject, clampInt, handle, HttpError, logAutomationEvent } from '../common.js';
import { enrollContact } from './sequences.js';

export const TRIGGER_EVENTS = [
  'first_message_received',
  'message_received',
  'keyword_match',
  'friendship_accepted',
  'contact_created',
  'customer_list_entry_created',
] as const;

const fold = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().trim();

export function matchKeywords(content: string, keywords: string[], mode: 'contains' | 'exact' = 'contains'): boolean {
  const text = fold(content);
  if (!text) return false;
  return keywords.some((k) => {
    const kw = fold(k);
    if (!kw) return false;
    return mode === 'exact' ? text === kw : text.includes(kw);
  });
}

async function onEvent(evt: AutomationEvent) {
  if (!evt.contactId) return;
  const triggers = await prisma.automationTrigger.findMany({
    where: { orgId: evt.orgId, eventType: evt.type, enabled: true, state: 'active', bindingKind: 'sequence', sequenceId: { not: null } },
  });
  if (!triggers.length) return;
  const p = asObject(evt.payload);
  const nickId: string | null = p.zaloAccountId ?? p.nickId ?? null;
  // Tin nhắn: chỉ hội thoại 1-1 (lõi phát cả tin trong nhóm — không được nhắn riêng thành viên nhóm).
  const isMessageEvent = evt.type.includes('message') || evt.type === 'keyword_match';
  if (isMessageEvent) {
    const conv = p.conversationId
      ? await prisma.conversation.findUnique({ where: { id: String(p.conversationId) }, select: { threadType: true } })
      : null;
    if (conv?.threadType !== 'user') return;
  }

  for (const t of triggers) {
    try {
      const f = asObject(t.eventFilter);
      const nickIds = asArray<string>(f.nickIds);
      if (nickIds.length && (!nickId || !nickIds.includes(nickId))) continue;
      if (evt.type === 'keyword_match' && !matchKeywords(String(p.content ?? ''), asArray<string>(f.keywords), f.matchMode)) continue;
      if (f.listId && p.customerListId !== f.listId) continue;
      if (!f.allowReenter) {
        const seen = await prisma.careSession.count({ where: { sourceTriggerId: t.id, contactId: evt.contactId } });
        if (seen) continue;
      } else {
        const open = await prisma.careSession.count({ where: { sourceTriggerId: t.id, contactId: evt.contactId, state: 'active' } });
        if (open) continue;
      }
      const r = await enrollContact({
        orgId: evt.orgId,
        sequenceId: t.sequenceId!,
        contactId: evt.contactId,
        nickId,
        triggerId: t.id,
        startDelaySec: t.sequenceStartDelaySeconds ?? t.sequenceStartDelayMinutes * 60,
        closeConditions: t.closeConditions,
      });
      if (!r.ok) {
        void logAutomationEvent({ orgId: evt.orgId, triggerId: t.id, contactId: evt.contactId, nickId, eventType: 'trigger_skipped', category: r.reason, summary: `Không vào chuỗi: ${r.reason}` });
      }
    } catch (err) {
      logger.warn(`[ee.trigger] ${t.id} xử lý ${evt.type} lỗi:`, err);
    }
  }
}

export function registerTriggerListeners(): void {
  automationEventBus.onType([...TRIGGER_EVENTS], onEvent);
}

function parseTriggerBody(body: any, partial: boolean) {
  const data: Record<string, unknown> = {};
  if (!partial || body.name !== undefined) {
    const name = String(body.name ?? '').trim();
    if (!name) throw new HttpError(400, 'Tên trigger không được trống');
    data.name = name.slice(0, 200);
  }
  if (!partial || body.eventType !== undefined) {
    if (!TRIGGER_EVENTS.includes(body.eventType)) throw new HttpError(400, 'Loại sự kiện không hỗ trợ');
    data.eventType = body.eventType;
    data.category = body.eventType === 'keyword_match' ? 'keyword' : 'general';
  }
  if (!partial || body.sequenceId !== undefined) {
    if (!body.sequenceId) throw new HttpError(400, 'Chưa chọn chuỗi chăm sóc');
    data.sequenceId = body.sequenceId;
    data.bindingKind = 'sequence';
  }
  if (body.eventFilter !== undefined) {
    const f = asObject(body.eventFilter);
    data.eventFilter = {
      nickIds: asArray<string>(f.nickIds),
      keywords: asArray<string>(f.keywords).map((k) => String(k).trim()).filter(Boolean).slice(0, 100),
      matchMode: f.matchMode === 'exact' ? 'exact' : 'contains',
      listId: f.listId || null,
      allowReenter: !!f.allowReenter,
    };
    if (data.eventType === 'keyword_match' && !(data.eventFilter as any).keywords.length) throw new HttpError(400, 'Cần ít nhất 1 từ khoá');
  }
  if (body.startDelaySeconds !== undefined) data.sequenceStartDelaySeconds = clampInt(body.startDelaySeconds, 0, 86_400 * 7, 0);
  if (body.closeOnStatusIds !== undefined) data.closeConditions = { onStatusIds: asArray<string>(body.closeOnStatusIds) };
  if (body.enabled !== undefined) {
    data.enabled = !!body.enabled;
    data.state = body.enabled ? 'active' : 'paused';
  }
  return data;
}

export async function triggerRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authMiddleware);
  const P = '/api/v1/automation/triggers';

  app.get(P, { preHandler: requireGrant('trigger', 'access') }, handle(async (req) => {
    const user = req.user!;
    const list = await prisma.automationTrigger.findMany({
      where: { orgId: user.orgId, bindingKind: 'sequence' },
      orderBy: { createdAt: 'desc' },
      include: { sequence: { select: { id: true, name: true } } },
    });
    const stats = await prisma.careSession.groupBy({
      by: ['sourceTriggerId', 'state'],
      where: { orgId: user.orgId, sourceTriggerId: { in: list.map((t) => t.id) } },
      _count: { _all: true },
    });
    return list.map((t) => {
      const mine = stats.filter((s) => s.sourceTriggerId === t.id);
      return {
        ...t,
        enrolled: mine.reduce((a, s) => a + s._count._all, 0),
        active: mine.find((s) => s.state === 'active')?._count._all ?? 0,
      };
    });
  }));

  app.post(P, { preHandler: requireGrant('trigger', 'create') }, handle(async (req) => {
    const user = req.user!;
    const data = parseTriggerBody(req.body ?? {}, false);
    const seq = await prisma.automationSequence.count({ where: { id: data.sequenceId as string, orgId: user.orgId } });
    if (!seq) throw new HttpError(400, 'Chuỗi không tồn tại');
    return prisma.automationTrigger.create({
      data: { enabled: true, state: 'active', ...(data as any), orgId: user.orgId, createdById: user.id },
    });
  }));

  app.patch(`${P}/:id`, { preHandler: requireGrant('trigger', 'edit') }, handle(async (req) => {
    const user = req.user!;
    const t = await prisma.automationTrigger.findFirst({ where: { id: req.params.id, orgId: user.orgId } });
    if (!t) throw new HttpError(404, 'Không tìm thấy trigger');
    const data = parseTriggerBody({ eventType: t.eventType, ...req.body }, true);
    if (data.sequenceId) {
      const seq = await prisma.automationSequence.count({ where: { id: data.sequenceId as string, orgId: user.orgId } });
      if (!seq) throw new HttpError(400, 'Chuỗi không tồn tại');
    }
    return prisma.automationTrigger.update({ where: { id: t.id }, data: data as any });
  }));

  app.delete(`${P}/:id`, { preHandler: requireGrant('trigger', 'delete') }, handle(async (req) => {
    const user = req.user!;
    const { count } = await prisma.automationTrigger.deleteMany({ where: { id: req.params.id, orgId: user.orgId, isSystemTrigger: false } });
    if (!count) throw new HttpError(404, 'Không tìm thấy trigger');
    return { ok: true }; // phiên đã tạo vẫn chạy tiếp theo chuỗi (sourceTriggerId → NULL)
  }));
}
