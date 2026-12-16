<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- Facebook Lead Ads: kết nối App + Page, gán Form → Tệp khách hàng, theo dõi lead về. -->
<template>
  <div class="ee-body">
    <div>
      <div class="ee-title">Facebook Lead Ads</div>
      <div class="ee-sub">Lead từ form quảng cáo Facebook tự về Tệp khách hàng (realtime qua webhook, kèm job kéo 15 phút/lần dự phòng), tự gộp theo SĐT, chia sale xoay vòng theo cấu hình "Tự động giao & báo" của Tệp, rồi tự tìm Zalo.</div>
    </div>

    <!-- 1. App -->
    <div class="card">
      <div class="card-head"><b>1. Facebook App</b><span class="ee-muted">developers.facebook.com → App của bạn → Webhooks (Page → leadgen)</span></div>
      <div class="card-pad d-flex flex-column ga-3">
        <div class="ee-grid-2">
          <v-text-field v-model="app.appId" label="App ID" density="compact" variant="outlined" hide-details />
          <v-text-field v-model="app.appSecret" :placeholder="cfg?.hasSecret ? '•••••••• (đã lưu — nhập để thay)' : ''" label="App Secret" type="password" density="compact" variant="outlined" hide-details />
          <v-text-field :model-value="cfg?.webhookUrl" label="Callback URL (dán vào Webhooks)" readonly density="compact" variant="outlined" hide-details append-inner-icon="mdi-content-copy" @click:append-inner="copy(cfg?.webhookUrl)" />
          <v-text-field v-model="app.webhookVerifyToken" label="Verify Token (để trống = tự sinh)" density="compact" variant="outlined" hide-details append-inner-icon="mdi-content-copy" @click:append-inner="copy(app.webhookVerifyToken)" />
        </div>
        <div><button class="btn btn-primary btn-sm" @click="saveApp">Lưu cấu hình App</button></div>
      </div>
    </div>

    <!-- 2. Pages -->
    <div class="card">
      <div class="card-head"><b>2. Page đã kết nối</b><span class="ee-muted">Token cần quyền: pages_show_list, pages_manage_metadata, pages_read_engagement, leads_retrieval</span></div>
      <div class="card-pad d-flex flex-column ga-3">
        <div class="d-flex ga-2">
          <v-text-field v-model="userToken" label="User Access Token (Graph API Explorer)" density="compact" variant="outlined" hide-details />
          <button class="btn btn-primary btn-sm" :disabled="!userToken || connecting" @click="connect">{{ connecting ? 'Đang kết nối…' : 'Kết nối Page' }}</button>
        </div>
        <table v-if="pages.length" class="tbl">
          <thead><tr><th>Page</th><th>Trạng thái</th><th>Form đã gán</th><th /></tr></thead>
          <tbody>
            <tr v-for="p in pages" :key="p.id">
              <td class="cell-strong">{{ p.pageName }}<div class="ee-muted">{{ p.pageId }}</div></td>
              <td><span class="chip" :class="p.status === 'connected' ? 'chip-green' : 'chip-red'">{{ p.status === 'connected' ? 'Đang nhận lead' : 'Lỗi' }}</span><div v-if="p.lastError" class="ee-muted">{{ p.lastError }}</div></td>
              <td>{{ p._count.mappings }}</td>
              <td class="ee-row-actions">
                <button class="btn btn-soft btn-sm" @click="openMapping(p.id)"><v-icon size="16">mdi-link-variant</v-icon> Gán form</button>
                <button class="btn btn-danger-soft btn-icon btn-sm" @click="removePage(p)"><v-icon size="16">mdi-link-off</v-icon></button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- 3. Mappings -->
    <div class="card">
      <div class="card-head"><b>3. Form → Tệp khách hàng</b></div>
      <table v-if="mappings.length" class="tbl">
        <thead><tr><th>Form</th><th>Page</th><th>Đổ vào tệp</th><th>Bật</th><th /></tr></thead>
        <tbody>
          <tr v-for="m in mappings" :key="m.id">
            <td class="cell-strong">{{ m.formName }}<div class="ee-muted">{{ m.formId }}</div></td>
            <td>{{ m.pageConnection.pageName }}</td>
            <td><RouterLink class="ee-link" :to="`/marketing/lists/${m.customerList.id}`">{{ m.customerList.name }}</RouterLink></td>
            <td><v-switch :model-value="m.enabled" color="primary" hide-details density="compact" @update:model-value="toggleMapping(m.id, !!$event)" /></td>
            <td class="ee-row-actions">
              <button class="btn btn-ghost btn-sm" :disabled="syncing === m.id" @click="sync(m.id)"><v-icon size="16">mdi-sync</v-icon> {{ syncing === m.id ? 'Đang kéo…' : 'Kéo lead ngay' }}</button>
              <button class="btn btn-danger-soft btn-icon btn-sm" @click="removeMapping(m.id)"><v-icon size="16">mdi-delete-outline</v-icon></button>
            </td>
          </tr>
        </tbody>
      </table>
      <div v-else class="ee-empty">Chưa gán form nào — bấm "Gán form" ở Page.</div>
    </div>

    <!-- 4. Lead events -->
    <div class="card">
      <div class="card-head">
        <b>4. Lead gần đây</b>
        <v-btn-toggle v-model="evFilter" density="compact" divided variant="outlined" @update:model-value="loadEvents">
          <v-btn value="">Tất cả</v-btn><v-btn value="failed">Chưa xử lý / lỗi</v-btn>
        </v-btn-toggle>
      </div>
      <table class="tbl">
        <thead><tr><th>Lúc</th><th>Khách</th><th>SĐT</th><th>Chiến dịch</th><th>Kết quả</th><th /></tr></thead>
        <tbody>
          <tr v-for="e in events" :key="e.id">
            <td>{{ fmtDateTime(e.createdAt) }}</td>
            <td class="cell-strong">{{ e.name ?? '—' }}</td>
            <td>{{ e.phone ?? '—' }}</td>
            <td class="ee-muted">{{ e.campaign ?? '—' }}</td>
            <td><span v-if="e.processedAt" class="chip chip-green">Đã vào tệp</span><span v-else class="chip chip-red" :title="e.error ?? ''">{{ e.error ?? 'Đang chờ' }}</span></td>
            <td class="ee-row-actions"><button v-if="!e.processedAt" class="btn btn-ghost btn-sm" @click="retry(e.id)">Xử lý lại</button></td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- Dialog gán form -->
    <v-dialog v-model="map.open" max-width="640" scrollable>
      <v-card>
        <v-card-title>Gán form vào Tệp khách hàng</v-card-title>
        <v-card-text class="d-flex flex-column ga-3">
          <v-select v-model="map.formId" :items="map.forms" item-title="name" item-value="id" :loading="map.loading" label="Form quảng cáo" density="compact" variant="outlined" hide-details>
            <template #item="{ props: p, item }"><v-list-item v-bind="p" :subtitle="`${item.status} · ${item.leads_count ?? 0} lead`" /></template>
          </v-select>
          <v-select v-model="map.listId" :items="lists" item-title="name" item-value="id" label="Đổ lead vào tệp" density="compact" variant="outlined" hide-details />
          <template v-if="selectedForm?.questions?.length">
            <div class="ee-section-title">Map câu hỏi → trường khách hàng</div>
            <div v-for="qs in selectedForm.questions" :key="qs.key" class="ee-grid-2 align-center">
              <span>{{ qs.label || qs.key }} <span class="ee-muted">({{ qs.key }})</span></span>
              <v-select v-model="map.fieldMap[qs.key]" :items="FIELD_ROLES" density="compact" variant="outlined" hide-details />
            </div>
          </template>
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <button class="btn btn-ghost btn-sm" @click="map.open = false">Huỷ</button>
          <button class="btn btn-primary btn-sm" :disabled="!map.formId || !map.listId" @click="saveMapping">Lưu</button>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useToast } from '@/composables/use-toast';
