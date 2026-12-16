<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- Chiến dịch gửi hàng loạt: chọn Khối + tệp khách + nhịp gửi + lịch (ngay / hẹn giờ / lặp lại). -->
<template>
  <div class="ee-page">
    <div class="ee-top">
      <div>
        <div class="ee-title">Chiến dịch gửi hàng loạt</div>
        <div class="ee-sub">Mỗi khách được gán 1 nick (ưu tiên nick đã chat gần nhất, chia đều tải). Worker của từng nick gửi lần lượt theo khung giờ, nhịp nghỉ ngẫu nhiên và trần tin/giờ — tránh Zalo đánh dấu spam.</div>
      </div>
      <div class="ee-actions">
        <span class="chip chip-green" :title="'Nick đang có worker gửi'"><span class="dot" style="background: currentColor" /> {{ workers.length }} worker đang chạy</span>
        <button v-if="auth.canAccess('broadcast', 'create')" class="btn btn-primary btn-sm" @click="openWizard()"><v-icon size="16">mdi-plus</v-icon> Tạo chiến dịch</button>
      </div>
    </div>

    <div class="ee-body">
      <div class="ee-stats">
        <div class="ee-stat"><div class="v">{{ rows.filter((r) => r.state === 'running').length }}</div><div class="l">Đang gửi</div></div>
        <div class="ee-stat"><div class="v">{{ rows.filter((r) => r.state === 'scheduled').length }}</div><div class="l">Đã hẹn giờ</div></div>
        <div class="ee-stat"><div class="v">{{ rows.reduce((a, r) => a + r.sentCount, 0).toLocaleString('vi-VN') }}</div><div class="l">Tin đã gửi (lượt gần nhất)</div></div>
        <div class="ee-stat"><div class="v">{{ rows.length }}</div><div class="l">Tổng chiến dịch</div></div>
      </div>

      <div v-if="loading" class="ee-empty"><v-progress-circular indeterminate size="28" /></div>
      <div v-else-if="!rows.length" class="ee-empty"><v-icon size="40">mdi-send-clock-outline</v-icon><div>Chưa có chiến dịch nào</div></div>
      <div v-else class="ee-tbl-wrap">
        <table class="tbl">
          <thead><tr><th>Chiến dịch</th><th>Trạng thái</th><th>Lịch</th><th>Tiến độ</th><th>Khối</th><th /></tr></thead>
          <tbody>
            <tr v-for="b in rows" :key="b.id">
              <td class="cell-strong"><RouterLink class="ee-link" :to="`/marketing/broadcasts/${b.id}`">{{ b.name }}</RouterLink><div class="ee-muted">{{ fmtDateTime(b.createdAt) }}</div></td>
              <td><span class="chip" :class="BROADCAST_STATES[b.state]?.chip">{{ BROADCAST_STATES[b.state]?.label ?? b.state }}</span></td>
              <td class="ee-muted">{{ scheduleText(b) }}</td>
              <td>
                <div class="ee-progress"><span :style="{ width: pct(b) + '%' }" /></div>
                <div class="ee-muted">{{ b.sentCount }}/{{ b.totalRecipients }} · lỗi {{ b.failedCount }}</div>
              </td>
              <td>{{ b.blockName ?? '—' }}</td>
              <td class="ee-row-actions">
                <button v-if="['draft', 'completed', 'cancelled'].includes(b.state)" class="btn btn-soft btn-sm" @click="act(b, 'start')"><v-icon size="16">mdi-play</v-icon> {{ b.state === 'draft' ? 'Chạy' : 'Chạy lại' }}</button>
                <button v-if="['running', 'scheduled'].includes(b.state)" class="btn btn-ghost btn-sm" @click="act(b, 'pause')"><v-icon size="16">mdi-pause</v-icon></button>
                <button v-if="b.state === 'paused'" class="btn btn-soft btn-sm" @click="act(b, 'resume')"><v-icon size="16">mdi-play</v-icon> Tiếp tục</button>
                <v-menu>
                  <template #activator="{ props: p }"><button class="btn btn-ghost btn-icon btn-sm" v-bind="p"><v-icon size="16">mdi-dots-horizontal</v-icon></button></template>
                  <v-list density="compact">
                    <v-list-item v-if="b.state !== 'running'" title="Sửa" prepend-icon="mdi-pencil-outline" @click="openWizard(b)" />
                    <v-list-item title="Nhân bản" prepend-icon="mdi-content-copy" @click="duplicate(b)" />
                    <v-list-item v-if="['running', 'scheduled', 'paused'].includes(b.state)" title="Huỷ chiến dịch" prepend-icon="mdi-stop" @click="act(b, 'cancel')" />
                    <v-list-item v-if="b.state !== 'running'" title="Xoá" prepend-icon="mdi-delete-outline" @click="remove(b)" />
                  </v-list>
                </v-menu>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <v-dialog v-model="wz.open" max-width="820" scrollable>
      <v-card>
        <v-card-title class="d-flex align-center">{{ wz.id ? 'Sửa chiến dịch' : 'Tạo chiến dịch' }}<v-spacer /><button class="btn btn-ghost btn-icon btn-sm" @click="wz.open = false"><v-icon>mdi-close</v-icon></button></v-card-title>
        <v-card-text class="d-flex flex-column ga-3">
          <div class="ee-grid-2">
            <v-text-field v-model="wz.name" label="Tên chiến dịch" density="compact" variant="outlined" hide-details />
            <v-autocomplete v-model="wz.blockId" :items="blocks" item-title="name" item-value="id" label="Khối nội dung gửi" density="compact" variant="outlined" hide-details />
          </div>

          <div class="ee-section-title">1. Đối tượng nhận</div>
          <v-select v-model="wz.seg.listIds" :items="lists" item-title="name" item-value="id" label="Tệp khách hàng" multiple chips closable-chips density="compact" variant="outlined" hide-details />
          <v-switch v-model="wz.seg.allContacts" label="Hoặc: toàn bộ khách hàng (lọc theo trạng thái / tag bên dưới)" density="compact" hide-details color="primary" />
          <div class="ee-grid-2">
            <v-select v-model="wz.seg.statusIds" :items="statuses" item-title="name" item-value="id" label="Chỉ trạng thái" multiple chips closable-chips density="compact" variant="outlined" hide-details />
            <v-select v-model="wz.seg.tagIds" :items="tags" item-title="name" item-value="id" label="Có tag" multiple chips closable-chips density="compact" variant="outlined" hide-details />
            <v-select v-model="wz.seg.nickIds" :items="nickOptions" label="Chỉ gửi từ các nick (trống = mọi nick)" multiple chips closable-chips density="compact" variant="outlined" hide-details />
            <v-text-field v-model.number="wz.seg.excludeContactedDays" type="number" min="0" label="Bỏ qua khách đã được nhắn trong (ngày)" density="compact" variant="outlined" hide-details />
          </div>
          <v-switch v-model="wz.seg.onlyFriends" label="Chỉ gửi cho khách đã là bạn bè Zalo của nick (an toàn hơn)" density="compact" hide-details color="primary" />
          <div class="d-flex align-center ga-3">
            <button class="btn btn-ghost btn-sm" :disabled="previewing" @click="doPreview"><v-icon size="16">mdi-account-search-outline</v-icon> {{ previewing ? 'Đang đếm…' : 'Xem trước số người nhận' }}</button>
            <span v-if="preview" class="ee-muted">
              Khớp <b>{{ preview.matched }}</b> khách · nhắn được <b>{{ preview.reachable }}</b> · không có Zalo {{ preview.unreachable }}
              <span v-for="n in preview.perNick" :key="n.nickId"> · {{ n.name }}: {{ n.count }}</span>
            </span>
          </div>

          <div class="ee-section-title">2. Nhịp gửi (mỗi nick)</div>
          <div class="ee-grid-3">
            <v-text-field v-model.number="wz.pacing.hourStart" type="number" label="Gửi từ (giờ)" density="compact" variant="outlined" hide-details />
            <v-text-field v-model.number="wz.pacing.hourEnd" type="number" label="Đến (giờ)" density="compact" variant="outlined" hide-details />
            <v-text-field v-model.number="wz.pacing.maxPerNickPerHour" type="number" label="Tối đa tin / nick / giờ" density="compact" variant="outlined" hide-details />
            <v-text-field v-model.number="wz.pacing.gapMinSec" type="number" label="Nghỉ giữa 2 tin từ (giây)" density="compact" variant="outlined" hide-details />
            <v-text-field v-model.number="wz.pacing.gapMaxSec" type="number" label="đến (giây)" density="compact" variant="outlined" hide-details />
          </div>
          <div class="ee-muted">Trần tin/ngày của từng nick vẫn theo "Trần an toàn SDK Zalo" trong Cài đặt — hết trần nick tự nghỉ đến hôm sau.</div>

          <div class="ee-section-title">3. Lịch chạy</div>
          <v-btn-toggle v-model="wz.scheduleKind" mandatory density="compact" divided variant="outlined">
            <v-btn value="now">Chạy ngay khi bấm</v-btn><v-btn value="scheduled">Hẹn giờ</v-btn><v-btn value="recurring">Lặp lại</v-btn>
          </v-btn-toggle>
          <v-text-field v-if="wz.scheduleKind === 'scheduled'" v-model="wz.scheduledAt" type="datetime-local" label="Thời điểm gửi" density="compact" variant="outlined" hide-details style="max-width: 280px" />
          <div v-if="wz.scheduleKind === 'recurring'" class="d-flex ga-3 align-center flex-wrap">
            <v-btn-toggle v-model="wz.recurring.kind" mandatory density="compact" divided variant="outlined"><v-btn value="daily">Hằng ngày</v-btn><v-btn value="weekly">Hằng tuần</v-btn></v-btn-toggle>
            <v-text-field v-model="wz.recurring.time" type="time" label="Lúc" density="compact" variant="outlined" hide-details style="max-width: 140px" />
            <v-chip-group v-if="wz.recurring.kind === 'weekly'" v-model="wz.recurring.weekdays" multiple selected-class="text-primary">
              <v-chip v-for="(d, i) in WEEKDAYS" :key="i" :value="i" filter size="small">{{ d }}</v-chip>
            </v-chip-group>
          </div>
          <div v-if="wz.scheduleKind === 'recurring'" class="ee-muted">Mỗi lượt lặp gửi lại cho toàn bộ đối tượng tại thời điểm chạy (dùng "Bỏ qua khách đã được nhắn trong N ngày" để tránh nhắn dồn).</div>
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <button class="btn btn-ghost btn-sm" @click="wz.open = false">Huỷ</button>
          <button class="btn btn-ghost btn-sm" :disabled="saving" @click="save(false)">Lưu nháp</button>
          <button class="btn btn-primary btn-sm" :disabled="saving" @click="save(true)">{{ wz.scheduleKind === 'now' ? 'Lưu & chạy ngay' : 'Lưu & lên lịch' }}</button>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { useAuthStore } from '@/stores/auth';
