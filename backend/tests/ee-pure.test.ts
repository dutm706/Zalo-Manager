// SPDX-License-Identifier: AGPL-3.0-or-later
// Unit test các hàm thuần của bundle _ee (không cần DB / Zalo).
import { describe, it, expect } from 'vitest';
import { matchKeywords } from '../src/_ee/automation/triggers.js';
import { resolveBlockContent } from '../src/_ee/automation/blocks.js';
import { applyTemplate, shiftStylesForRender } from '../src/_ee/automation/template.js';
import { nextRecurringRun, parsePacing } from '../src/_ee/marketing/broadcasts.js';
import { parseRules } from '../src/_ee/automation/sequences.js';
import { parseLeadFields } from '../src/_ee/facebook/facebook.js';
import { inHourWindow, nextWindowOpen } from '../src/_ee/common.js';

const values = { gender: 'Chị', name: 'Trang', sale: 'Bình' } as any;

describe('trigger keywords', () => {
  it('khớp không dấu, không phân biệt hoa thường', () => {
    expect(matchKeywords('Cho em xin BÁO GIÁ ạ', ['bao gia'])).toBe(true);
    expect(matchKeywords('xin chào', ['bao gia'])).toBe(false);
    expect(matchKeywords('giá', ['giá'], 'exact')).toBe(true);
    expect(matchKeywords('giá bao nhiêu', ['giá'], 'exact')).toBe(false);
  });
});

describe('resolveBlockContent', () => {
  it('giữ đúng thứ tự thành phần', () => {
    const r = resolveBlockContent('send_message', { items: [{ type: 'text', text: 'a' }, { type: 'image', url: 'u' }, { type: 'file', url: 'f' }] });
    expect(r.ok).toBe(true);
    expect(r.resolved.map((m) => m.messageType)).toEqual(['text', 'image', 'file']);
  });
  it('biến thể chọn ngẫu nhiên trong tập, style chỉ áp cho bản gốc', () => {
    for (let i = 0; i < 20; i++) {
      const m = resolveBlockContent('send_message', { items: [{ type: 'text', text: 'A', variants: ['B'], styles: [{ st: 'b', start: 0, len: 1 }] }] }).resolved[0] as any;
      expect(['A', 'B']).toContain(m.payload.text);
      expect(m.payload.styles === null).toBe(m.payload.text === 'B');
    }
  });
  it('đọc dạng cũ textVariants/attachments', () => {
    const r = resolveBlockContent('send_message', { textVariants: ['hi'], attachments: [{ kind: 'video', url: 'v' }] });
    expect(r.resolved.map((m) => m.messageType)).toEqual(['text', 'video']);
  });
  it('update_status cần statusId', () => {
    expect(resolveBlockContent('update_status', {}).ok).toBe(false);
    expect(resolveBlockContent('update_status', { statusId: 's' }).ok).toBe(true);
  });
});

describe('template', () => {
  it('thay biến, giữ biến lạ', () => {
    expect(applyTemplate('{gender} {name} {unknown}', values)).toBe('Chị Trang {unknown}');
  });
  it('dịch offset style sau biến', () => {
    const raw = 'Chào {gender} {name} nhé';
    const s = shiftStylesForRender(raw, [{ st: 'b', start: raw.indexOf('nhé'), len: 3 }], values)!;
    const out = applyTemplate(raw, values);
    expect(out.slice(s[0].start, s[0].start + s[0].len)).toBe('nhé');
  });
});

describe('lịch & khung giờ', () => {
  it('lặp hằng ngày / hằng tuần theo giờ VN', () => {
    const from = new Date('2026-12-16T03:00:00Z'); // 10:00 VN thứ 4
    expect(nextRecurringRun({ kind: 'daily', time: '09:00', weekdays: [] }, from).toISOString()).toBe('2026-12-17T02:00:00.000Z');
    expect(nextRecurringRun({ kind: 'daily', time: '11:30', weekdays: [] }, from).toISOString()).toBe('2026-12-16T04:30:00.000Z');
    expect(nextRecurringRun({ kind: 'weekly', time: '09:00', weekdays: [1] }, from).toISOString()).toBe('2026-12-21T02:00:00.000Z');
  });
  it('khung giờ gửi', () => {
    const at10 = new Date('2026-12-16T03:00:00Z');
    expect(inHourWindow(8, 21, at10)).toBe(true);
    expect(inHourWindow(12, 21, at10)).toBe(false);
    const open = nextWindowOpen(12, 21, at10);
    expect(open.getTime()).toBeGreaterThanOrEqual(new Date('2026-12-16T05:00:00Z').getTime());
  });
  it('chuẩn hoá luật / nhịp gửi (giới hạn an toàn)', () => {
    expect(parseRules({ gapMinSec: 1, onReply: 'xyz' })).toMatchObject({ gapMinSec: 5, onReply: 'stop' });
    expect(parsePacing({ maxPerNickPerHour: 9999 }).maxPerNickPerHour).toBe(300);
  });
});

describe('Facebook lead fields', () => {
  it('nhận diện tên/SĐT/email, gom câu trả lời khác', () => {
    const p = parseLeadFields([
      { name: 'first_name', values: ['An'] }, { name: 'last_name', values: ['Nguyễn'] },
      { name: 'phone_number', values: ['+84901234567'] }, { name: 'email', values: ['a@b.vn'] },
      { name: 'ngan_sach', values: ['2 tỷ'] },
    ], {});
    expect(p).toMatchObject({ name: 'Nguyễn An', phone: '+84901234567', email: 'a@b.vn' });
    expect(p.answers.ngan_sach).toBe('2 tỷ');
  });
  it('fieldMap ghi đè & bỏ qua', () => {
    const p = parseLeadFields([{ name: 'sdt_lien_he', values: ['0901'] }, { name: 'spam', values: ['x'] }], { sdt_lien_he: 'phone', spam: 'ignore' });
    expect(p.phone).toBe('0901');
    expect(p.answers.spam).toBeUndefined();
  });
});
