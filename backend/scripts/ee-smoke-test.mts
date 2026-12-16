// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Smoke test tích hợp Automation / Marketing / Lead Pool / Facebook trên Postgres THẬT.
 * ⚠️ CHỈ chạy trên database NHÁP (script tạo dữ liệu test). Zalo được giả lập — không gửi tin thật.
 *
 *   DATABASE_URL=postgresql://user:pass@host:5432/zm_test AUTOMATION_STUB_MODE=true NODE_ENV=test \
 *     npx tsx scripts/ee-smoke-test.mts
 * (DB nháp cần đã chạy `npx prisma migrate deploy`.)
 */
if (process.env.AUTOMATION_STUB_MODE !== 'true') throw new Error('Đặt AUTOMATION_STUB_MODE=true để không gửi tin Zalo thật');
const S = new URL('../src', import.meta.url).pathname;
const { prisma } = await import(`${S}/shared/database/prisma-client.ts`);
const { zaloPool } = await import(`${S}/modules/zalo/zalo-pool.ts`);
const { automationEventBus } = await import(`${S}/shared/ee-registry/event-bus.ts`);
const ee = await import(`${S}/_ee/index.ts`);
const seq = await import(`${S}/_ee/automation/sequences.ts`);
const bc = await import(`${S}/_ee/marketing/broadcasts.ts`);
const lp = await import(`${S}/_ee/lead-pool/lead-pool.ts`);
const fb = await import(`${S}/_ee/facebook/facebook.ts`);
const { encrypt } = await import(`${S}/shared/crypto/aes-gcm.ts`);

