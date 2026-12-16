// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Facebook Lead Ads — tự kéo lead từ form quảng cáo vào Tệp khách hàng.
 *
 * Luồng: kết nối Page (token người dùng → token Page dài hạn, đăng ký webhook leadgen)
 *   → map Form → Tệp khách hàng (+ map trường) → lead về qua webhook (realtime) hoặc
 *   job kéo định kỳ (dự phòng + kéo lead cũ) → tạo/gộp Contact theo SĐT → chia sale
 *   xoay vòng theo trọng số → thêm dòng vào Tệp (kèm thông tin ad/campaign) → tìm Zalo.
 * Idempotent theo leadgen_id (bảng facebook_lead_events).
 */
import type { FastifyInstance } from 'fastify';
import { createHmac, randomBytes, timingSafeEqual, randomUUID } from 'node:crypto';
import { prisma } from '../../shared/database/prisma-client.js';
import { logger } from '../../shared/utils/logger.js';
import { config } from '../../config/index.js';
import { authMiddleware } from '../../modules/auth/auth-middleware.js';
import { requireGrant } from '../../modules/rbac/rbac-middleware.js';
import { runSystemQuery } from '../../shared/tenant/tenant-context.js';
import { encrypt, decrypt } from '../../shared/crypto/aes-gcm.js';
import { normalizePhone } from '../../shared/utils/phone.js';
import { safeContactCreate } from '../../shared/database/safe-contact-write.js';
import { parseMappedRows } from '../../modules/lists/list-import-service.js';
import { recomputeListCounters } from '../../modules/lists/list-entry-routes.js';
import { kickoffEnrichment } from '../../modules/lists/list-enrichment-service.js';
import { sendSystemNotificationToUser } from '../../modules/system-notifications/system-notify-service.js';
import type { SyncResult } from '../../shared/ee-registry/integrations.js';
import { asArray, asObject, handle, HttpError } from '../common.js';

const GRAPH = `https://graph.facebook.com/${process.env.FB_GRAPH_API_VERSION || 'v23.0'}`;
const LEAD_FIELDS = 'id,created_time,field_data,ad_id,ad_name,adset_id,adset_name,campaign_id,campaign_name,form_id,platform,is_organic';
const MAX_RETRY = 5;

// ─── Cấu hình app + mã hoá token ─────────────────────────────────────────────
function encKey(): string {
  const k = process.env.FB_TOKEN_ENC_KEY || config.encryptionKey;
  if (!/^[0-9a-fA-F]{64}$/.test(k ?? '')) throw new HttpError(500, 'Thiếu FB_TOKEN_ENC_KEY / ENCRYPTION_KEY dạng 64 ký tự hex');
  return k;
}
const encToken = (t: string) => encrypt(t, encKey());
const decToken = (t: string) => decrypt(t, encKey());

interface AppCreds { appId: string | null; appSecret: string | null; verifyToken: string | null }

async function appCreds(orgId: string): Promise<AppCreds> {
  const cfg = await prisma.facebookAppConfig.findUnique({ where: { orgId } });
  let secret: string | null = null;
  if (cfg?.appSecretEnc) {
    try { secret = decToken(cfg.appSecretEnc); } catch { secret = null; }
  }
  return {
    appId: cfg?.appId || process.env.FB_APP_ID || null,
    appSecret: secret || process.env.FB_APP_SECRET || null,
    verifyToken: cfg?.webhookVerifyToken || process.env.FB_WEBHOOK_VERIFY_TOKEN || null,
  };
}

// ─── Graph API ────────────────────────────────────────────────────────────────
async function graph<T = any>(path: string, token: string, opts: { params?: Record<string, string>; method?: 'GET' | 'POST' | 'DELETE'; appSecret?: string | null } = {}): Promise<T> {
  const url = new URL(path.startsWith('http') ? path : `${GRAPH}/${path.replace(/^\//, '')}`);
  for (const [k, v] of Object.entries(opts.params ?? {})) url.searchParams.set(k, v);
  if (!url.searchParams.has('access_token')) url.searchParams.set('access_token', token);
  if (opts.appSecret) url.searchParams.set('appsecret_proof', createHmac('sha256', opts.appSecret).update(token).digest('hex'));
  const res = await fetch(url, { method: opts.method ?? 'GET', signal: AbortSignal.timeout(20_000) });
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok || body.error) {
    const msg = body?.error?.message ?? `HTTP ${res.status}`;
    throw new HttpError(502, `Facebook: ${msg}`, String(body?.error?.code ?? res.status));
  }
  return body as T;
}

