// SPDX-License-Identifier: AGPL-3.0-or-later
/** Nhãn tiếng Việt + màu chip dùng chung. */
export const TRIGGER_EVENTS: Array<{ value: string; title: string; hint: string }> = [
  { value: 'first_message_received', title: 'Khách nhắn tin lần đầu', hint: 'Tin nhắn đầu tiên của khách tới 1 nick' },
  { value: 'keyword_match', title: 'Tin nhắn chứa từ khoá', hint: 'Không phân biệt hoa thường / dấu' },
  { value: 'message_received', title: 'Mọi tin nhắn đến', hint: 'Mỗi khách chỉ vào chuỗi 1 lần' },
  { value: 'friendship_accepted', title: 'Kết bạn Zalo thành công', hint: 'Khách đồng ý / gửi lời mời kết bạn được chấp nhận' },
  { value: 'customer_list_entry_created', title: 'Khách vào Tệp khách hàng', hint: 'Khi dòng trong tệp được liên kết với khách có Zalo' },
  { value: 'contact_created', title: 'Tạo khách hàng mới', hint: 'Sale tạo khách thủ công trên CRM' },
];
export const eventTitle = (v: string) => TRIGGER_EVENTS.find((e) => e.value === v)?.title ?? v;

export const BROADCAST_STATES: Record<string, { label: string; chip: string }> = {
  draft: { label: 'Nháp', chip: 'chip-grey' },
  scheduled: { label: 'Đã hẹn giờ', chip: 'chip-purple' },
  materializing: { label: 'Đang chuẩn bị', chip: 'chip-blue' },
  running: { label: 'Đang gửi', chip: 'chip-blue' },
  paused: { label: 'Tạm dừng', chip: 'chip-amber' },
  completed: { label: 'Hoàn tất', chip: 'chip-green' },
  cancelled: { label: 'Đã huỷ', chip: 'chip-red' },
};

export const RECIPIENT_STATES: Record<string, { label: string; chip: string }> = {
  pending: { label: 'Chờ gửi', chip: 'chip-grey' },
  sending: { label: 'Đang gửi', chip: 'chip-blue' },
  sent: { label: 'Đã gửi', chip: 'chip-green' },
  failed: { label: 'Lỗi', chip: 'chip-red' },
  skipped: { label: 'Bỏ qua', chip: 'chip-amber' },
};

export const CLOSE_REASONS: Record<string, string> = {
  completed: 'Hoàn tất chuỗi',
  customer_replied: 'Khách đã trả lời',
  sale_resolved: 'Sale đóng',
  customer_blocked: 'Khách chặn nick',
  status_reached: 'Đạt trạng thái đóng',
  no_thread: 'Không còn hội thoại',
  send_failed: 'Gửi lỗi nhiều lần',
  source_done: 'Chuỗi bị xoá',
};

export const WEEKDAYS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

export function fmtDateTime(v: string | null | undefined): string {
  if (!v) return '—';
  return new Date(v).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' });
}

export function fmtDelay(min: number): string {
  if (!min) return 'ngay lập tức';
  if (min % 1440 === 0) return `${min / 1440} ngày`;
  if (min % 60 === 0) return `${min / 60} giờ`;
  return `${min} phút`;
}

export const contactName = (c: { crmName?: string | null; fullName?: string | null; phone?: string | null } | null | undefined) =>
  c?.crmName || c?.fullName || c?.phone || 'Khách';