let pass = 0, fail = 0;
const check = (name: string, cond: unknown, extra?: unknown) => {
  if (cond) { pass++; console.log('  ✓', name); } else { fail++; console.log('  ✗', name, extra ?? ''); }
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

await ee.registerExtensionEarly({} as any);
seq.registerSequenceListeners();
(await import(`${S}/_ee/automation/triggers.ts`)).registerTriggerListeners();

// ── Seed ──
const org = await prisma.organization.create({ data: { name: 'Test Org' } });
const sale = await prisma.user.create({ data: { orgId: org.id, email: 'sale@t.vn', passwordHash: 'x', fullName: 'Nguyễn Văn Bình', role: 'member' } });
const sale2 = await prisma.user.create({ data: { orgId: org.id, email: 'sale2@t.vn', passwordHash: 'x', fullName: 'Trần Thị Hoa', role: 'member' } });
const nick = await prisma.zaloAccount.create({ data: { orgId: org.id, ownerUserId: sale.id, displayName: 'Nick A', status: 'connected', zaloUid: '999' } });
(zaloPool as any).instances.set(nick.id, { api: {}, status: 'connected' }); // giả lập nick online
const status = await prisma.status.create({ data: { orgId: org.id, name: 'Đã chốt', order: 9 } });
const mk = async (name: string, phone: string, gender = 'female') => {
  const c = await prisma.contact.create({ data: { orgId: org.id, fullName: name, phone, gender, lastInteractionAt: new Date(Date.now() - 60 * 86_400_000) } });
  const conv = await prisma.conversation.create({ data: { orgId: org.id, zaloAccountId: nick.id, contactId: c.id, threadType: 'user', externalThreadId: `uid-${phone}` } });
  return { c, conv };
};
const k1 = await mk('Lê Thu Trang', '0901000001');
const k2 = await mk('Phạm Minh Đức', '0901000002', 'male');
const k3 = await mk('Võ Lan', '0901000003');
const block1 = await prisma.block.create({ data: { orgId: org.id, name: 'Chào', actionType: 'send_message', createdById: sale.id, content: { items: [{ type: 'text', text: 'Chào {gender} {name}, em là {sale}', styles: [{ st: 'b', start: 6, len: 8 }] }] } } });
const block2 = await prisma.block.create({ data: { orgId: org.id, name: 'Nhắc', actionType: 'send_message', createdById: sale.id, content: { items: [{ type: 'text', text: 'Nhắc lại', variants: ['Nhắc 2'] }] } } });

console.log('\n[1] Template + resolve');
const { renderTemplateDetailed, shiftStylesForRender } = await import(`${S}/_ee/automation/template.ts`);
const det = await renderTemplateDetailed('Chào {gender} {name}, em là {sale}', k1.c.id, nick.id);
check('render biến', det.rendered === 'Chào Chị Trang, em là Bình', det.rendered);
const st = shiftStylesForRender('Chào {gender} {name}, em là {sale}', [{ st: 'b', start: 5, len: 13 }], det.values);
check('dịch style theo biến', st?.[0].start === 5 && st?.[0].len === 'Chị Trang'.length, st);
const { resolveBlockContent } = await import(`${S}/_ee/automation/blocks.ts`);
check('resolve album 1 ảnh → image', resolveBlockContent('send_message', { items: [{ type: 'album', items: [{ url: 'u' }] }] }).resolved[0]?.messageType === 'image');
check('Khối trống bị từ chối', !resolveBlockContent('send_message', { items: [] }).ok);

console.log('\n[2] Chuỗi chăm sóc');
const sq = await prisma.automationSequence.create({ data: { orgId: org.id, name: 'Chăm khách mới', createdById: sale.id, runtimeRules: { hourStart: 0, hourEnd: 24, onReply: 'stop', gapMinSec: 5, gapMaxSec: 5 } } });
await prisma.sequenceStep.createMany({ data: [{ sequenceId: sq.id, blockId: block1.id, stepOrder: 0, delayMinutes: 0 }, { sequenceId: sq.id, blockId: block2.id, stepOrder: 1, delayMinutes: 60 }] });
const en = await seq.enrollContact({ orgId: org.id, sequenceId: sq.id, contactId: k1.c.id });
check('enroll tạo phiên', en.ok && !en.existed, en);
const en2 = await seq.enrollContact({ orgId: org.id, sequenceId: sq.id, contactId: k1.c.id });
check('enroll lần 2 không trùng phiên', en2.ok && (en2 as any).existed);
const sid = await seq.claimDueSession(nick.id);
check('worker claim phiên đến hạn', sid === (en as any).sessionId, sid);
check('claim lần 2 không lấy lại (lease)', (await seq.claimDueSession(nick.id)) === null);
const { zaloOps } = await import(`${S}/shared/zalo-operations.ts`);
const sent: any[] = [];
(zaloOps as any).sendMessage = async (_n: string, tid: string, _t: number, payload: any) => { sent.push({ tid, payload }); return { message: { msgId: String(1000 + sent.length) } }; };
process.env.AUTOMATION_STUB_MODE = 'false';
const r1 = await seq.runSessionStep(sid!);
process.env.AUTOMATION_STUB_MODE = 'true';
check('SDK nhận đúng text đã render + style đã dịch', sent[0]?.payload.msg === 'Chào Chị Trang, em là Bình' && sent[0]?.payload.styles?.[0]?.start === 5, sent[0]);
const s1 = await prisma.careSession.findUnique({ where: { id: sid! } });
check('bước 1 gửi + hẹn bước 2 sau ~60 phút', r1.sent && s1?.nextStepIdx === 1 && Math.abs(s1!.nextRunAt!.getTime() - Date.now() - 3_600_000) < 60_000, s1);
const msgs = await prisma.message.findMany({ where: { conversationId: k1.conv.id } });
check('tin automation được lưu (sentVia=automation)', msgs.length === 1 && msgs[0].sentVia === 'automation' && msgs[0].content.includes('Chị Trang'), msgs.map((m) => m.content));
automationEventBus.emit({ type: 'customer_reply', orgId: org.id, occurredAt: new Date(), contactId: k1.c.id, payload: { nickId: nick.id, externalThreadId: k1.conv.externalThreadId, messageId: 'm1', content: 'ok em' } });
await wait(500);
const s2 = await prisma.careSession.findUnique({ where: { id: sid! } });
check('khách trả lời → dừng chuỗi', s2?.state === 'closed' && s2.closedReason === 'customer_replied', s2?.closedReason);

console.log('\n[3] Trigger từ khoá (chỉ 1-1)');
await prisma.automationTrigger.create({ data: { orgId: org.id, name: 'Hỏi giá', eventType: 'keyword_match', bindingKind: 'sequence', sequenceId: sq.id, eventFilter: { keywords: ['bao gia'] }, state: 'active', enabled: true, createdById: sale.id, sequenceStartDelaySeconds: 0 } });
automationEventBus.emit({ type: 'keyword_match', orgId: org.id, occurredAt: new Date(), contactId: k2.c.id, payload: { conversationId: k2.conv.id, zaloAccountId: nick.id, content: 'Cho em xin BÁO GIÁ với' } });
automationEventBus.emit({ type: 'keyword_match', orgId: org.id, occurredAt: new Date(), contactId: k3.c.id, payload: { conversationId: k3.conv.id, zaloAccountId: nick.id, content: 'xin chào' } });
await wait(800);
check('từ khoá khớp (bỏ dấu) → vào chuỗi', (await prisma.careSession.count({ where: { contactId: k2.c.id, state: 'active' } })) === 1);
check('từ khoá không khớp → không vào', (await prisma.careSession.count({ where: { contactId: k3.c.id } })) === 0);
const grp = await prisma.conversation.create({ data: { orgId: org.id, zaloAccountId: nick.id, contactId: k3.c.id, threadType: 'group', externalThreadId: 'g1' } });
automationEventBus.emit({ type: 'keyword_match', orgId: org.id, occurredAt: new Date(), contactId: k3.c.id, payload: { conversationId: grp.id, zaloAccountId: nick.id, content: 'bao gia' } });
await wait(500);
check('tin trong nhóm bị bỏ qua', (await prisma.careSession.count({ where: { contactId: k3.c.id } })) === 0);

console.log('\n[4] Chiến dịch gửi hàng loạt');
const list = await prisma.customerList.create({ data: { orgId: org.id, createdById: sale.id, name: 'Tệp test', sourceType: 'paste', shareableToPool: true } });
for (const [i, k] of [k1, k2, k3].entries()) await prisma.customerListEntry.create({ data: { customerListId: list.id, rowIndex: i + 1, phoneRaw: k.c.phone!, contactId: k.c.id, status: 'validated' } });
const pv = await bc.previewAudience(org.id, { listIds: [list.id] });
check('xem trước: 3 khớp / 3 nhắn được', pv.matched === 3 && pv.reachable === 3, pv);
const pv2 = await bc.previewAudience(org.id, { listIds: [list.id], excludeContactedDays: 0, statusIds: [status.id] });
check('lọc trạng thái hoạt động', pv2.matched === 0, pv2);
const b = await prisma.automationBroadcast.create({ data: { orgId: org.id, name: 'KM', blockId: block2.id, segmentSpec: { listIds: [list.id] }, pacing: { hourStart: 0, hourEnd: 24, maxPerNickPerHour: 2, gapMinSec: 10, gapMaxSec: 10 }, createdById: sale.id } });
const total = await bc.materialize(b.id);
check('chốt 3 người nhận, state running', total === 3 && (await prisma.automationBroadcast.findUnique({ where: { id: b.id } }))?.state === 'running');
const c1 = await bc.claimRecipient(nick.id);
check('claim người nhận', !!c1, c1);
const rr = await bc.runRecipient(c1!.id, c1!.pacing);
check('gửi người nhận 1', rr.sent && (await prisma.broadcastRecipient.findUnique({ where: { id: c1!.id } }))?.status === 'sent');
const c2 = await bc.claimRecipient(nick.id); await bc.runRecipient(c2!.id, c2!.pacing);
check('trần 2 tin/nick/giờ → không claim thêm', (await bc.claimRecipient(nick.id)) === null);
await prisma.broadcastRecipient.updateMany({ where: { broadcastId: b.id }, data: { sentAt: new Date(Date.now() - 2 * 3_600_000) } });
const c3 = await bc.claimRecipient(nick.id); await bc.runRecipient(c3!.id, c3!.pacing);
const bDone = await prisma.automationBroadcast.findUnique({ where: { id: b.id } });
check('gửi hết → completed, sentCount=3', bDone?.state === 'completed' && bDone.sentCount === 3, bDone);
const next = bc.nextRecurringRun({ kind: 'weekly', time: '09:00', weekdays: [1] }, new Date('2026-12-16T03:00:00Z'));
check('lịch lặp: thứ 2 kế tiếp 9h VN', next.toISOString() === '2026-12-21T02:00:00.000Z', next.toISOString());

console.log('\n[5] Lead Pool');
await prisma.leadPoolConfig.create({ data: { orgId: org.id, cooldownMinutes: 0, noteMinLength: 5, excludedStatuses: [] } });
const l1 = await lp.claimLead(org.id, sale2.id);
const c = await prisma.contact.findUnique({ where: { id: l1.contactId } });
check('nhận lead từ tệp → giao cho sale', c?.assignedUserId === sale2.id && l1.source === 'customer_list' && c.pooledCount === 1, { src: l1.source });
let blocked = false;
try { await lp.claimLead(org.id, sale2.id); } catch (e: any) { blocked = e.statusCode === 429; }
check('chưa ghi chú → không được nhận tiếp', blocked);
const [a, bb] = await Promise.allSettled([lp.claimLead(org.id, sale.id), lp.claimLead(org.id, sale.id)]);
const got = [a, bb].filter((x) => x.status === 'fulfilled') as PromiseFulfilledResult<any>[];
check('2 sale bấm cùng lúc không trùng lead', new Set(got.map((g) => g.value.contactId)).size === got.length && !got.some((g) => g.value.contactId === l1.contactId), got.map((g) => g.value.contactId));
await prisma.leadRequest.update({ where: { id: l1.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
await lp.autoReturnExpiredLeads();
const back = await prisma.contact.findUnique({ where: { id: l1.contactId } });
check('quá hạn chưa ghi chú → tự trả pool', back?.assignedUserId === null, back?.assignedUserId);

console.log('\n[6] Facebook Lead Ads');
process.env.FB_TOKEN_ENC_KEY = 'a'.repeat(64);
const pc = await prisma.facebookPageConnection.create({ data: { orgId: org.id, pageId: 'P1', pageName: 'Page', accessTokenEnc: encrypt('tok', process.env.FB_TOKEN_ENC_KEY) } });
await prisma.facebookFormMapping.create({ data: { orgId: org.id, pageConnectionId: pc.id, formId: 'F1', formName: 'Form KM', customerListId: list.id } });
await prisma.customerListSaleAssignment.createMany({ data: [{ customerListId: list.id, userId: sale.id, weight: 1 }, { customerListId: list.id, userId: sale2.id, weight: 2 }] });
const assignees: string[] = [];
for (let i = 0; i < 3; i++) {
  const ev = await prisma.facebookLeadEvent.create({ data: { orgId: org.id, leadgenId: `L${i}`, formId: 'F1', pageId: 'P1', rawPayload: { campaign_name: 'Tết', field_data: [{ name: 'full_name', values: [`Khách ${i}`] }, { name: 'phone_number', values: [`+8490200000${i}`] }, { name: 'nhu_cau', values: ['Mua 2 căn'] }] } } });
  await fb.processLeadEvent(ev.id);
  const done = await prisma.facebookLeadEvent.findUnique({ where: { id: ev.id } });
  const ct = done?.contactId ? await prisma.contact.findUnique({ where: { id: done.contactId } }) : null;
  if (ct?.assignedUserId) assignees.push(ct.assignedUserId);
  if (i === 0) {
    const entry = done?.listEntryId ? await prisma.customerListEntry.findUnique({ where: { id: done.listEntryId } }) : null;
    check('lead → contact + dòng tệp (kèm campaign, câu trả lời)', !!done?.processedAt && entry?.fbCampaignName === 'Tết' && (entry?.fbCustomAnswers as any)?.nhu_cau === 'Mua 2 căn' && entry.phoneValid, { err: done?.error });
  }
}
check('chia sale xoay vòng có trọng số (1:2)', assignees.filter((x) => x === sale.id).length === 1 && assignees.filter((x) => x === sale2.id).length === 2, assignees);
const dupe = await prisma.facebookLeadEvent.create({ data: { orgId: org.id, leadgenId: 'L9', formId: 'F1', pageId: 'P1', rawPayload: { field_data: [{ name: 'phone_number', values: ['0902000000'] }] } } });
await fb.processLeadEvent(dupe.id);
const dd = await prisma.facebookLeadEvent.findUnique({ where: { id: dupe.id } });
const first = await prisma.facebookLeadEvent.findUnique({ where: { leadgenId: 'L0' } });
check('lead trùng SĐT → gộp vào contact cũ', dd?.contactId === first?.contactId, [dd?.contactId, first?.contactId]);

console.log('\n[7] Webhook + worker + nguồn bị quên');
const Fastify = (await import('fastify')).default;
const { createHmac } = await import('node:crypto');
await prisma.facebookAppConfig.create({ data: { orgId: org.id, webhookVerifyToken: 'vt123', appSecretEnc: encrypt('sec', process.env.FB_TOKEN_ENC_KEY) } });
const app = Fastify();
await app.register(fb.facebookWebhookRoutes);
const vr = await app.inject({ method: 'GET', url: '/api/v1/webhooks/facebook?hub.mode=subscribe&hub.verify_token=vt123&hub.challenge=CH' });
check('webhook verify trả challenge', vr.statusCode === 200 && vr.body === 'CH', vr.body);
const bad = await app.inject({ method: 'GET', url: '/api/v1/webhooks/facebook?hub.mode=subscribe&hub.verify_token=no&hub.challenge=CH' });
check('verify token sai → 403', bad.statusCode === 403);
const payload = JSON.stringify({ object: 'page', entry: [{ changes: [{ field: 'leadgen', value: { leadgen_id: 'WH1', page_id: 'P1', form_id: 'F1' } }] }] });
const sig = 'sha256=' + createHmac('sha256', 'sec').update(payload).digest('hex');
await app.inject({ method: 'POST', url: '/api/v1/webhooks/facebook', payload, headers: { 'content-type': 'application/json', 'x-hub-signature-256': 'sha256=deadbeef' } });
check('chữ ký sai → không nhận lead', (await prisma.facebookLeadEvent.count({ where: { leadgenId: 'WH1' } })) === 0);
const ok = await app.inject({ method: 'POST', url: '/api/v1/webhooks/facebook', payload, headers: { 'content-type': 'application/json', 'x-hub-signature-256': sig } });
check('chữ ký đúng → ghi nhận lead', ok.statusCode === 200 && (await prisma.facebookLeadEvent.count({ where: { leadgenId: 'WH1' } })) === 1);
await app.close();
const { nickWorkers } = await import(`${S}/_ee/runtime/nick-workers.ts`);
await prisma.careSession.updateMany({ where: { state: 'active' }, data: { nextRunAt: new Date(Date.now() - 1000) } });
await nickWorkers.scan();
check('manager quét được nick có việc → bật worker', nickWorkers.list().some((w) => w.nickId === nick.id), nickWorkers.list());
nickWorkers.stop();
await prisma.leadPoolConfig.update({ where: { orgId: org.id }, data: { enabledSources: ['forgotten'], forceNoteBeforeNext: false, maxRequestsPerDay: 50 } });
const old = await prisma.contact.create({ data: { orgId: org.id, fullName: 'Khách cũ', phone: '0909999999', lastInteractionAt: new Date(Date.now() - 90 * 86_400_000) } });
const fg = await lp.claimLead(org.id, sale2.id);
check('lấy đúng khách bị quên', fg.contactId === old.id);
check('nguồn khách bị quên hoạt động', fg.source === 'forgotten', fg.source);

console.log(`\nKẾT QUẢ: ${pass} đạt, ${fail} lỗi`);
ee.stopExtensionJobs();
await prisma.$disconnect();
process.exit(fail ? 1 : 0);
