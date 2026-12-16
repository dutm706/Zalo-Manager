// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Khối (Block) — đơn vị nội dung dùng chung cho gửi tay, chuỗi chăm sóc, gửi hàng loạt.
 *
 * content (actionType = send_message):
 *   { items: [
 *       { type: 'text',  text, styles?, variants?: string[] }   // variants: random 1 bản (chống trùng lặp)
 *       { type: 'image', url, caption?, mediaAssetId? }
 *       { type: 'album', items: [{ url, caption?, mediaAssetId? }] }
 *       { type: 'video', url, thumbnailUrl?, caption?, mediaAssetId? }
 *       { type: 'file',  url, filename?, mimeType?, sizeBytes?, caption?, mediaAssetId? }
 *   ] }
 *   Dạng cũ { textVariants, attachments } vẫn đọc được.
 * update_status: { statusId }
 */
import type { FastifyInstance } from 'fastify';
import { prisma } from '../../shared/database/prisma-client.js';
import { authMiddleware } from '../../modules/auth/auth-middleware.js';
import { requireGrant } from '../../modules/rbac/rbac-middleware.js';
import { getOwnerScope } from '../../modules/rbac/owner-scope.js';
import type { ResolveResult, ResolvedMessage } from '../../shared/ee-registry/automation.js';
import { asArray, asObject, handle, HttpError, pickRandom } from '../common.js';
import { renderTemplate, renderTemplateDetailed, shiftStylesForRender } from './template.js';

const ACTION_TYPES = ['send_message', 'update_status'] as const;
const MAX_ITEMS = 20;

// ─── Resolve nội dung Khối → danh sách tin theo đúng thứ tự ────────────────────
export function resolveBlockContent(actionType: string, content: Record<string, unknown>): ResolveResult {
  if (actionType === 'update_status') {
    const statusId = content.statusId;
    return typeof statusId === 'string' && statusId
      ? { ok: true, resolved: [{ messageType: 'update_status', payload: { statusId } }] }
      : { ok: false, error: 'STATUS_REQUIRED', resolved: [] };
  }
  if (actionType !== 'send_message') return { ok: false, error: 'UNSUPPORTED_ACTION', resolved: [] };

  const out: ResolvedMessage[] = [];
  const items = asArray<Record<string, any>>(content.items);
  if (items.length) {
    for (const it of items) {
      const url = typeof it.url === 'string' ? it.url : '';
      switch (it.type) {
        case 'text': {
          const base = String(it.text ?? '');
          const pool = [base, ...asArray<string>(it.variants)].map((t) => String(t)).filter((t) => t.trim());
          const text = pickRandom(pool);
          if (!text) break;
          const styles = text === base && Array.isArray(it.styles) && it.styles.length ? it.styles : null;
          out.push({ messageType: 'text', payload: { text, styles } });
          break;
        }
        case 'image':
          if (url) out.push({ messageType: 'image', payload: { url, caption: it.caption, mediaAssetId: it.mediaAssetId } });
          break;
        case 'album': {
          const list = asArray<Record<string, any>>(it.items).filter((x) => typeof x.url === 'string' && x.url);
          if (list.length === 1) out.push({ messageType: 'image', payload: { url: list[0].url, caption: list[0].caption, mediaAssetId: list[0].mediaAssetId } });
          else if (list.length) out.push({ messageType: 'album', payload: { items: list.map((x) => ({ url: x.url, caption: x.caption, mediaAssetId: x.mediaAssetId })) } });
          break;
        }
        case 'video':
          if (url) out.push({ messageType: 'video', payload: { url, thumbnailUrl: it.thumbnailUrl, caption: it.caption, mediaAssetId: it.mediaAssetId } });
          break;
        case 'file':
          if (url) out.push({ messageType: 'file', payload: { url, filename: it.filename, mimeType: it.mimeType, sizeBytes: it.sizeBytes, caption: it.caption, mediaAssetId: it.mediaAssetId } });
          break;
      }
    }
  } else {
    // Dạng cũ: 1 câu chữ random + đính kèm.
    const text = pickRandom(asArray<string>(content.textVariants).filter((t) => String(t).trim()));
    if (text) out.push({ messageType: 'text', payload: { text, styles: null } });
    for (const a of asArray<Record<string, any>>(content.attachments)) {
      if (!a.url) continue;
      if (a.kind === 'image') out.push({ messageType: 'image', payload: { url: a.url, caption: a.caption } });
      else if (a.kind === 'video') out.push({ messageType: 'video', payload: { url: a.url, caption: a.caption } });
      else out.push({ messageType: 'file', payload: { url: a.url, caption: a.caption } });
    }
  }
  if (!out.length) return { ok: false, error: 'BLOCK_EMPTY', detail: 'Khối chưa có nội dung', resolved: [] };
  if (out.length > MAX_ITEMS) return { ok: false, error: 'TOO_MANY_COMPONENTS', detail: `Tối đa ${MAX_ITEMS} thành phần`, resolved: [] };
  return { ok: true, resolved: out };
}