async function pageToken(pageConnectionId: string): Promise<{ token: string; pageId: string; orgId: string }> {
  const pc = await prisma.facebookPageConnection.findUnique({ where: { id: pageConnectionId } });
  if (!pc) throw new HttpError(404, 'Không tìm thấy Page');
  return { token: decToken(pc.accessTokenEnc), pageId: pc.pageId, orgId: pc.orgId };
}

// ─── Xử lý lead ──────────────────────────────────────────────────────────────
interface ParsedLead { name: string | null; phone: string | null; email: string | null; note: string; answers: Record<string, string> }

const DEFAULT_MAP: Record<string, 'name' | 'phone' | 'email'> = {
  full_name: 'name', name: 'name', 'họ_và_tên': 'name', phone_number: 'phone', phone: 'phone', 'số_điện_thoại': 'phone', email: 'email',
};

export function parseLeadFields(fieldData: unknown, fieldMap: Record<string, string>): ParsedLead {
  const out: ParsedLead = { name: null, phone: null, email: null, note: '', answers: {} };
  let first = '';
  let last = '';
  const notes: string[] = [];
  for (const f of asArray<{ name: string; values?: string[] }>(fieldData)) {
    const value = (f.values ?? []).join(', ').trim();
    if (!value) continue;
    const role = fieldMap[f.name] ?? DEFAULT_MAP[f.name.toLowerCase()];
    if (role === 'ignore') continue;
    if (role === 'name') out.name = value;
    else if (role === 'phone') out.phone = value;
    else if (role === 'email') out.email = value;
    else if (f.name === 'first_name') first = value;
    else if (f.name === 'last_name') last = value;
    else {
      out.answers[f.name] = value;
      notes.push(`${f.name.replace(/_/g, ' ')}: ${value}`);
      if (role === 'note') continue;
    }
  }
  if (!out.name && (first || last)) out.name = `${last} ${first}`.trim();
  out.note = notes.join('\n').slice(0, 2000);
  return out;
}

/** Chia sale xoay vòng có trọng số theo cấu hình của Tệp. */
async function nextSale(listId: string, orgId: string): Promise<string | null> {
  const assigns = await prisma.customerListSaleAssignment.findMany({
    where: { customerListId: listId, enabled: true, user: { isActive: true } },
    orderBy: { createdAt: 'asc' },
  });
  const ring = assigns.flatMap((a) => Array(Math.max(1, Math.min(a.weight, 20))).fill(a.userId) as string[]);
  if (!ring.length) return null;
  const state = await prisma.saleAssignmentState.upsert({
    where: { customerListId: listId },
    create: { orgId, customerListId: listId, counter: 1, lastAssignedUserId: ring[0] },
    update: { counter: { increment: 1 } },
  });
  const userId = ring[(state.counter - 1) % ring.length];
  if (state.lastAssignedUserId !== userId) {
    await prisma.saleAssignmentState.update({ where: { id: state.id }, data: { lastAssignedUserId: userId } });
  }
  return userId;
}

async function appendEntry(listId: string, data: Record<string, unknown>): Promise<string> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const last = await prisma.customerListEntry.findFirst({ where: { customerListId: listId }, orderBy: { rowIndex: 'desc' }, select: { rowIndex: true } });
    try {
      const e = await prisma.customerListEntry.create({
        data: { id: randomUUID(), customerListId: listId, rowIndex: (last?.rowIndex ?? 0) + 1, ...(data as any) },
        select: { id: true },
      });
      return e.id;
    } catch (err: any) {
      if (err?.code !== 'P2002') throw err; // trùng rowIndex do lead về song song → thử lại
    }
  }
  throw new Error('append_entry_conflict');
}

