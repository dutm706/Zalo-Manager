<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- Chi tiết chiến dịch: tiến độ theo trạng thái, theo từng nick, danh sách người nhận. -->
<template>
  <div class="ee-page">
    <div class="ee-top">
      <div>
        <RouterLink to="/marketing/broadcasts" class="ee-muted"><v-icon size="14">mdi-arrow-left</v-icon> Chiến dịch</RouterLink>
        <div class="ee-title">{{ b?.name ?? '…' }}
          <span v-if="b" class="chip" :class="BROADCAST_STATES[b.state]?.chip">{{ BROADCAST_STATES[b.state]?.label ?? b.state }}</span>
        </div>
        <div v-if="b" class="ee-sub">Khối: {{ b.block?.name ?? '—' }} · Lượt chạy #{{ b.runNo }} · Bắt đầu {{ fmtDateTime(b.startedAt) }}<span v-if="b.completedAt"> · Xong {{ fmtDateTime(b.completedAt) }}</span></div>
        <div v-if="b?.workerStats?.lastError" class="chip chip-red mt-1">Lỗi gần nhất: {{ b.workerStats.lastError }}</div>
      </div>
      <div v-if="b" class="ee-actions">
        <button v-if="['running', 'scheduled'].includes(b.state)" class="btn btn-ghost btn-sm" @click="act('pause')"><v-icon size="16">mdi-pause</v-icon> Tạm dừng</button>
        <button v-if="b.state === 'paused'" class="btn btn-primary btn-sm" @click="act('resume')"><v-icon size="16">mdi-play</v-icon> Tiếp tục</button>
        <button v-if="['running', 'scheduled', 'paused'].includes(b.state)" class="btn btn-danger-soft btn-sm" @click="act('cancel')"><v-icon size="16">mdi-stop</v-icon> Huỷ</button>
      </div>
    </div>

    <div v-if="b" class="ee-body">
      <div class="ee-stats">
        <div class="ee-stat"><div class="v">{{ b.totalRecipients }}</div><div class="l">Người nhận</div></div>
        <div v-for="(meta, key) in RECIPIENT_STATES" :key="key" class="ee-stat clickable" :class="{ on: status === key }" @click="setStatus(key)">
          <div class="v">{{ b.statusCounts[key] ?? 0 }}</div><div class="l">{{ meta.label }}</div>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><b>Theo từng nick</b><span class="ee-muted">Mỗi nick có worker riêng, gửi tuần tự theo nhịp đã đặt</span></div>
        <table class="tbl">
          <thead><tr><th>Nick</th><th>Kết nối</th><th>Chờ</th><th>Đã gửi</th><th>Lỗi</th><th>Bỏ qua</th><th>Worker</th></tr></thead>
          <tbody>
            <tr v-for="n in b.perNick" :key="n.nickId">
              <td class="cell-strong">{{ n.name ?? n.nickId }}</td>
              <td><span class="chip" :class="n.status === 'connected' ? 'chip-green' : 'chip-red'">{{ n.status === 'connected' ? 'Online' : 'Offline' }}</span></td>
              <td>{{ (n.counts.pending ?? 0) + (n.counts.sending ?? 0) }}</td>
              <td>{{ n.counts.sent ?? 0 }}</td>
              <td>{{ n.counts.failed ?? 0 }}</td>
              <td>{{ n.counts.skipped ?? 0 }}</td>
              <td class="ee-muted">{{ workerText(n.nickId) }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="card">
        <div class="card-head"><b>Người nhận{{ status ? ` · ${RECIPIENT_STATES[status]?.label}` : '' }}</b><span class="ee-muted">{{ total }} dòng</span></div>
        <table class="tbl">
          <thead><tr><th>Khách</th><th>SĐT</th><th>Nick</th><th>Trạng thái</th><th>Thời điểm</th><th>Ghi chú</th></tr></thead>
          <tbody>
            <tr v-for="r in recipients" :key="r.id">
              <td class="cell-strong">{{ contactName(r.contact) }}</td>
              <td>{{ r.contact?.phone ?? '—' }}</td>
              <td>{{ nickName(r.nickId) }}</td>
              <td><span class="chip" :class="RECIPIENT_STATES[r.status]?.chip">{{ RECIPIENT_STATES[r.status]?.label ?? r.status }}</span></td>
              <td>{{ fmtDateTime(r.sentAt) }}</td>
              <td class="ee-muted">{{ r.error }}</td>
            </tr>
          </tbody>
        </table>
        <div class="d-flex justify-center pa-2"><v-pagination v-if="total > 50" v-model="page" :length="Math.ceil(total / 50)" density="compact" @update:model-value="loadRecipients" /></div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { useToast } from '@/composables/use-toast';
import { broadcastsApi, errMsg, type BroadcastDetail } from '../api';
import { BROADCAST_STATES, RECIPIENT_STATES, contactName, fmtDateTime } from '../labels';

const route = useRoute();
const toast = useToast();
const id = route.params.id as string;
const b = ref<BroadcastDetail | null>(null);
const recipients = ref<Awaited<ReturnType<typeof broadcastsApi.recipients>>['items']>([]);
const total = ref(0);
const page = ref(1);
const status = ref('');
const workers = ref<Awaited<ReturnType<typeof broadcastsApi.workers>>>([]);

const nickName = (nickId: string) => b.value?.perNick.find((n) => n.nickId === nickId)?.name ?? nickId.slice(0, 6);
function workerText(nickId: string) {
  const w = workers.value.find((x) => x.nickId === nickId);
  if (!w) return 'Không chạy';
  const next = w.nextAllowedAt ? new Date(w.nextAllowedAt).getTime() - Date.now() : 0;
  return next > 0 ? `Nghỉ ${Math.ceil(next / 1000)}s` : 'Đang làm việc';
}

async function load() {
  try {
    [b.value, workers.value] = await Promise.all([broadcastsApi.get(id), broadcastsApi.workers().catch(() => [])]);
  } catch (e) { toast.push(errMsg(e), 'error'); }
}
async function loadRecipients() {
  const r = await broadcastsApi.recipients(id, { status: status.value || undefined, page: page.value, limit: 50 });
  recipients.value = r.items;
  total.value = r.total;
}
function setStatus(s: string) {
  status.value = status.value === s ? '' : s;
  page.value = 1;
  loadRecipients();
}
async function act(action: 'pause' | 'resume' | 'cancel') {
  if (action === 'cancel' && !confirm('Huỷ chiến dịch? Khách chưa gửi sẽ bị bỏ qua.')) return;
  try { await broadcastsApi.action(id, action); await Promise.all([load(), loadRecipients()]); } catch (e) { toast.push(errMsg(e), 'error'); }
}

let timer: ReturnType<typeof setInterval> | undefined;
onMounted(async () => {
  await Promise.all([load(), loadRecipients()]);
  timer = setInterval(() => { if (b.value?.state === 'running') { load(); loadRecipients(); } }, 10_000);
});
onBeforeUnmount(() => clearInterval(timer));
</script>

<style scoped>
.clickable { cursor: pointer; }
.ee-stat.on { border-color: var(--brand); background: var(--brand-softer); }
</style>