import { useToast } from '@/composables/use-toast';
import { blocksApi, broadcastsApi, errMsg, lookups, type AudiencePreview, type BlockRow, type BroadcastRow, type NamedItem, type Nick, type Pacing, type Segment } from '../api';
import { BROADCAST_STATES, WEEKDAYS, fmtDateTime } from '../labels';

const auth = useAuthStore();
const toast = useToast();
const rows = ref<BroadcastRow[]>([]);
const workers = ref<unknown[]>([]);
const blocks = ref<BlockRow[]>([]);
const lists = ref<NamedItem[]>([]);
const statuses = ref<NamedItem[]>([]);
const tags = ref<NamedItem[]>([]);
const nicks = ref<Nick[]>([]);
const loading = ref(false);
const saving = ref(false);
const previewing = ref(false);
const preview = ref<AudiencePreview | null>(null);
const nickOptions = computed(() => nicks.value.map((n) => ({ title: `${n.displayName || n.id}${n.status !== 'connected' ? ' (offline)' : ''}`, value: n.id })));

const pct = (b: BroadcastRow) => (b.totalRecipients ? Math.round(((b.sentCount + b.failedCount) / b.totalRecipients) * 100) : 0);
function scheduleText(b: BroadcastRow) {
  if (b.scheduleKind === 'recurring' && b.recurringSpec) {
    const r = b.recurringSpec;
    return `${r.kind === 'daily' ? 'Hằng ngày' : r.weekdays.map((d) => WEEKDAYS[d]).join(', ')} ${r.time}${b.scheduledAt ? ` · kế tiếp ${fmtDateTime(b.scheduledAt)}` : ''}`;
  }
  if (b.scheduleKind === 'scheduled') return `Hẹn ${fmtDateTime(b.scheduledAt)}`;
  return b.startedAt ? `Chạy ${fmtDateTime(b.startedAt)}` : 'Chạy khi bấm';
}

