<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- Xem trước nội dung Khối trước khi gửi trong chat. -->
<template>
  <v-dialog :model-value="visible" max-width="480" scrollable @update:model-value="!$event && emit('close')">
    <v-card>
      <v-card-title>{{ block.name }}</v-card-title>
      <v-card-subtitle>Gửi tới {{ contactName ?? 'khách' }} qua {{ nickName ?? 'nick' }} — biến {…} được thay bằng dữ liệu thật khi gửi</v-card-subtitle>
      <v-card-text class="d-flex flex-column ga-2">
        <template v-for="(it, i) in items" :key="i">
          <div v-if="it.type === 'text'" class="bpv-bubble">{{ it.text }}<div v-if="it.variants?.length" class="ee-muted mt-1">+ {{ it.variants.length }} biến thể (chọn ngẫu nhiên khi gửi)</div></div>
          <div v-else-if="it.type === 'album'" class="bpv-album"><img v-for="(m, k) in it.items.slice(0, 6)" :key="k" :src="m.url" alt="" /></div>
          <img v-else-if="it.type === 'image'" :src="it.url" class="bpv-img" alt="" />
          <div v-else class="bpv-bubble"><v-icon size="16">{{ it.type === 'video' ? 'mdi-video-outline' : 'mdi-paperclip' }}</v-icon> {{ it.filename || it.url.split('/').pop() }}</div>
        </template>
      </v-card-text>
      <v-card-actions>
        <v-spacer />
        <button class="btn btn-ghost btn-sm" @click="emit('close')">Đóng</button>
        <button v-if="!previewOnly" class="btn btn-primary btn-sm" @click="emit('send', block.id)"><v-icon size="16">mdi-send</v-icon> Gửi Khối</button>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { Block } from '../api/types';
import type { BlockItem } from '../../api';

const props = defineProps<{ visible: boolean; block: Block; contactName?: string; nickName?: string; previewOnly?: boolean }>();
const emit = defineEmits<{ send: [blockId: string]; close: [] }>();
const items = computed(() => (props.block.content?.items ?? []) as any[] as Array<BlockItem & Record<string, any>>);
</script>

<style scoped>
.bpv-bubble { align-self: flex-end; max-width: 85%; background: var(--brand-soft); color: var(--ink); border-radius: 12px 12px 2px 12px; padding: 8px 12px; white-space: pre-line; font-size: 13.5px; }
.bpv-img { align-self: flex-end; max-width: 70%; border-radius: 10px; }
.bpv-album { align-self: flex-end; display: grid; grid-template-columns: repeat(3, 70px); gap: 3px; }
.bpv-album img { width: 70px; height: 70px; object-fit: cover; border-radius: 6px; }
</style>