/** Khối thấy được: thư mục công khai / không thư mục / do mình tạo (hoặc có quyền xem tất cả). */
export function blockVisibilityWhere(ownerScope: { canViewAll: boolean }, userId: string): Record<string, unknown> {
  if (ownerScope.canViewAll) return {};
  return { OR: [{ folderId: null }, { folder: { visibility: 'public' } }, { createdById: userId }] };
}

function folderVisibilityWhere(canViewAll: boolean, userId: string) {
  return canViewAll ? {} : { OR: [{ visibility: 'public' }, { createdById: userId }] };
}

function validateBlockInput(body: any, partial: boolean) {
  const data: Record<string, unknown> = {};
  if (!partial || body.name !== undefined) {
    const name = String(body.name ?? '').trim();
    if (!name) throw new HttpError(400, 'Tên Khối không được trống');
    data.name = name.slice(0, 200);
  }
  if (!partial || body.actionType !== undefined) {
    const at = body.actionType ?? 'send_message';
    if (!ACTION_TYPES.includes(at)) throw new HttpError(400, 'actionType không hợp lệ');
    data.actionType = at;
  }
  if (body.content !== undefined) {
    const content = asObject(body.content);
    const res = resolveBlockContent((data.actionType as string) ?? body.actionType ?? 'send_message', content);
    if (!res.ok && res.error !== 'BLOCK_EMPTY') throw new HttpError(422, res.detail ?? res.error ?? 'Nội dung không hợp lệ');
    data.content = content;
  }
  if (body.folderId !== undefined) data.folderId = body.folderId || null;
  if (body.tagIds !== undefined) data.tagIds = asArray<string>(body.tagIds).slice(0, 20);
  return data;
}

