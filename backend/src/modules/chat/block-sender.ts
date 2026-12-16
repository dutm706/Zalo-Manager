// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * block-sender.ts — đường gửi Khối DUY NHẤT cho cả gửi tay (chat), chuỗi chăm sóc
 * (sequence) và gửi hàng loạt (broadcast).
 *
 * Nhận danh sách tin đã resolve (text/image/album/video/file), gửi TUẦN TỰ qua zaloOps
 * (đã có rate-limit + auto reconnect), render biến {name}/{sale}…, lưu Message,
 * phát socket realtime, cập nhật aggregate hội thoại/khách. Lỗi giữa chừng → dừng,
 * KHÔNG retry (tránh gửi trùng cho khách).
 */
import { randomUUID } from 'node:crypto';
import type { Server } from 'socket.io';
import { prisma } from '../../shared/database/prisma-client.js';
import { logger } from '../../shared/utils/logger.js';
import { zaloOps } from '../../shared/zalo-operations.js';
import { zaloPool } from '../zalo/zalo-pool.js';
import { sendNativeVideo } from '../../shared/video-processor.js';
import { emitChatMessage } from '../../shared/realtime/emit-chat.js';
import { downloadMediaToTemp, extractZaloMsgId } from './chat-media-helpers.js';
import { buildSendFileName } from '../media/media-routes.js';
import { bumpUsage } from '../media/media-service.js';
import { applyContactAggregateFromMessage, applyFriendAggregate } from '../contacts/contact-aggregate.js';
import {
  renderTemplate,
  renderTemplateDetailed,
  shiftStylesForRender,
  type ResolvedMessage,
} from '../../shared/ee-registry/automation.js';

export interface BlockSendTarget {
  orgId: string;
  conversationId: string;
  zaloAccountId: string;
  threadId: string;
  threadType: 0 | 1;
  contactId: string | null;
  nickZaloUid: string;
  privacyMode: string;
  ownerUserId: string | null;
}

export interface BlockSendOptions {
  /** metadata.sender gắn vào Message (badge trong chat). */
  sender: { kind: 'user_crm' | 'bot_automation'; name: string; detail: string; blockId?: string };
  sentVia: 'user' | 'automation';
  /** User CRM bấm gửi (null khi automation). */
  userId: string | null;
  io?: Server | null;
}

export interface BlockSendResult {
  sentCount: number;
  total: number;
  errors: Array<{ index: number; type: string; message: string; code?: string }>;
}

/** Tải hội thoại + kiểm tra điều kiện gửi được. Trả lỗi dạng chuỗi để caller tự map HTTP/log. */
export async function loadBlockSendTarget(
  conversationId: string,
): Promise<{ ok: true; target: BlockSendTarget } | { ok: false; error: string }> {
  const conv = await prisma.conversation.findUnique({
    where: { id: conversationId },
    include: { zaloAccount: { select: { zaloUid: true, privacyMode: true, ownerUserId: true } } },
  });
  if (!conv || conv.deletedAt) return { ok: false, error: 'conversation_not_found' };
  if (conv.isVirtual) return { ok: false, error: 'virtual_conversation' };
  if (!conv.externalThreadId) return { ok: false, error: 'no_thread' };
  if (!zaloPool.getInstance(conv.zaloAccountId)?.api) return { ok: false, error: 'nick_not_connected' };
  return {
    ok: true,
    target: {
      orgId: conv.orgId,
      conversationId: conv.id,
      zaloAccountId: conv.zaloAccountId,
      threadId: conv.externalThreadId,
      threadType: conv.threadType === 'group' ? 1 : 0,
      contactId: conv.contactId,
      nickZaloUid: conv.zaloAccount.zaloUid ?? '',
      privacyMode: conv.zaloAccount.privacyMode,
      ownerUserId: conv.zaloAccount.ownerUserId,
    },
  };
}

// Media gửi từ Khối thường chỉ có url+mediaAssetId → truy Kho lấy đủ tên/mime/size để
// Zalo + CRM hiện file-card đúng (thiếu mime → bubble rơi về link trần).
async function resolveMediaMeta(
  mediaAssetId: string | undefined,
  fallback: { filename?: string; mimeType?: string; sizeBytes?: number },
): Promise<{ name: string; mime: string; size: number }> {
  let name = (fallback.filename ?? '').trim();
  let mime = (fallback.mimeType ?? '').trim();
  let size = fallback.sizeBytes ?? 0;
  if ((!name || !mime || !size) && mediaAssetId) {
    const a = await prisma.mediaAsset
      .findUnique({
        where: { id: mediaAssetId },
        select: {
          originalFilename: true,
          name: true,
          blobs: { where: { variantType: 'original' }, take: 1, select: { mimeType: true, sizeBytes: true } },
        },
      })
      .catch(() => null);
    if (a) {
      if (!name) name = (a.originalFilename || a.name || '').trim();
      if (!mime) mime = (a.blobs[0]?.mimeType || '').trim();
      if (!size) size = a.blobs[0]?.sizeBytes ?? 0;
    }
  }
  return { name, mime, size };
}

