// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Bundle Extension — nạp bởi app.ts (loadExtension). Gồm:
 *   automation  : Khối nội dung, Chuỗi chăm sóc, Trigger, Phiên chăm sóc
 *   marketing   : Chiến dịch gửi hàng loạt + lịch + worker từng nick
 *   lead-pool   : Kho lead chia cho sale
 *   facebook    : Facebook Lead Ads (webhook + kéo định kỳ)
 */
import type { FastifyInstance } from 'fastify';
import type { Server } from 'socket.io';
import { prisma } from '../shared/database/prisma-client.js';
import { logger } from '../shared/utils/logger.js';
import { authMiddleware } from '../modules/auth/auth-middleware.js';
import { requireGrant } from '../modules/rbac/rbac-middleware.js';
import { registerAutomationHooks } from '../shared/ee-registry/automation.js';
import { registerFacebookLeadsImporter } from '../shared/ee-registry/integrations.js';
import { logAutomationEvent } from './common.js';
import { blockRoutes, blockVisibilityWhere, resolveBlockContent } from './automation/blocks.js';
import { renderTemplate, renderTemplateDetailed, shiftStylesForRender } from './automation/template.js';
import { closeSession, registerSequenceListeners, sequenceRoutes } from './automation/sequences.js';
import { registerTriggerListeners, triggerRoutes } from './automation/triggers.js';
import { broadcastRoutes } from './marketing/broadcasts.js';
import { nickWorkers } from './runtime/nick-workers.js';
import { autoReturnExpiredLeads, leadPoolRoutes } from './lead-pool/lead-pool.js';
import { facebookCronTick, facebookRoutes, facebookWebhookRoutes, importFacebookLeads } from './facebook/facebook.js';

const timers: NodeJS.Timeout[] = [];

/** Gọi TRƯỚC khi đăng ký route lõi → lõi (chat send-block, …) dùng được hook thật. */
export async function registerExtensionEarly(_app: FastifyInstance): Promise<void> {
  registerAutomationHooks({
    logEvent: (input) => logAutomationEvent(input),
    isListeningState: (state) => state === 'active' || state === 'paused',
    resolveBlockContent,
    renderTemplate,
    renderTemplateDetailed,
    shiftStylesForRender,
    blockVisibilityWhere,
    respawnNickWorkerIfActive: async (nickId) => nickWorkers.kick(nickId),
    onCustomerBlock: async ({ orgId, contactId, nickId }) => {
      const open = await prisma.careSession.findMany({ where: { orgId, contactId, nickId, state: 'active' }, select: { id: true } });
      for (const s of open) await closeSession(s.id, 'customer_blocked', 'Khách đã chặn nick');
    },
  });
  registerFacebookLeadsImporter((orgId) => importFacebookLeads(orgId));
}

export async function registerExtensionRoutes(app: FastifyInstance): Promise<void> {
  await app.register(blockRoutes);
  await app.register(sequenceRoutes);
  await app.register(triggerRoutes);
  await app.register(broadcastRoutes);
  await app.register(leadPoolRoutes);
  await app.register(facebookRoutes);
  await app.register(facebookWebhookRoutes);
  await app.register(async (r) => {
    r.addHook('preHandler', authMiddleware);
    r.get('/api/v1/marketing/nick-workers', { preHandler: requireGrant('broadcast', 'access') }, async (req) => {
      const nicks = await prisma.zaloAccount.findMany({ where: { orgId: req.user!.orgId }, select: { id: true } });
      const mine = new Set(nicks.map((n) => n.id));
      return nickWorkers.list().filter((w) => mine.has(w.nickId));
    });
  });
}

export async function startExtensionJobs(_app: FastifyInstance, _io: Server): Promise<void> {
  registerSequenceListeners();
  registerTriggerListeners();
  nickWorkers.start();
  const every = (ms: number, fn: () => Promise<void>, name: string) =>
    timers.push(setInterval(() => void fn().catch((err) => logger.error(`[ee:${name}]`, err)), ms));
  every(60_000, autoReturnExpiredLeads, 'lead-pool-auto-return');
  every(15 * 60_000, () => facebookCronTick('pull'), 'fb-pull');
  every(10 * 60_000, () => facebookCronTick('retry'), 'fb-retry');
  logger.info('[ee] extension jobs started');
}

export function stopExtensionJobs(): void {
  for (const t of timers) clearInterval(t);
  nickWorkers.stop();
}
