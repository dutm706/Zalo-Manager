// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Render biến trong tin nhắn: {gender} {name} {sale} {phone} ... (xem TemplateVarValues).
 * Biến không biết → giữ nguyên chữ. Giữ được định dạng rich-text: dịch offset style
 * theo độ dài giá trị thật (shiftStylesForRender).
 */
import { prisma } from '../../shared/database/prisma-client.js';
import type { Style, TemplateVarValues } from '../../shared/ee-registry/automation.js';

const TOKEN_RE = /\{([a-z_]+)\}/g;

const words = (s: string | null | undefined) => (s ?? '').trim().split(/\s+/).filter(Boolean);
const lastWord = (s: string | null | undefined) => words(s).at(-1) ?? '';
const firstWord = (s: string | null | undefined) => words(s)[0] ?? '';
const fmtDate = (d: Date | null | undefined) => (d ? new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }).format(d) : '');

export async function buildTemplateValues(contactId: string, nickId: string): Promise<TemplateVarValues> {
  const [contact, nick, friend] = await Promise.all([
    prisma.contact.findUnique({ where: { id: contactId }, include: { statusRef: { select: { name: true } } } }),
    nickId
      ? prisma.zaloAccount.findUnique({ where: { id: nickId }, select: { displayName: true, owner: { select: { fullName: true } } } })
      : null,
    nickId
      ? prisma.friend.findFirst({
          where: { contactId, zaloAccountId: nickId },
          select: { zaloUidInNick: true, zaloDisplayName: true, friendshipStatus: true, becameFriendAt: true, statusRef: { select: { name: true } } },
        })
      : null,
  ]);
  const c: any = contact ?? {};
  const f: any = friend ?? {};
  const n: any = nick ?? {};
  const zaloName = f.zaloDisplayName || c.fullName || '';
  const nameFull = c.crmName || c.fullName || zaloName;
  const saleFull = n.owner?.fullName ?? '';
  const nextAppt = c.nextAppointment as Date | null;
  return {
    gender: c.gender === 'male' ? 'Anh' : c.gender === 'female' ? 'Chị' : 'Anh/Chị',
    name: lastWord(nameFull),
    name_full: nameFull,
    name_first: firstWord(nameFull),
    crm_full: c.crmName ?? '',
    crm_first: firstWord(c.crmName),
    crm_last: lastWord(c.crmName),
    phone: c.phone ?? '',
    email: c.email ?? '',
    facebook: c.socialFacebook ?? '',
    tiktok: c.socialTiktok ?? '',
    age: c.birthYear ? String(new Date().getFullYear() - c.birthYear) : '',
    occupation: c.occupation ?? '',
    province: c.province ?? '',
    district: c.district ?? '',
    ward: c.ward ?? '',
    address: c.addressLine ?? '',
    income: c.incomeRange ?? '',
    status: c.statusRef?.name ?? c.status ?? '',
    nick_status: f.statusRef?.name ?? '',
    source: c.source ?? '',
    next_appt: nextAppt ? fmtDate(nextAppt) : '',
    score: String(c.leadScore ?? ''),
    first_active: fmtDate(c.firstContactDate),
    last_active: fmtDate(c.lastActivity),
    last_message: c.lastInboundPreview ?? '',
    last_inbound: fmtDate(c.lastInboundAt),
    last_outbound: fmtDate(c.lastOutboundAt),
    last_interaction: fmtDate(c.lastInteractionAt),
    msg_count: String((c.totalInbound ?? 0) + (c.totalOutbound ?? 0)),
    uid: f.zaloUidInNick ?? '',
    nick_name: n.displayName ?? '',
    kb_status: f.friendshipStatus === 'accepted' ? 'Đã kết bạn' : f.friendshipStatus ? 'Chưa kết bạn' : '',
    became_friend: fmtDate(f.becameFriendAt),
    zalo_name: zaloName,
    sale: lastWord(saleFull),
    sale_full: saleFull,
    date: fmtDate(new Date()),
  };
}

export function applyTemplate(raw: string, values: TemplateVarValues): string {
  const v = values as unknown as Record<string, string>;
  return raw.replace(TOKEN_RE, (m, key: string) => (key in v ? v[key] : m));
}

export async function renderTemplateDetailed(raw: string, contactId: string, nickId: string) {
  const values = await buildTemplateValues(contactId, nickId);
  return { rendered: applyTemplate(raw, values), values };
}

export async function renderTemplate(raw: string, contactId: string, nickId: string): Promise<string> {
  if (!raw || !TOKEN_RE.test(raw)) return raw;
  TOKEN_RE.lastIndex = 0;
  return (await renderTemplateDetailed(raw, contactId, nickId)).rendered;
}

/** Dịch offset style từ text gốc (có {biến}) sang text đã render. */
export function shiftStylesForRender(rawText: string, styles: Style[], values: TemplateVarValues): Style[] | null {
  const v = values as unknown as Record<string, string>;
  const tokens: Array<{ start: number; end: number; delta: number; newLen: number }> = [];
  for (const m of rawText.matchAll(TOKEN_RE)) {
    if (!(m[1] in v)) continue;
    const start = m.index ?? 0;
    const newLen = v[m[1]].length;
    tokens.push({ start, end: start + m[0].length, delta: newLen - m[0].length, newLen });
  }
  if (!tokens.length) return styles;
  // edge='start': vị trí nằm trong token → đầu token; 'end' → cuối token đã render.
  const map = (pos: number, edge: 'start' | 'end') => {
    let shift = 0;
    for (const t of tokens) {
      if (pos >= t.end) shift += t.delta;
      else if (pos > t.start) return t.start + shift + (edge === 'end' ? t.newLen : 0);
      else break;
    }
    return pos + shift;
  };
  return styles
    .map((s) => {
      const start = map(s.start, 'start');
      const end = map(s.start + s.len, 'end');
      return { ...s, start, len: Math.max(0, end - start) };
    })
    .filter((s) => s.len > 0);
}