export async function blockRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', authMiddleware);
  const P = '/api/v1/automation';

  const scopeOf = (user: any) =>
    getOwnerScope({ userId: user.id, orgId: user.orgId, legacyRole: user.role, resource: 'block' });

  // ── Thư mục ──
  app.get(`${P}/block-folders`, { preHandler: requireGrant('block', 'access') }, handle(async (req) => {
    const user = req.user!;
    const scope = await scopeOf(user);
    const folders = await prisma.blockFolder.findMany({
      where: { orgId: user.orgId, ...folderVisibilityWhere(scope.canViewAll, user.id) },
      orderBy: { name: 'asc' },
      include: { _count: { select: { blocks: { where: { archivedAt: null } } } } },
    });
    return folders.map((f) => ({ ...f, blockCount: f._count.blocks, _count: undefined }));
  }));

  app.post(`${P}/block-folders`, { preHandler: requireGrant('block', 'create') }, handle(async (req) => {
    const user = req.user!;
    const name = String(req.body?.name ?? '').trim();
    if (!name) throw new HttpError(400, 'Tên thư mục không được trống');
    return prisma.blockFolder.create({
      data: {
        orgId: user.orgId,
        name: name.slice(0, 120),
        visibility: req.body?.visibility === 'private' ? 'private' : 'public',
        createdById: user.id,
        ownerUserId: user.id,
      },
    });
  }));

  app.patch(`${P}/block-folders/:id`, { preHandler: requireGrant('block', 'edit') }, handle(async (req) => {
    const user = req.user!;
    const folder = await prisma.blockFolder.findFirst({ where: { id: req.params.id, orgId: user.orgId } });
    if (!folder) throw new HttpError(404, 'Không tìm thấy thư mục');
    const data: Record<string, unknown> = {};
    if (req.body?.name !== undefined) data.name = String(req.body.name).trim().slice(0, 120) || folder.name;
    if (req.body?.visibility !== undefined) data.visibility = req.body.visibility === 'private' ? 'private' : 'public';
    return prisma.blockFolder.update({ where: { id: folder.id }, data });
  }));

  app.delete(`${P}/block-folders/:id`, { preHandler: requireGrant('block', 'delete') }, handle(async (req) => {
    const user = req.user!;
    const { count } = await prisma.blockFolder.deleteMany({ where: { id: req.params.id, orgId: user.orgId } });
    if (!count) throw new HttpError(404, 'Không tìm thấy thư mục');
    return { ok: true }; // Khối bên trong giữ nguyên (folderId → NULL qua FK SetNull)
  }));

  // ── Khối ──
  app.get(`${P}/blocks`, { preHandler: requireGrant('block', 'access') }, handle(async (req) => {
    const user = req.user!;
    const q = req.query as Record<string, string>;
    const scope = await scopeOf(user);
    const where: any = { orgId: user.orgId, AND: [blockVisibilityWhere(scope, user.id)] };
    if (q.includeArchived !== '1') where.archivedAt = null;
    if (q.folderId === 'none') where.folderId = null;
    else if (q.folderId) where.folderId = q.folderId;
    if (q.actionType) where.actionType = q.actionType;
    if (q.q) where.name = { contains: q.q, mode: 'insensitive' };
    return prisma.block.findMany({
      where,
      orderBy: q.sort === 'recent' ? [{ lastUsedAt: { sort: 'desc', nulls: 'last' } }] : [{ updatedAt: 'desc' }],
      take: Math.min(Number(q.limit) || 200, 500),
      include: { folder: { select: { id: true, name: true, visibility: true } }, createdBy: { select: { id: true, fullName: true } } },
    });
  }));

  app.get(`${P}/blocks/:id`, { preHandler: requireGrant('block', 'access') }, handle(async (req) => {
    const user = req.user!;
    const scope = await scopeOf(user);
    const block = await prisma.block.findFirst({
      where: { id: req.params.id, orgId: user.orgId, ...blockVisibilityWhere(scope, user.id) },
      include: { folder: true, _count: { select: { sequenceSteps: true } } },
    });
    if (!block) throw new HttpError(404, 'Không tìm thấy Khối');
    return block;
  }));

  app.post(`${P}/blocks`, { preHandler: requireGrant('block', 'create') }, handle(async (req) => {
    const user = req.user!;
    const data = validateBlockInput(req.body ?? {}, false);
    return prisma.block.create({
      data: { ...(data as any), content: data.content ?? { items: [] }, orgId: user.orgId, createdById: user.id },
    });
  }));

  app.patch(`${P}/blocks/:id`, { preHandler: requireGrant('block', 'edit') }, handle(async (req) => {
    const user = req.user!;
    const block = await prisma.block.findFirst({ where: { id: req.params.id, orgId: user.orgId } });
    if (!block) throw new HttpError(404, 'Không tìm thấy Khối');
    const data = validateBlockInput({ actionType: block.actionType, ...req.body }, true);
    return prisma.block.update({ where: { id: block.id }, data: data as any });
  }));

  app.post(`${P}/blocks/:id/duplicate`, { preHandler: requireGrant('block', 'create') }, handle(async (req) => {
    const user = req.user!;
    const b = await prisma.block.findFirst({ where: { id: req.params.id, orgId: user.orgId } });
    if (!b) throw new HttpError(404, 'Không tìm thấy Khối');
    return prisma.block.create({
      data: {
        orgId: user.orgId,
        name: `${b.name} (bản sao)`.slice(0, 200),
        actionType: b.actionType,
        content: b.content as any,
        folderId: b.folderId,
        tagIds: b.tagIds,
        createdById: user.id,
      },
    });
  }));

  // Lưu trữ (soft delete) — Khối đang nằm trong chuỗi vẫn giữ để lịch sử không vỡ.
  app.delete(`${P}/blocks/:id`, { preHandler: requireGrant('block', 'delete') }, handle(async (req) => {
    const user = req.user!;
    const { count } = await prisma.block.updateMany({
      where: { id: req.params.id, orgId: user.orgId, archivedAt: null },
      data: { archivedAt: new Date() },
    });
    if (!count) throw new HttpError(404, 'Không tìm thấy Khối');
    return { ok: true };
  }));

  // Xem trước nội dung đã render theo 1 khách (+ nick) cụ thể.
  app.post(`${P}/blocks/:id/preview`, { preHandler: requireGrant('block', 'access') }, handle(async (req) => {
    const user = req.user!;
    const block = await prisma.block.findFirst({ where: { id: req.params.id, orgId: user.orgId } });
    if (!block) throw new HttpError(404, 'Không tìm thấy Khối');
    const res = resolveBlockContent(block.actionType, asObject(block.content));
    const { contactId, nickId } = (req.body ?? {}) as { contactId?: string; nickId?: string };
    if (!res.ok || !contactId) return res;
    const owned = await prisma.contact.count({ where: { id: contactId, orgId: user.orgId } });
    if (!owned) throw new HttpError(404, 'Không tìm thấy khách hàng');
    const resolved = await Promise.all(
      res.resolved.map(async (m) => {
        if (m.messageType === 'text') {
          const det = await renderTemplateDetailed(m.payload.text, contactId, nickId ?? '');
          const styles = m.payload.styles ? shiftStylesForRender(m.payload.text, m.payload.styles, det.values) : null;
          return { ...m, payload: { text: det.rendered, styles } };
        }
        const p = m.payload as Record<string, any>;
        if (p.caption) return { ...m, payload: { ...p, caption: await renderTemplate(p.caption, contactId, nickId ?? '') } } as ResolvedMessage;
        return m;
      }),
    );
    return { ok: true, resolved };
  }));
}