export async function processLeadEvent(eventId: string): Promise<void> {
  const ev = await prisma.facebookLeadEvent.findUnique({ where: { id: eventId } });
  if (!ev || ev.processedAt) return;
  const fail = async (error: string) => {
    await prisma.facebookLeadEvent.update({ where: { id: ev.id }, data: { error: error.slice(0, 1000), retryCount: { increment: 1 } } });
  };
  try {
    const mapping = await prisma.facebookFormMapping.findFirst({
      where: { orgId: ev.orgId, formId: ev.formId, enabled: true },
      include: { customerList: { select: { id: true, name: true, archivedAt: true, leadNotifyEnabled: true } } },
    });
    if (!mapping || mapping.customerList.archivedAt) return fail('Form chưa được gán vào Tệp khách hàng');

    let lead = asObject(ev.rawPayload);
    if (!Array.isArray(lead.field_data)) {
      const { token } = await pageToken(mapping.pageConnectionId);
      const { appSecret } = await appCreds(ev.orgId);
      lead = await graph(ev.leadgenId, token, { params: { fields: LEAD_FIELDS }, appSecret });
      await prisma.facebookLeadEvent.update({ where: { id: ev.id }, data: { rawPayload: lead as any } });
    }
    const parsed = parseLeadFields(lead.field_data, asObject(mapping.fieldMap) as Record<string, string>);
    if (!parsed.phone && !parsed.email) return fail('Lead không có SĐT / email');

    // Contact: gộp theo SĐT chuẩn hoá, chưa có thì tạo mới.
    const phoneNorm = normalizePhone(parsed.phone);
    let contact = phoneNorm
      ? await prisma.contact.findFirst({ where: { orgId: ev.orgId, phoneNormalized: phoneNorm, mergedInto: null }, select: { id: true, assignedUserId: true } })
      : null;
    if (!contact) {
      contact = (await safeContactCreate({
        data: {
          orgId: ev.orgId, fullName: parsed.name, phone: parsed.phone, phoneNormalized: phoneNorm, email: parsed.email,
          source: 'facebook_lead', sourceDate: new Date(), firstContactDate: new Date(), notes: parsed.note || null,
          tags: [], metadata: { facebook: { formId: ev.formId, campaign: lead.campaign_name ?? null } },
        },
        select: { id: true, assignedUserId: true },
      }, 'fb-lead')) as { id: string; assignedUserId: string | null };
    }
    let assignedUserId = contact.assignedUserId;
    if (!assignedUserId) {
      assignedUserId = await nextSale(mapping.customerListId, ev.orgId);
      if (assignedUserId) await prisma.contact.update({ where: { id: contact.id }, data: { assignedUserId } });
    }

    const line = parseMappedRows([{ phone: parsed.phone ?? '', name: parsed.name }])[0];
    const entryId = await appendEntry(mapping.customerListId, {
      phoneRaw: (parsed.phone ?? parsed.email ?? '').slice(0, 500),
      nameRaw: parsed.name,
      personalNote: parsed.note || null,
      phoneE164: line?.phoneE164 ?? null,
      phoneLocal: line?.phoneLocal ?? null,
      phoneValid: !!line?.valid,
      invalidReason: line?.valid ? null : line?.invalidReason ?? 'empty',
      status: line?.valid ? 'validated' : 'invalid',
      contactId: contact.id,
      hasZalo: null,
      multiNickCount: 0,
      systemMessages: [{ type: 'INFO', text: `Lead Facebook — form ${mapping.formName}`, ts: new Date().toISOString() }],
      sourceMeta: { source: 'facebook_lead_ads', email: parsed.email },
      fbLeadgenId: ev.leadgenId, fbAdId: lead.ad_id ?? null, fbAdName: lead.ad_name ?? null,
      fbAdsetId: lead.adset_id ?? null, fbAdsetName: lead.adset_name ?? null,
      fbCampaignId: lead.campaign_id ?? null, fbCampaignName: lead.campaign_name ?? null,
      fbFormId: ev.formId, fbFormName: mapping.formName, fbPlatform: lead.platform ?? null,
      fbIsOrganic: typeof lead.is_organic === 'boolean' ? lead.is_organic : null,
      fbCustomAnswers: parsed.answers,
    });

    await prisma.facebookLeadEvent.update({ where: { id: ev.id }, data: { processedAt: new Date(), contactId: contact.id, listEntryId: entryId, error: null } });
    await recomputeListCounters(mapping.customerListId).catch(() => {});
    void kickoffEnrichment(mapping.customerListId);

    if (assignedUserId && mapping.customerList.leadNotifyEnabled) {
      void sendSystemNotificationToUser({
        orgId: ev.orgId, targetUserId: assignedUserId, type: 'facebook_lead', priority: 'high',
        title: '🔔 Lead mới từ Facebook',
        content: [`Khách: ${parsed.name ?? '(chưa có tên)'}`, `SĐT: ${parsed.phone ?? '—'}`, `Form: ${mapping.formName}`, lead.campaign_name ? `Chiến dịch: ${lead.campaign_name}` : '', parsed.note]
          .filter(Boolean).join('\n'),
      }).catch((err) => logger.warn('[fb-lead] báo sale lỗi:', err?.message ?? err));
    }
  } catch (err: any) {
    logger.warn(`[fb-lead] xử lý ${ev.leadgenId} lỗi:`, err?.message ?? err);
    await fail(String(err?.message ?? err));
  }
}