type Persist = {
  sdkResult: unknown;
  content: string;
  contentType: string;
  albumKey?: string;
  albumIndex?: number;
  albumTotal?: number;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Gửi tuần tự các tin đã resolve. Delay 0.8–2.5s giữa các tin (chống Zalo coi spam).
 * Lỗi 1 tin → dừng vòng (đã gửi bao nhiêu thì giữ).
 */
export async function sendResolvedMessages(
  target: BlockSendTarget,
  resolved: ResolvedMessage[],
  opts: BlockSendOptions,
): Promise<BlockSendResult> {
  const { zaloAccountId, threadId, threadType, contactId, conversationId } = target;
  const io = opts.io ?? zaloPool.getIO();
  const result: BlockSendResult = { sentCount: 0, total: resolved.length, errors: [] };

  if (process.env.AUTOMATION_STUB_MODE === 'true') {
    logger.info(`[block-sender STUB] ${resolved.map((m) => m.messageType).join(' → ')} nick=${zaloAccountId} conv=${conversationId}`);
    return { ...result, sentCount: resolved.length };
  }

  const renderCaption = (cap?: string) =>
    cap && contactId ? renderTemplate(cap, contactId, zaloAccountId) : Promise.resolve(cap ?? '');
  let last: { id: string; content: string | null; contentType: string; sentAt: Date } | null = null;

  for (let i = 0; i < resolved.length; i++) {
    const m = resolved[i];
    if (i > 0) await sleep(800 + Math.floor(Math.random() * 1700));
    const cleanups: Array<() => Promise<void>> = [];
    const toPersist: Persist[] = [];
    try {
      if (m.messageType === 'text') {
        const rawStyles = Array.isArray(m.payload.styles) ? m.payload.styles : [];
        let rendered = m.payload.text;
        let styles = rawStyles;
        if (contactId) {
          const det = await renderTemplateDetailed(m.payload.text, contactId, zaloAccountId);
          rendered = det.rendered;
          styles = rawStyles.length ? (shiftStylesForRender(m.payload.text, rawStyles, det.values) ?? []) : rawStyles;
        }
        const payload: Record<string, unknown> = { msg: rendered };
        if (styles.length) payload.styles = styles;
        const sdkResult = await zaloOps.sendMessage(zaloAccountId, threadId, threadType, payload, io);
        toPersist.push({
          sdkResult,
          content: styles.length
            ? JSON.stringify({ title: rendered, action: 'rtf', params: JSON.stringify({ styles }) })
            : rendered,
          contentType: styles.length ? 'rich' : 'text',
        });
      } else if (m.messageType === 'image') {
        const caption = await renderCaption(m.payload.caption);
        const dl = await downloadMediaToTemp({ url: m.payload.url }, 'image');
        cleanups.push(dl.cleanup);
        const sdkResult = await zaloOps.sendFile(zaloAccountId, threadId, threadType, [dl.path], io, caption);
        toPersist.push({ sdkResult, content: JSON.stringify({ href: m.payload.url, thumb: m.payload.url, size: 0 }), contentType: 'image' });
      } else if (m.messageType === 'album') {
        const items = m.payload.items.slice(0, 12); // giới hạn SDK 12 ảnh/cụm
        const paths: string[] = [];
        for (const it of items) {
          const dl = await downloadMediaToTemp({ url: it.url }, 'image');
          cleanups.push(dl.cleanup);
          paths.push(dl.path);
        }
        const sdkResult = await zaloOps.sendImage(zaloAccountId, threadId, threadType, paths, io, await renderCaption(items[0]?.caption));
        const albumKey = randomUUID();
        items.forEach((it, k) =>
          toPersist.push({
            sdkResult: k === 0 ? sdkResult : {},
            content: JSON.stringify({ href: it.url, thumb: it.url, size: 0 }),
            contentType: 'image',
            albumKey,
            albumIndex: k,
            albumTotal: items.length,
          }),
        );
      } else if (m.messageType === 'video') {
        const caption = await renderCaption(m.payload.caption);
        const dl = await downloadMediaToTemp({ url: m.payload.url }, 'video');
        cleanups.push(dl.cleanup);
        let sdkResult: unknown;
        const api = zaloPool.getInstance(zaloAccountId)?.api;
        try {
          if (!api) throw new Error('nick_not_connected');
          sdkResult = await sendNativeVideo({ api: api as any, threadId, threadType, videoPath: dl.path });
        } catch (vErr) {
          logger.warn('[block-sender] native video lỗi, fallback sendFile:', vErr);
          sdkResult = await zaloOps.sendFile(zaloAccountId, threadId, threadType, [dl.path], io, caption);
        }
        const thumb = m.payload.thumbnailUrl ?? m.payload.url;
        toPersist.push({
          sdkResult,
          content: JSON.stringify({ href: m.payload.url, thumb, thumbUrl: thumb, thumbnail: thumb, size: 0 }),
          contentType: 'video',
        });
      } else if (m.messageType === 'file') {
        const caption = await renderCaption(m.payload.caption);
        const meta = await resolveMediaMeta(m.payload.mediaAssetId, {
          filename: m.payload.filename,
          mimeType: m.payload.mimeType,
          sizeBytes: m.payload.sizeBytes,
        });
        const sendName = buildSendFileName(
          { name: meta.name, originalFilename: meta.name || null },
          { mimeType: meta.mime, publicUrl: m.payload.url },
        );
        const dl = await downloadMediaToTemp({ url: m.payload.url, filename: sendName }, 'file');
        cleanups.push(dl.cleanup);
        const sdkResult = await zaloOps.sendFile(zaloAccountId, threadId, threadType, [dl.path], io, caption);
        toPersist.push({
          sdkResult,
          content: JSON.stringify({ href: m.payload.url, name: sendName, size: meta.size || 0, mime: meta.mime || 'application/octet-stream' }),
          contentType: 'file',
        });
      } else {
        continue; // friend_request / update_status không phải tin gửi
      }

      for (const p of toPersist) {
        const zaloMsgId = extractZaloMsgId(p.sdkResult);
        const created = await prisma.message.create({
          data: {
            id: randomUUID(),
            conversationId,
            zaloMsgId: zaloMsgId || null,
            zaloMsgIdNum: zaloMsgId && /^\d+$/.test(zaloMsgId) ? BigInt(zaloMsgId) : null,
            senderType: 'self',
            senderUid: target.nickZaloUid,
            senderName: opts.sentVia === 'automation' ? 'Automation' : 'Staff',
            content: p.content,
            contentType: p.contentType,
            sentAt: new Date(),
            repliedByUserId: opts.userId,
            sentVia: opts.sentVia,
            metadata: { sender: opts.sender },
            ...(p.albumKey ? { albumKey: p.albumKey, albumIndex: p.albumIndex, albumTotal: p.albumTotal } : {}),
          },
        });
        last = { id: created.id, content: created.content, contentType: created.contentType, sentAt: created.sentAt };
        result.sentCount++;
        if (io) {
          await emitChatMessage({
            io,
            orgId: target.orgId,
            accountId: zaloAccountId,
            conversationId,
            message: { ...created, zaloMsgIdNum: created.zaloMsgIdNum?.toString() ?? null },
            privacyMode: target.privacyMode,
            ownerUserId: target.ownerUserId,
          });
        }
      }
      // Đo hiệu quả media: bump usage cho asset trong Kho.
      const p = m.payload as Record<string, unknown>;
      const ids =
        m.messageType === 'album'
          ? ((p.items as Array<{ mediaAssetId?: string }>) ?? []).map((it) => it.mediaAssetId)
          : [p.mediaAssetId as string | undefined];
      for (const aid of ids) if (aid) bumpUsage(aid).catch(() => {});
    } catch (err: any) {
      result.errors.push({ index: i, type: m.messageType, message: err?.message ?? String(err), code: err?.code });
      logger.warn(`[block-sender] tin ${i + 1}/${resolved.length} (${m.messageType}) lỗi: ${err?.message ?? err} — dừng`);
      break;
    } finally {
      for (const c of cleanups) await c().catch(() => {});
    }
  }

  if (last) {
    await prisma.conversation
      .update({ where: { id: conversationId }, data: { lastMessageAt: last.sentAt, isReplied: true, unreadCount: 0 } })
      .catch((err) => logger.warn(`[block-sender] conversation aggregate lỗi (${conversationId}):`, err));
    const agg = {
      conversationId,
      message: { id: last.id, content: last.content, contentType: last.contentType, sentAt: last.sentAt, senderType: 'self' as const },
      outboundUserId: opts.userId,
    };
    void applyContactAggregateFromMessage(agg);
    void applyFriendAggregate(agg);
  }
  return result;
}