async function load(silent = false) {
  if (!silent) loading.value = true;
  try {
    [rows.value, workers.value] = await Promise.all([broadcastsApi.list(), broadcastsApi.workers().catch(() => [])]);
  } catch (e) { if (!silent) toast.push(errMsg(e), 'error'); } finally { loading.value = false; }
}

const emptySeg = (): Segment => ({ listIds: [], statusIds: [], tagIds: [], nickIds: [], onlyFriends: false, excludeContactedDays: 3, allContacts: false });
const defaultPacing = (): Pacing => ({ hourStart: 8, hourEnd: 21, gapMinSec: 45, gapMaxSec: 120, maxPerNickPerHour: 30 });
const toLocalInput = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : '');
const wz = reactive({
  open: false, id: '', name: '', blockId: null as string | null, seg: emptySeg(), pacing: defaultPacing(),
  scheduleKind: 'now' as BroadcastRow['scheduleKind'], scheduledAt: '', recurring: { kind: 'daily' as 'daily' | 'weekly', time: '09:00', weekdays: [1, 2, 3, 4, 5] as number[] },
});
function openWizard(b?: BroadcastRow) {
  preview.value = null;
  Object.assign(wz, {
    open: true, id: b?.id ?? '', name: b?.name ?? '', blockId: b?.blockId ?? null,
    seg: { ...emptySeg(), ...(b?.segmentSpec ?? {}) }, pacing: { ...defaultPacing(), ...(b?.pacing ?? {}) },
    scheduleKind: b?.scheduleKind ?? 'now', scheduledAt: toLocalInput(b?.scheduledAt ?? null),
    recurring: b?.recurringSpec ? { ...b.recurringSpec } : { kind: 'daily', time: '09:00', weekdays: [1, 2, 3, 4, 5] },
  });
}
async function doPreview() {
  previewing.value = true;
  try { preview.value = await broadcastsApi.preview(wz.seg); } catch (e) { toast.push(errMsg(e), 'error'); } finally { previewing.value = false; }
}
async function save(andStart: boolean) {
  if (!wz.name.trim() || !wz.blockId) return toast.push('Nhập tên và chọn Khối nội dung', 'warning');
  saving.value = true;
  const body = {
    name: wz.name, blockId: wz.blockId, segmentSpec: wz.seg, pacing: wz.pacing, scheduleKind: wz.scheduleKind,
    scheduledAt: wz.scheduleKind === 'scheduled' && wz.scheduledAt ? new Date(wz.scheduledAt).toISOString() : null,
    recurringSpec: wz.scheduleKind === 'recurring' ? wz.recurring : null,
  };
  try {
    const saved = wz.id ? await broadcastsApi.update(wz.id, body) : await broadcastsApi.create(body);
    if (andStart) {
      const r = await broadcastsApi.action(saved.id, 'start');
      toast.push(r.state === 'scheduled' ? `Đã lên lịch: ${fmtDateTime(r.scheduledAt)}` : `Đang gửi cho ${r.totalRecipients} khách`, 'success');
    } else toast.push('Đã lưu nháp', 'success');
    wz.open = false;
    load();
  } catch (e) { toast.push(errMsg(e), 'error'); load(true); } finally { saving.value = false; }
}
async function act(b: BroadcastRow, action: 'start' | 'pause' | 'resume' | 'cancel') {
  if (action === 'cancel' && !confirm(`Huỷ chiến dịch "${b.name}"? Khách chưa gửi sẽ bị bỏ qua.`)) return;
  try {
    const r = await broadcastsApi.action(b.id, action);
    if (action === 'start') toast.push(r.state === 'scheduled' ? `Đã lên lịch: ${fmtDateTime(r.scheduledAt)}` : `Đang gửi cho ${r.totalRecipients} khách`, 'success');
    load(true);
  } catch (e) { toast.push(errMsg(e), 'error'); }
}
async function duplicate(b: BroadcastRow) { await broadcastsApi.duplicate(b.id).catch((e) => toast.push(errMsg(e), 'error')); load(true); }
async function remove(b: BroadcastRow) {
  if (!confirm(`Xoá chiến dịch "${b.name}"?`)) return;
  try { await broadcastsApi.remove(b.id); load(true); } catch (e) { toast.push(errMsg(e), 'error'); }
}

let timer: ReturnType<typeof setInterval> | undefined;
onMounted(async () => {
  await load();
  timer = setInterval(() => load(true), 15_000);
  [blocks.value, lists.value, statuses.value, tags.value, nicks.value] = await Promise.all([
    blocksApi.list({ actionType: 'send_message', limit: '500' }).catch(() => []), lookups.lists().catch(() => []),
    lookups.statuses().catch(() => []), lookups.tags().catch(() => []), lookups.nicks().catch(() => []),
  ]);
});
onBeforeUnmount(() => clearInterval(timer));
</script>
