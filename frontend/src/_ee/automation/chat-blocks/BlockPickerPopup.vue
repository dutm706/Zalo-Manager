<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- Popup chọn Khối trong ô soạn tin chat: xem trước hoặc gửi luôn. -->
<template>
  <v-dialog :model-value="visible" max-width="520" scrollable @update:model-value="!$event && emit('close')">
    <v-card>
      <v-card-title class="d-flex align-center">Chọn Khối tin nhắn<v-spacer /><button class="btn btn-ghost btn-icon btn-sm" @click="emit('close')"><v-icon>mdi-close</v-icon></button></v-card-title>
      <v-card-text>
        <v-text-field v-model="q" autofocus density="compact" variant="outlined" hide-details placeholder="Tìm Khối…" prepend-inner-icon="mdi-magnify" class="mb-2" />
        <div v-if="loading" class="ee-empty"><v-progress-circular indeterminate size="24" /></div>
        <div v-else-if="!filtered.length" class="ee-empty">Không có Khối phù hợp</div>
        <div v-for="b in filtered" :key="b.id" class="bp-row">
          <div class="bp-info">
            <b>{{ b.name }}</b>
            <div class="ee-muted">{{ summary(b) }}</div>
          </div>
          <button class="btn btn-ghost btn-sm" @click="emit('preview', b)"><v-icon size="16">mdi-eye-outline</v-icon></button>
          <button class="btn btn-soft btn-sm" @click="emit('send-direct', b)"><v-icon size="16">mdi-send</v-icon> Gửi</button>
        </div>
      </v-card-text>
    </v-card>
  </v-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { listBlocks } from '../api/blocks';
import type { Block } from '../api/types';
import { summary } from './block-summary';

const props = defineProps<{
  visible: boolean;
  contact?: { fullName?: string | null; gender?: string | null; phone?: string | null } | null;
  currentUserName?: string | null;
  ownerNickId?: string | null;
}>();
const emit = defineEmits<{ preview: [block: Block]; 'send-direct': [block: Block]; close: [] }>();
const blocks = ref<Block[]>([]);
const q = ref('');
const loading = ref(false);
const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const filtered = computed(() => blocks.value.filter((b) => !q.value || fold(b.name).includes(fold(q.value))));
watch(() => props.visible, async (v) => {
  if (!v) return;
  loading.value = true;
  blocks.value = await listBlocks().catch(() => []);
  loading.value = false;
}, { immediate: true });
</script>

<style scoped>
.bp-row { display: flex; align-items: center; gap: 6px; padding: 8px 4px; border-bottom: 1px solid var(--line-2); }
.bp-info { flex: 1; min-width: 0; }
.bp-info .ee-muted { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
