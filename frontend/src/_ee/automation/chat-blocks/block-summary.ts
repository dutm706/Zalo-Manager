// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BlockItem, BlockRow } from '../../api';

const LABEL: Record<string, string> = { image: 'ảnh', album: 'album', video: 'video', file: 'tệp' };

/** Mô tả ngắn nội dung Khối: câu chữ đầu + số media. */
export function summary(b: BlockRow): string {
  const items = (b.content?.items ?? []) as BlockItem[];
  const text = items.find((i) => i.type === 'text') as { text: string } | undefined;
  const media = items.filter((i) => i.type !== 'text').map((i) => LABEL[i.type]).join(', ');
  return [text?.text?.slice(0, 80), media && `+ ${media}`].filter(Boolean).join(' ') || '(trống)';
}
