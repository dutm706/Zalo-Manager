<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- Báo cáo Automation & Chăm sóc: hiệu quả từng chuỗi, chiến dịch, nhật ký sự kiện gần đây. -->
<template>
  <div class="ee-body">
    <div class="ee-title">Automation & Chăm sóc</div>
    <div class="ee-stats">
      <div class="ee-stat"><div class="v">{{ sum('activeSessions') }}</div><div class="l">Phiên đang chạy</div></div>
      <div class="ee-stat"><div class="v">{{ sum('enrolledCount') }}</div><div class="l">Khách đã vào chuỗi</div></div>
      <div class="ee-stat"><div class="v">{{ replyRate }}%</div><div class="l">Tỉ lệ khách trả lời</div></div>
      <div class="ee-stat"><div class="v">{{ broadcasts.reduce((a, b) => a + b.sentCount, 0).toLocaleString('vi-VN') }}</div><div class="l">Tin chiến dịch đã gửi</div></div>
    </div>

    <div class="card">
      <div class="card-head"><b>Hiệu quả chuỗi chăm sóc</b></div>
      <table class="tbl">
        <thead><tr><th>Chuỗi</th><th>Đã vào</th><th>Đang chạy</th><th>Hoàn tất</th><th>Khách trả lời</th><th>Tỉ lệ trả lời</th><th>Lỗi</th></tr></thead>
        <tbody>
          <tr v-for="s in sequences" :key="s.id">
            <td class="cell-strong">{{ s.name }}</td><td>{{ s.enrolledCount }}</td><td>{{ s.activeSessions }}</td><td>{{ s.completedCount }}</td>
            <td>{{ s.replyCountCached }}</td><td>{{ s.enrolledCount ? Math.round((s.replyCountCached / s.enrolledCount) * 100) : 0 }}%</td><td>{{ s.failedCount }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div class="card">
      <div class="card-head"><b>Nhật ký gần đây</b></div>
      <table class="tbl">
        <thead><tr><th>Thời điểm</th><th>Sự kiện</th><th>Chi tiết</th></tr></thead>
        <tbody>
          <tr v-for="e in events" :key="e.id">
            <td>{{ fmtDateTime(e.createdAt) }}</td>
            <td><span class="chip" :class="e.eventPriority === 'warning' ? 'chip-amber' : e.eventType.includes('fail') || e.eventType.includes('error') ? 'chip-red' : 'chip-grey'">{{ e.eventType }}</span></td>
            <td class="ee-muted">{{ e.summary }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { broadcastsApi, sequencesApi, sessionsApi, type BroadcastRow, type SequenceRow } from '../api';
import { fmtDateTime } from '../labels';

const sequences = ref<SequenceRow[]>([]);
const broadcasts = ref<BroadcastRow[]>([]);
const events = ref<Awaited<ReturnType<typeof sessionsApi.automationEvents>>>([]);
const sum = (k: 'activeSessions' | 'enrolledCount') => sequences.value.reduce((a, s) => a + (s[k] ?? 0), 0);
const replyRate = computed(() => {
  const e = sum('enrolledCount');
  return e ? Math.round((sequences.value.reduce((a, s) => a + s.replyCountCached, 0) / e) * 100) : 0;
});
onMounted(async () => {
  [sequences.value, broadcasts.value, events.value] = await Promise.all([
    sequencesApi.list().catch(() => []), broadcastsApi.list().catch(() => []), sessionsApi.automationEvents({ limit: 100 }).catch(() => []),
  ]);
});
</script>
