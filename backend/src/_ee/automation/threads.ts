// SPDX-License-Identifier: AGPL-3.0-or-later
/** Tìm hội thoại 1-1 (nick ↔ khách) để automation gửi tin; tạo mới từ Friend nếu cần. */
import { randomUUID } from 'node:crypto';
import { prisma } from '../../shared/database/prisma-client.js';

export interface ThreadRef {
  nickId: string;
  conversationId: string;
  externalThreadId: string;
}

/**
 * Ưu tiên: hội thoại sẵn có (nick ưu tiên → hội thoại mới nhất) → Friend có UID trong nick.
 * allowedNickIds = null → mọi nick chưa lưu trữ của org.
 */
export async function resolveThread(
  orgId: string,
  contactId: string,
  opts: { allowedNickIds?: string[] | null; preferNickId?: string | null } = {},
): Promise<ThreadRef | null> {
  const nickFilter = opts.allowedNickIds?.length ? { in: opts.allowedNickIds } : undefined;
  const convs = await prisma.conversation.findMany({
    where: {
      orgId,
      contactId,
      threadType: 'user',
      isVirtual: false,
      deletedAt: null,
      externalThreadId: { not: null },
      zaloAccount: { archivedAt: null },
      ...(nickFilter ? { zaloAccountId: nickFilter } : {}),
    },
    select: { id: true, zaloAccountId: true, externalThreadId: true },
    orderBy: [{ lastMessageAt: { sort: 'desc', nulls: 'last' } }],
    take: 20,
  });
  const conv = convs.find((c) => c.zaloAccountId === opts.preferNickId) ?? convs[0];
  if (conv?.externalThreadId) {
    return { nickId: conv.zaloAccountId, conversationId: conv.id, externalThreadId: conv.externalThreadId };
  }

  const friends = await prisma.friend.findMany({
    where: {
      orgId,
      contactId,
      removedAt: null,
      zaloUidInNick: { not: '' },
      zaloAccount: { archivedAt: null },
      ...(nickFilter ? { zaloAccountId: nickFilter } : {}),
    },
    select: { zaloAccountId: true, zaloUidInNick: true, friendshipStatus: true },
    take: 20,
  });
  const friend =
    friends.find((f) => f.zaloAccountId === opts.preferNickId) ??
    friends.find((f) => f.friendshipStatus === 'accepted') ??
    friends[0];
  if (!friend) return null;
  const conversationId = await ensureUserConversation(orgId, friend.zaloAccountId, contactId, friend.zaloUidInNick);
  return { nickId: friend.zaloAccountId, conversationId, externalThreadId: friend.zaloUidInNick };
}

export async function ensureUserConversation(orgId: string, nickId: string, contactId: string, uid: string): Promise<string> {
  const existing = await prisma.conversation.findFirst({
    where: { zaloAccountId: nickId, externalThreadId: uid },
    select: { id: true },
  });
  if (existing) return existing.id;
  try {
    const created = await prisma.conversation.create({
      data: { id: randomUUID(), orgId, zaloAccountId: nickId, contactId, threadType: 'user', externalThreadId: uid },
      select: { id: true },
    });
    return created.id;
  } catch {
    // Race tạo song song (unique nick+thread) → đọc lại.
    const again = await prisma.conversation.findFirst({ where: { zaloAccountId: nickId, externalThreadId: uid }, select: { id: true } });
    if (!again) throw new Error('ensure_conversation_failed');
    return again.id;
  }
}