/** Kéo lead của 1 mapping qua Graph (incremental theo watermark; lần đầu kéo cả lead cũ). */
export async function pullMapping(mappingId: string): Promise<{ fetched: number; created: number }> {
  const m = await prisma.facebookFormMapping.findUnique({ where: { id: mappingId } });
  if (!m || !m.enabled) return { fetched: 0, created: 0 };
  const { token, pageId, orgId } = await pageToken(m.pageConnectionId);
  const { appSecret } = await appCreds(orgId);
  const form = await prisma.facebookLeadgenForm.upsert({
    where: { pageId_formId: { pageId, formId: m.formId } },
    create: { orgId, pageId, formId: m.formId, formName: m.formName },
    update: {},
  });
  const params: Record<string, string> = { fields: LEAD_FIELDS, limit: '100' };
  if (form.historyBackfilled && form.lastPulledLeadCreatedTime) {
    params.filtering = JSON.stringify([{ field: 'time_created', operator: 'GREATER_THAN', value: Math.floor(form.lastPulledLeadCreatedTime.getTime() / 1000) - 60 }]);
  }
  let url: string | null = `${m.formId}/leads`;
  let fetched = 0;
  let created = 0;
  let newest = form.lastPulledLeadCreatedTime;
  try {
    for (let page = 0; url && page < 20; page++) {
      const res: any = await graph(url, token, { params: page === 0 ? params : {}, appSecret });
      const leads = asArray<any>(res.data);
      fetched += leads.length;
      for (const lead of leads) {
        const t = lead.created_time ? new Date(lead.created_time) : null;
        if (t && (!newest || t > newest)) newest = t;
        const exists = await prisma.facebookLeadEvent.findUnique({ where: { leadgenId: String(lead.id) }, select: { id: true } });
        if (exists) continue;
        const ev = await prisma.facebookLeadEvent.create({ data: { orgId, leadgenId: String(lead.id), formId: m.formId, pageId, rawPayload: lead } }).catch(() => null);
        if (ev) {
          created++;
          await processLeadEvent(ev.id);
        }
      }
      url = res.paging?.next ?? null;
    }
    await prisma.facebookLeadgenForm.update({
      where: { id: form.id },
      data: { lastPullAt: new Date(), lastPullLeadCount: created, lastPullError: null, consecutiveErrors: 0, historyBackfilled: true, lastPulledLeadCreatedTime: newest },
    });
  } catch (err: any) {
    await prisma.facebookLeadgenForm.update({
      where: { id: form.id },
      data: { lastPullAt: new Date(), lastPullError: String(err?.message ?? err).slice(0, 1000), consecutiveErrors: { increment: 1 } },
    });
    throw err;
  }
  return { fetched, created };
}

