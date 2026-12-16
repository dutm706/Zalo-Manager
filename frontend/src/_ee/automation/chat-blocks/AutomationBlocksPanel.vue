<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- Tab "Khối" trong panel media của chat: tìm, xem trước, gửi cả Khối vào hội thoại đang mở. -->
<template>
  <div class="abp">
    <v-text-field v-model="q" density="compact" variant="outlined" hide-details placeholder="Tìm Khối…" prepend-inner-icon="mdi-magnify" />
    <div v-if="loading" class="ee-empty"><v-progress-circular indeterminate size="22" /></div>
    <div v-else-if="!filtered.length" class="ee-empty">Chưa có Khối — tạo ở Marketing → Khối nội dung</div>
    <div v-for="b in filtered" :key="b.id" class="abp-row">
      <div class="abp-info"><b>{{ b.name }}</b><div class="ee-muted">{{ summary(b) }}</div></div>
      <button class="btn btn-ghost btn-icon btn-sm" title="Xem trước" @click="preview = b"><v-icon size="16">mdi-eye-outline</v-icon></button>
      <button class="btn btn-soft btn-icon btn-sm" title="Gửi" :disabled="!conversationId || sending" @click="send(b.id)"><v-icon size="16">mdi-send</v-icon></button>
    </div>
    <BlockPreviewDialog v-if="preview" :visible="!!preview" :block="preview" :contact-name="(contact as any)?.fullName ?? undefined" :nick-name="nickName ?? undefined" @send="send" @close="preview = null" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useToast } from '@/composables/use-toast';
import { errMsg } from '../../api';
import { listBlocks, sendBlockToConversation } from '../api/blocks';
import type { Block } from '../api/types';
import BlockPreviewDialog from './BlockPreviewDialog.vue';
import { summary } from './block-summary';

const props = defineProps<{ conversationId: string | null; contact?: unknown; ownerNickId?: string | null; nickName?: string | null }>();
const toast = useToast();
const blocks = ref<Block[]>([]);
const q = ref('');
const loading = ref(false);
const sending = ref(false);
const preview = ref<Block | null>(null);
const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const filtered = computed(() => blocks.value.filter((b) => !q.value || fold(b.name).includes(fold(q.value))));

async function send(blockId: string) {
  if (!props.conversationId || sending.value) return;
  preview.value = null;
  sending.value = true;
  try {
    const r = await sendBlockToConversation(props.conversationId, blockId);
    toast.push(`Đang gửi Khối (${r.totalMessages ?? ''} tin)…`, 'success');
  } catch (e) { toast.push(errMsg(e, 'Không gửi được Khối'), 'error'); } finally { sending.value = false; }
}
onMounted(async () => {
  loading.value = true;
  blocks.value = await listBlocks().catch(() => []);
  loading.value = false;
});
</script>

<style scoped>
.abp { display: flex; flex-direction: column; gap: 6px; padding: 8px; }
.abp-row { display: flex; align-items: center; gap: 4px; padding: 6px 2px; border-bottom: 1px solid var(--line-2); }
.abp-info { flex: 1; min-width: 0; font-size: 13px; }
.abp-info .ee-muted { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
