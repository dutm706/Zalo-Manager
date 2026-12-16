<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- Phiên chăm sóc: từng khách đang chạy chuỗi — bước kế tiếp, tạm dừng, đóng tay, lịch sử. -->
<template>
  <div class="ee-page">
    <div class="ee-top">
      <div>
        <div class="ee-title">Phiên chăm sóc</div>
        <div class="ee-sub">Mỗi phiên = 1 khách đang chạy 1 chuỗi trên 1 nick. Sale thấy phiên của nick mình phụ trách; quản lý có quyền "xem tất cả" thấy toàn bộ.</div>
      </div>
      <div class="ee-actions">
        <v-btn-toggle v-model="state" mandatory density="compact" divided variant="outlined" @update:model-value="reload">
          <v-btn value="active">Đang chạy</v-btn><v-btn value="closed">Đã đóng</v-btn>
        </v-btn-toggle>
        <v-select v-model="sequenceId" :items="sequenceOptions" label="Chuỗi" clearable density="compact" variant="outlined" hide-details style="width: 220px" @update:model-value="reload" />
      </div>
    </div>

    <div class="ee-body">
      <div v-if="loading" class="ee-empty"><v-progress-circular indeterminate size="28" /></div>
      <div v-else-if="!items.length" class="ee-empty"><v-icon size="40">mdi-account-heart-outline</v-icon><div>Không có phiên nào</div></div>
      <div v-else class="ee-tbl-wrap">
        <table class="tbl">
          <thead><tr><th>Khách</th><th>Chuỗi</th><th>Nick</th><th>Tiến độ</th><th>{{ state === 'active' ? 'Bước kế tiếp' : 'Lý do đóng' }}</th><th>Khách trả lời</th><th /></tr></thead>
          <tbody>
            <tr v-for="s in items" :key="s.id">
              <td class="cell-strong">{{ contactName(s.contact) }}<div class="ee-muted">{{ s.contact?.phone }}</div></td>
              <td>{{ s.sequence?.name ?? '—' }}</td>
              <td>{{ s.nick?.displayName ?? '—' }}</td>
              <td>{{ Math.min((s.nextStepIdx ?? 0), s.sequence?.stepCount ?? 0) }}/{{ s.sequence?.stepCount ?? 0 }} bước</td>
              <td>
                <template v-if="state === 'active'">
                  <span v-if="s.pausedUntil && new Date(s.pausedUntil) > new Date()" class="chip chip-amber">Tạm dừng tới {{ fmtDateTime(s.pausedUntil) }}</span>
                  <span v-else>{{ fmtDateTime(s.nextRunAt) }}</span>
                </template>
                <span v-else>{{ CLOSE_REASONS[s.closedReason ?? ''] ?? s.closedReason }} · {{ fmtDateTime(s.closedAt) }}</span>
              </td>
              <td>{{ s.lastReplyAt ? fmtDateTime(s.lastReplyAt) : '—' }}</td>
              <td class="ee-row-actions">
                <button class="btn btn-ghost btn-icon btn-sm" title="Lịch sử" @click="openEvents(s)"><v-icon size="16">mdi-history</v-icon></button>
                <template v-if="state === 'active'">
                  <button v-if="s.pausedUntil && new Date(s.pausedUntil) > new Date()" class="btn btn-soft btn-sm" @click="act(s, 'resume')">Chạy tiếp</button>
                  <button v-else class="btn btn-ghost btn-sm" @click="act(s, 'pause')">Tạm dừng 24h</button>
                  <button class="btn btn-danger-soft btn-sm" @click="act(s, 'close')">Đóng</button>
                </template>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="d-flex justify-center"><v-pagination v-if="total > 50" v-model="page" :length="Math.ceil(total / 50)" density="compact" @update:model-value="load" /></div>
    </div>

    <v-dialog v-model="ev.open" max-width="560" scrollable>
      <v-card>
        <v-card-title>Lịch sử phiên — {{ contactName(ev.session?.contact) }}</v-card-title>
        <v-card-text>
          <v-timeline density="compact" side="end">
            <v-timeline-item v-for="e in ev.items" :key="e.id" size="x-small" :dot-color="DOT[e.eventType] ?? 'grey'">
              <div class="text-body-2"><b>{{ EV[e.eventType] ?? e.eventType }}</b> <span class="ee-muted">{{ fmtDateTime(e.createdAt) }}</span></div>
              <div v-if="e.payload?.content || e.payload?.reason || e.payload?.err" class="ee-muted">{{ e.payload.content || CLOSE_REASONS[e.payload.reason] || e.payload.reason || e.payload.err }}</div>
            </v-timeline-item>
          </v-timeline>
        </v-card-text>
        <v-card-actions><v-spacer /><button class="btn btn-ghost btn-sm" @click="ev.open = false">Đóng</button></v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute } from 'vue-router';
import { useToast } from '@/composables/use-toast';
import { errMsg, sequencesApi, sessionsApi, type CareSessionRow, type SequenceRow } from '../api';
import { CLOSE_REASONS, contactName, fmtDateTime } from '../labels';

const route = useRoute();
const toast = useToast();
const items = ref<CareSessionRow[]>([]);
const total = ref(0);
const page = ref(1);
const loading = ref(false);
const state = ref('active');
const sequenceId = ref<string | null>((route.query.sequenceId as string) || null);
const triggerId = (route.query.triggerId as string) || undefined;
const sequences = ref<SequenceRow[]>([]);
const sequenceOptions = computed(() => sequences.value.map((s) => ({ title: s.name, value: s.id })));
const EV: Record<string, string> = { opened: 'Vào chuỗi', reply: 'Khách trả lời', step_failed: 'Gửi bước lỗi', closed: 'Đóng phiên' };
const DOT: Record<string, string> = { opened: 'primary', reply: 'success', step_failed: 'error', closed: 'grey' };

async function load() {
  loading.value = true;
  try {
    const r = await sessionsApi.list({ state: state.value, sequenceId: sequenceId.value ?? undefined, triggerId, page: page.value, limit: 50 });
    items.value = r.items;
    total.value = r.total;
  } catch (e) { toast.push(errMsg(e), 'error'); } finally { loading.value = false; }
}
const reload = () => { page.value = 1; load(); };
async function act(s: CareSessionRow, action: 'pause' | 'resume' | 'close') {
  if (action === 'close' && !confirm('Đóng phiên? Khách sẽ không nhận các bước còn lại.')) return;
  try {
    if (action === 'pause') await sessionsApi.pause(s.id, 24);
    else if (action === 'resume') await sessionsApi.resume(s.id);
    else await sessionsApi.close(s.id);
    load();
  } catch (e) { toast.push(errMsg(e), 'error'); }
}
const ev = reactive({ open: false, session: null as CareSessionRow | null, items: [] as Awaited<ReturnType<typeof sessionsApi.events>> });
async function openEvents(s: CareSessionRow) {
  Object.assign(ev, { open: true, session: s, items: [] });
  ev.items = await sessionsApi.events(s.id).catch(() => []);
}

onMounted(async () => {
  await load();
  sequences.value = await sequencesApi.list().catch(() => []);
});
</script>
