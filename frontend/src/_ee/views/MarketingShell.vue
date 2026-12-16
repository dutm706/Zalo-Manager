<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- Khung menu Marketing: Chiến dịch · Chuỗi · Trigger · Phiên chăm sóc · Khối · Tệp KH · Quét nhóm -->
<template>
  <div class="mkt-shell">
    <aside class="mkt-side">
      <div class="mkt-head"><v-icon size="20">mdi-bullhorn-variant-outline</v-icon><span>Marketing</span></div>
      <template v-for="g in groups" :key="g.title">
        <div v-if="g.items.length" class="mkt-group">{{ g.title }}</div>
        <RouterLink v-for="it in g.items" :key="it.to" :to="it.to" class="mkt-link" :class="{ on: isActive(it.to) }">
          <v-icon size="18">{{ it.icon }}</v-icon><span>{{ it.label }}</span>
        </RouterLink>
      </template>
    </aside>
    <main class="mkt-main"><router-view /></main>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { useAuthStore } from '@/stores/auth';

const route = useRoute();
const auth = useAuthStore();
const ALL = [
  { title: 'Gửi tin', items: [
    { to: '/marketing/broadcasts', label: 'Chiến dịch gửi hàng loạt', icon: 'mdi-send-clock-outline', resource: 'broadcast' },
    { to: '/marketing/sequences', label: 'Chuỗi chăm sóc', icon: 'mdi-timeline-clock-outline', resource: 'sequence' },
    { to: '/marketing/triggers', label: 'Trigger tự động', icon: 'mdi-lightning-bolt-outline', resource: 'trigger' },
    { to: '/marketing/care-sessions', label: 'Phiên chăm sóc', icon: 'mdi-account-heart-outline', resource: 'care_session' },
  ] },
  { title: 'Nội dung & dữ liệu', items: [
    { to: '/marketing/blocks', label: 'Khối nội dung', icon: 'mdi-message-text-outline', resource: 'block' },
    { to: '/marketing/lists', label: 'Tệp khách hàng', icon: 'mdi-format-list-bulleted', resource: 'customer_list' },
    { to: '/marketing/group-scan', label: 'Quét nhóm', icon: 'mdi-account-group-outline', resource: '' },
  ] },
];
const groups = computed(() => ALL.map((g) => ({ ...g, items: g.items.filter((i) => !i.resource || auth.canAccess(i.resource)) })));
const isActive = (to: string) => route.path === to || route.path.startsWith(`${to}/`);
</script>

<style scoped>
.mkt-shell { display: flex; height: 100%; min-height: 0; }
.mkt-side { flex: 0 0 230px; border-right: 1px solid var(--line); background: var(--surface); display: flex; flex-direction: column; padding: 12px 8px; gap: 2px; overflow-y: auto; }
.mkt-head { display: flex; align-items: center; gap: 8px; padding: 8px 10px 10px; font-weight: 700; color: var(--ink); font-size: 15px; }
.mkt-group { font-size: 11px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; color: var(--ink-4); padding: 12px 12px 4px; }
.mkt-link { display: flex; align-items: center; gap: 10px; padding: 8px 12px; border-radius: 8px; color: var(--ink-2); text-decoration: none; font-size: 13.5px; }
.mkt-link:hover { background: var(--surface-3); }
.mkt-link.on { background: var(--brand-soft); color: var(--brand-700); font-weight: 600; }
.mkt-main { flex: 1; min-width: 0; overflow: auto; }
@media (max-width: 768px) {
  .mkt-shell { flex-direction: column; }
  .mkt-side { flex: 0 0 auto; flex-direction: row; overflow-x: auto; border-right: none; border-bottom: 1px solid var(--line); }
  .mkt-head, .mkt-group { display: none; }
  .mkt-link { white-space: nowrap; }
}
</style>