import { errMsg, facebookApi, lookups, type NamedItem } from '../api';
import { fmtDateTime } from '../labels';

const toast = useToast();
const cfg = ref<Awaited<ReturnType<typeof facebookApi.config>> | null>(null);
const app = reactive({ appId: '', appSecret: '', webhookVerifyToken: '' });
const pages = ref<Awaited<ReturnType<typeof facebookApi.pages>>>([]);
const mappings = ref<Awaited<ReturnType<typeof facebookApi.mappings>>>([]);
const events = ref<Awaited<ReturnType<typeof facebookApi.events>>>([]);
const lists = ref<NamedItem[]>([]);
const userToken = ref('');
const connecting = ref(false);
const syncing = ref('');
const evFilter = ref('');
const FIELD_ROLES = [
  { title: 'Tự nhận diện', value: '' }, { title: 'Họ tên', value: 'name' }, { title: 'Số điện thoại', value: 'phone' },
  { title: 'Email', value: 'email' }, { title: 'Ghi chú (câu trả lời)', value: 'note' }, { title: 'Bỏ qua', value: 'ignore' },
];

const copy = (t?: string | null) => { if (t) navigator.clipboard?.writeText(t).then(() => toast.push('Đã sao chép', 'success')); };
async function loadAll() {
  [cfg.value, pages.value, mappings.value] = await Promise.all([facebookApi.config(), facebookApi.pages(), facebookApi.mappings()]);
  Object.assign(app, { appId: cfg.value?.appId ?? '', appSecret: '', webhookVerifyToken: cfg.value?.webhookVerifyToken ?? '' });
}
const loadEvents = async () => { events.value = await facebookApi.events(evFilter.value || undefined).catch(() => []); };

