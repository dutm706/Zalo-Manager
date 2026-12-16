// SPDX-License-Identifier: AGPL-3.0-or-later
/** API Khối dùng trong màn chat (picker / panel). */
import { api } from '@/api/index';
import { blocksApi, type BlockRow } from '../../api';

export interface SendBlockResult {
  accepted?: boolean;
  partial?: boolean;
  sentCount?: number;
  totalMessages?: number;
  errors?: unknown[];
}

export const listBlocks = (q?: string): Promise<BlockRow[]> => blocksApi.list({ actionType: 'send_message', q });
export const listRecentBlocks = (): Promise<BlockRow[]> => blocksApi.list({ actionType: 'send_message', sort: 'recent', limit: '8' });

export async function sendBlockToConversation(conversationId: string, blockId: string): Promise<SendBlockResult> {
  const { data } = await api.post(`/conversations/${conversationId}/send-block`, { blockId });
  return data;
}