/** importer cho sync-engine (tab Tích hợp) — kéo mọi form đang bật của org. */
export async function importFacebookLeads(orgId: string): Promise<SyncResult> {
  const maps = await prisma.facebookFormMapping.findMany({ where: { orgId, enabled: true }, select: { id: true } });
  let created = 0;
  let failed = 0;
  for (const m of maps) {
    try { created += (await pullMapping(m.id)).created; } catch { failed++; }
  }
  return { direction: 'import', recordCount: created, status: failed ? (failed === maps.length ? 'failed' : 'partial') : 'success', errorMessage: failed ? `${failed} form lỗi` : undefined };
}

/** Cron: kéo định kỳ + xử lý lại lead lỗi. */
export async function facebookCronTick(kind: 'pull' | 'retry'): Promise<void> {
  await runSystemQuery(async () => {
    if (kind === 'pull') {
      const maps = await prisma.facebookFormMapping.findMany({ where: { enabled: true, pageConnection: { status: 'connected' } }, select: { id: true } });
      for (const m of maps) await pullMapping(m.id).catch((err) => logger.warn(`[fb-lead] pull ${m.id} lỗi:`, err?.message ?? err));
    } else {
      const evs = await prisma.facebookLeadEvent.findMany({ where: { processedAt: null, retryCount: { lt: MAX_RETRY } }, orderBy: { createdAt: 'asc' }, take: 50, select: { id: true } });
      for (const e of evs) await processLeadEvent(e.id);
    }
  });
}

// ─── Webhook (công khai — xác thực bằng chữ ký X-Hub-Signature-256) ───────────
function verifySignature(raw: Buffer, header: string | undefined, secret: string): boolean {
  if (!header?.startsWith('sha256=')) return false;
  const expected = Buffer.from(createHmac('sha256', secret).update(raw).digest('hex'));
  const got = Buffer.from(header.slice(7));
  return expected.length === got.length && timingSafeEqual(expected, got);
}

export async function facebookWebhookRoutes(app: FastifyInstance): Promise<void> {
  // Plugin đóng gói riêng: parser buffer chỉ áp dụng cho route webhook này.
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));
  const P = '/api/v1/webhooks/facebook';

  app.get(P, async (req, reply) => {
    const q = req.query as Record<string, string>;
    if (q['hub.mode'] !== 'subscribe' || !q['hub.verify_token']) return reply.status(400).send('bad request');
    const token = q['hub.verify_token'];
    const ok = (await runSystemQuery(() => prisma.facebookAppConfig.count({ where: { webhookVerifyToken: token } }))) > 0 || token === process.env.FB_WEBHOOK_VERIFY_TOKEN;
    return ok ? reply.type('text/plain').send(q['hub.challenge'] ?? '') : reply.status(403).send('forbidden');
  });

  app.post(P, async (req, reply) => {
    const raw = req.body as Buffer;
    let body: any;
    try { body = JSON.parse(raw.toString('utf8')); } catch { return reply.status(400).send({ error: 'invalid_json' }); }
    if (body.object !== 'page') return reply.send({ ok: true });
    const sig = req.headers['x-hub-signature-256'] as string | undefined;
    const toProcess: string[] = [];

    await runSystemQuery(async () => {
      for (const entry of asArray<any>(body.entry)) {
        for (const ch of asArray<any>(entry.changes)) {
          if (ch.field !== 'leadgen' || !ch.value?.leadgen_id) continue;
          const v = ch.value;
          const pages = await prisma.facebookPageConnection.findMany({ where: { pageId: String(v.page_id), status: 'connected' } });
          for (const pc of pages) {
            const { appSecret } = await appCreds(pc.orgId);
            if (!appSecret || !verifySignature(raw, sig, appSecret)) {
              logger.warn(`[fb-webhook] chữ ký không hợp lệ cho page ${pc.pageId} (org ${pc.orgId})`);
              continue;
            }
            const ev = await prisma.facebookLeadEvent
              .create({ data: { orgId: pc.orgId, leadgenId: String(v.leadgen_id), formId: String(v.form_id ?? ''), pageId: pc.pageId, rawPayload: v } })
              .catch(() => null); // trùng leadgen_id → đã nhận
            if (ev) toProcess.push(ev.id);
            break; // 1 lead chỉ thuộc 1 org
          }
        }
      }
    });
    // Trả 200 ngay cho Meta; xử lý nền.
    for (const id of toProcess) void runSystemQuery(() => processLeadEvent(id));
    return reply.send({ ok: true });
  });
}