async function saveApp() {
  try { await facebookApi.saveConfig({ ...app, appSecret: app.appSecret || undefined }); toast.push('Đã lưu cấu hình App', 'success'); await loadAll(); }
  catch (e) { toast.push(errMsg(e), 'error'); }
}
async function connect() {
  connecting.value = true;
  try {
    const res = await facebookApi.connect(userToken.value.trim());
    const bad = res.filter((p) => p.status !== 'connected');
    toast.push(`Đã kết nối ${res.length} Page${bad.length ? ` (${bad.length} lỗi đăng ký webhook)` : ''}`, bad.length ? 'warning' : 'success');
    userToken.value = '';
    await loadAll();
  } catch (e) { toast.push(errMsg(e), 'error'); } finally { connecting.value = false; }
}
async function removePage(p: { id: string; pageName: string }) {
  if (!confirm(`Ngắt kết nối Page "${p.pageName}"? Các form đã gán sẽ bị xoá.`)) return;
  await facebookApi.removePage(p.id).catch((e) => toast.push(errMsg(e), 'error'));
  loadAll();
}

const map = reactive({ open: false, pageId: '', forms: [] as Awaited<ReturnType<typeof facebookApi.forms>>, formId: '', listId: '', fieldMap: {} as Record<string, string>, loading: false });
const selectedForm = computed(() => map.forms.find((f) => f.id === map.formId));
async function openMapping(pageConnId: string) {
  Object.assign(map, { open: true, pageId: pageConnId, forms: [], formId: '', listId: '', fieldMap: {}, loading: true });
  try { map.forms = await facebookApi.forms(pageConnId); } catch (e) { toast.push(errMsg(e), 'error'); } finally { map.loading = false; }
}
async function saveMapping() {
  const fieldMap = Object.fromEntries(Object.entries(map.fieldMap).filter(([, v]) => v));
  try {
    await facebookApi.saveMapping({ pageConnectionId: map.pageId, formId: map.formId, formName: selectedForm.value?.name, customerListId: map.listId, fieldMap });
    toast.push('Đã gán form — đang kéo lead cũ ở nền', 'success');
    map.open = false;
    await loadAll();
    const m = mappings.value.find((x) => x.formId === map.formId);
    if (m) sync(m.id);
  } catch (e) { toast.push(errMsg(e), 'error'); }
}
async function toggleMapping(id: string, enabled: boolean) { await facebookApi.updateMapping(id, { enabled }).catch((e) => toast.push(errMsg(e), 'error')); loadAll(); }
async function removeMapping(id: string) {
  if (!confirm('Bỏ gán form này? Lead đã về vẫn giữ trong tệp.')) return;
  await facebookApi.removeMapping(id).catch((e) => toast.push(errMsg(e), 'error'));
  loadAll();
}
async function sync(id: string) {
  syncing.value = id;
  try { const r = await facebookApi.sync(id); toast.push(`Đã kéo ${r.fetched} lead, ${r.created} lead mới`, 'success'); loadEvents(); }
  catch (e) { toast.push(errMsg(e), 'error'); } finally { syncing.value = ''; }
}
async function retry(id: string) {
  const r = await facebookApi.retry(id).catch((e) => { toast.push(errMsg(e), 'error'); return null; });
  if (r) toast.push(r.processedAt ? 'Đã xử lý lead' : `Vẫn lỗi: ${r.error}`, r.processedAt ? 'success' : 'warning');
  loadEvents();
}

onMounted(async () => {
  await Promise.all([loadAll().catch((e) => toast.push(errMsg(e), 'error')), loadEvents()]);
  lists.value = await lookups.lists().catch(() => []);
});
</script>