// ─── Routes quản trị ──────────────────────────────────────────────────────────
export async function facebookRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authMiddleware);
  const P = '/api/v1/integrations/facebook';
  const view = requireGrant('settings', 'access');
  const edit = requireGrant('settings', 'edit');

  app.get(`${P}/config`, { preHandler: view }, handle(async (req) => {
    const orgId = req.user!.orgId;
    const cfg = await prisma.facebookAppConfig.findUnique({ where: { orgId } });
    const creds = await appCreds(orgId);
    return {
      appId: creds.appId, hasSecret: !!creds.appSecret, webhookVerifyToken: creds.verifyToken,
      webhookUrl: `${config.appUrl.replace(/\/$/, '')}/api/v1/webhooks/facebook`, fromEnv: !cfg,
    };
  }));

  app.put(`${P}/config`, { preHandler: edit }, handle(async (req) => {
    const orgId = req.user!.orgId;
    const b = req.body ?? {};
    const data: Record<string, unknown> = {};
    if (b.appId !== undefined) data.appId = String(b.appId || '').trim() || null;
    if (b.appSecret) data.appSecretEnc = encToken(String(b.appSecret).trim());
    data.webhookVerifyToken = String(b.webhookVerifyToken || '').trim() || randomBytes(16).toString('hex');
    await prisma.facebookAppConfig.upsert({ where: { orgId }, create: { orgId, ...data }, update: data });
    return { ok: true };
  }));

  // Kết nối Page từ token người dùng (Graph API Explorer / đăng nhập FB): lấy token Page dài hạn.
  app.post(`${P}/pages/connect`, { preHandler: edit }, handle(async (req) => {
    const orgId = req.user!.orgId;
    let userToken = String(req.body?.userAccessToken ?? '').trim();
    if (!userToken) throw new HttpError(400, 'Thiếu User Access Token');
    const { appId, appSecret } = await appCreds(orgId);
    if (appId && appSecret) {
      const ex: any = await graph('oauth/access_token', userToken, {
        params: { grant_type: 'fb_exchange_token', client_id: appId, client_secret: appSecret, fb_exchange_token: userToken },
      });
      userToken = ex.access_token ?? userToken;
    }
    const wanted = asArray<string>(req.body?.pageIds);
    const res: any = await graph('me/accounts', userToken, { params: { fields: 'id,name,access_token', limit: '100' }, appSecret });
    const pages = asArray<any>(res.data).filter((p) => !wanted.length || wanted.includes(p.id));
    if (!pages.length) throw new HttpError(404, 'Token không quản lý Page nào (cần quyền pages_show_list)');
    const out = [];
    for (const p of pages) {
      let status = 'connected';
      let lastError: string | null = null;
      try {
        await graph(`${p.id}/subscribed_apps`, p.access_token, { method: 'POST', params: { subscribed_fields: 'leadgen' }, appSecret });
      } catch (err: any) {
        status = 'error';
        lastError = `Đăng ký webhook lỗi: ${err.message}`;
      }
      const row = await prisma.facebookPageConnection.upsert({
        where: { orgId_pageId: { orgId, pageId: p.id } },
        create: { orgId, pageId: p.id, pageName: p.name, accessTokenEnc: encToken(p.access_token), status, lastError, subscribedAt: status === 'connected' ? new Date() : null },
        update: { pageName: p.name, accessTokenEnc: encToken(p.access_token), status, lastError, subscribedAt: status === 'connected' ? new Date() : undefined },
      });
      out.push({ id: row.id, pageId: row.pageId, pageName: row.pageName, status, lastError });
    }
    return out;
  }));

  app.get(`${P}/pages`, { preHandler: view }, handle(async (req) =>
    prisma.facebookPageConnection.findMany({
      where: { orgId: req.user!.orgId },
      orderBy: { createdAt: 'asc' },
      select: { id: true, pageId: true, pageName: true, status: true, lastError: true, subscribedAt: true, createdAt: true, _count: { select: { mappings: true } } },
    })));

  app.delete(`${P}/pages/:id`, { preHandler: edit }, handle(async (req) => {
    const pc = await prisma.facebookPageConnection.findFirst({ where: { id: req.params.id, orgId: req.user!.orgId } });
    if (!pc) throw new HttpError(404, 'Không tìm thấy Page');
    try {
      const { appSecret } = await appCreds(pc.orgId);
      await graph(`${pc.pageId}/subscribed_apps`, decToken(pc.accessTokenEnc), { method: 'DELETE', appSecret });
    } catch { /* token có thể đã hết hạn — vẫn xoá kết nối */ }
    await prisma.facebookPageConnection.delete({ where: { id: pc.id } });
    return { ok: true };
  }));

  app.get(`${P}/pages/:id/forms`, { preHandler: view }, handle(async (req) => {
    const pc = await prisma.facebookPageConnection.findFirst({ where: { id: req.params.id, orgId: req.user!.orgId } });
    if (!pc) throw new HttpError(404, 'Không tìm thấy Page');
    const { appSecret } = await appCreds(pc.orgId);
    const res: any = await graph(`${pc.pageId}/leadgen_forms`, decToken(pc.accessTokenEnc), { params: { fields: 'id,name,status,leads_count,questions{key,label,type}', limit: '100' }, appSecret });
    return asArray(res.data);
  }));

  app.get(`${P}/mappings`, { preHandler: view }, handle(async (req) =>
    prisma.facebookFormMapping.findMany({
      where: { orgId: req.user!.orgId },
      orderBy: { createdAt: 'desc' },
      include: { pageConnection: { select: { pageName: true } }, customerList: { select: { id: true, name: true } } },
    })));

  app.post(`${P}/mappings`, { preHandler: edit }, handle(async (req) => {
    const orgId = req.user!.orgId;
    const b = req.body ?? {};
    const [pc, list] = await Promise.all([
      prisma.facebookPageConnection.findFirst({ where: { id: b.pageConnectionId, orgId } }),
      prisma.customerList.findFirst({ where: { id: b.customerListId, orgId } }),
    ]);
    if (!pc) throw new HttpError(400, 'Page không hợp lệ');
    if (!list) throw new HttpError(400, 'Tệp khách hàng không hợp lệ');
    if (!b.formId) throw new HttpError(400, 'Chưa chọn form');
    return prisma.facebookFormMapping.upsert({
      where: { orgId_formId: { orgId, formId: String(b.formId) } },
      create: { orgId, pageConnectionId: pc.id, formId: String(b.formId), formName: String(b.formName ?? b.formId), customerListId: list.id, fieldMap: asObject(b.fieldMap) },
      update: { pageConnectionId: pc.id, formName: String(b.formName ?? b.formId), customerListId: list.id, fieldMap: asObject(b.fieldMap), enabled: true },
    });
  }));

  app.patch(`${P}/mappings/:id`, { preHandler: edit }, handle(async (req) => {
    const orgId = req.user!.orgId;
    const m = await prisma.facebookFormMapping.findFirst({ where: { id: req.params.id, orgId } });
    if (!m) throw new HttpError(404, 'Không tìm thấy');
    const b = req.body ?? {};
    const data: Record<string, unknown> = {};
    if (b.enabled !== undefined) data.enabled = !!b.enabled;
    if (b.fieldMap !== undefined) data.fieldMap = asObject(b.fieldMap);
    if (b.customerListId) {
      if (!(await prisma.customerList.count({ where: { id: b.customerListId, orgId } }))) throw new HttpError(400, 'Tệp không hợp lệ');
      data.customerListId = b.customerListId;
    }
    return prisma.facebookFormMapping.update({ where: { id: m.id }, data });
  }));

  app.delete(`${P}/mappings/:id`, { preHandler: edit }, handle(async (req) => {
    const { count } = await prisma.facebookFormMapping.deleteMany({ where: { id: req.params.id, orgId: req.user!.orgId } });
    if (!count) throw new HttpError(404, 'Không tìm thấy');
    return { ok: true };
  }));

  app.post(`${P}/mappings/:id/sync`, { preHandler: edit }, handle(async (req) => {
    const m = await prisma.facebookFormMapping.findFirst({ where: { id: req.params.id, orgId: req.user!.orgId } });
    if (!m) throw new HttpError(404, 'Không tìm thấy');
    return pullMapping(m.id);
  }));

  app.get(`${P}/events`, { preHandler: view }, handle(async (req) => {
    const q = req.query as Record<string, string>;
    const where: any = { orgId: req.user!.orgId };
    if (q.status === 'failed') where.processedAt = null;
    if (q.status === 'processed') where.processedAt = { not: null };
    const events = await prisma.facebookLeadEvent.findMany({ where, orderBy: { createdAt: 'desc' }, take: Math.min(Number(q.limit) || 50, 200) });
    return events.map((e) => {
      const raw = asObject(e.rawPayload);
      const p = parseLeadFields(raw.field_data, {});
      return { id: e.id, leadgenId: e.leadgenId, formId: e.formId, createdAt: e.createdAt, processedAt: e.processedAt, error: e.error, retryCount: e.retryCount, contactId: e.contactId, name: p.name, phone: p.phone, campaign: raw.campaign_name ?? null };
    });
  }));

  app.post(`${P}/events/:id/retry`, { preHandler: edit }, handle(async (req) => {
    const ev = await prisma.facebookLeadEvent.findFirst({ where: { id: req.params.id, orgId: req.user!.orgId } });
    if (!ev) throw new HttpError(404, 'Không tìm thấy');
    await prisma.facebookLeadEvent.update({ where: { id: ev.id }, data: { retryCount: 0 } });
    await processLeadEvent(ev.id);
    return prisma.facebookLeadEvent.findUnique({ where: { id: ev.id }, select: { processedAt: true, error: true } });
  }));

  // Cấu hình "Tự động giao & báo" của 1 Tệp: chia sale xoay vòng theo trọng số + báo sale qua Zalo.
  app.get(`${P}/lists/:listId/sales`, { preHandler: view }, handle(async (req) => {
    const list = await prisma.customerList.findFirst({
      where: { id: req.params.listId, orgId: req.user!.orgId },
      select: { id: true, leadNotifyEnabled: true, shareableToPool: true },
    });
    if (!list) throw new HttpError(404, 'Không tìm thấy Tệp');
    const sales = await prisma.customerListSaleAssignment.findMany({ where: { customerListId: list.id }, include: { user: { select: { id: true, fullName: true } } } });
    return { leadNotifyEnabled: list.leadNotifyEnabled, shareableToPool: list.shareableToPool, sales };
  }));

  app.put(`${P}/lists/:listId/sales`, { preHandler: edit }, handle(async (req) => {
    const orgId = req.user!.orgId;
    const list = await prisma.customerList.findFirst({ where: { id: req.params.listId, orgId }, select: { id: true } });
    if (!list) throw new HttpError(404, 'Không tìm thấy Tệp');
    const b = req.body ?? {};
    const items = asArray<{ userId: string; weight?: number; enabled?: boolean }>(b.sales);
    const valid = await prisma.user.findMany({ where: { orgId, id: { in: items.map((i) => i.userId) } }, select: { id: true } });
    const ok = new Set(valid.map((u) => u.id));
    await prisma.$transaction([
      prisma.customerListSaleAssignment.deleteMany({ where: { customerListId: list.id } }),
      prisma.customerListSaleAssignment.createMany({
        data: items.filter((i) => ok.has(i.userId)).map((i) => ({ customerListId: list.id, userId: i.userId, weight: Math.max(1, Math.min(Number(i.weight) || 1, 20)), enabled: i.enabled !== false })),
      }),
      prisma.customerList.update({
        where: { id: list.id },
        data: {
          ...(b.leadNotifyEnabled !== undefined ? { leadNotifyEnabled: !!b.leadNotifyEnabled } : {}),
          ...(b.shareableToPool !== undefined ? { shareableToPool: !!b.shareableToPool } : {}),
        },
      }),
    ]);
    return { ok: true };
  }));
}
