<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- Khối nội dung: thư viện tin nhắn dùng cho chat, chuỗi chăm sóc, chiến dịch. -->
<template>
  <div class="ee-page">
    <div class="ee-top">
      <div>
        <div class="ee-title">Khối nội dung</div>
        <div class="ee-sub">Mỗi Khối là 1 kịch bản tin (chữ có biến thể, ảnh, album, video, tệp) — dùng lại khi chat, trong chuỗi chăm sóc và chiến dịch gửi hàng loạt.</div>
      </div>
      <div class="ee-actions">
        <v-text-field v-model="q" density="compact" variant="outlined" hide-details placeholder="Tìm Khối…" prepend-inner-icon="mdi-magnify" style="width: 220px" @update:model-value="loadDebounced" />
        <button v-if="auth.canAccess('block', 'create')" class="btn btn-primary btn-sm" @click="openEditor()"><v-icon size="16">mdi-plus</v-icon> Tạo Khối</button>
      </div>
    </div>

    <div class="blk-layout">
      <aside class="blk-folders">
        <button class="blk-folder" :class="{ on: folderId === '' }" @click="selectFolder('')"><v-icon size="16">mdi-view-grid-outline</v-icon> Tất cả</button>
        <button class="blk-folder" :class="{ on: folderId === 'none' }" @click="selectFolder('none')"><v-icon size="16">mdi-folder-outline</v-icon> Chưa phân loại</button>
        <div v-for="f in folders" :key="f.id" class="blk-folder" :class="{ on: folderId === f.id }" @click="selectFolder(f.id)">
          <v-icon size="16">{{ f.visibility === 'private' ? 'mdi-folder-lock-outline' : 'mdi-folder-outline' }}</v-icon>
          <span class="blk-folder-name">{{ f.name }}</span>
          <span class="ee-muted">{{ f.blockCount }}</span>
          <v-menu>
            <template #activator="{ props: p }"><button class="blk-folder-more" v-bind="p" @click.stop><v-icon size="14">mdi-dots-vertical</v-icon></button></template>
            <v-list density="compact">
              <v-list-item title="Đổi tên" @click="renameFolder(f)" />
              <v-list-item :title="f.visibility === 'private' ? 'Chuyển công khai' : 'Chuyển riêng tư'" @click="toggleFolderVisibility(f)" />
              <v-list-item title="Xoá thư mục" @click="deleteFolder(f)" />
            </v-list>
          </v-menu>
        </div>
        <button v-if="auth.canAccess('block', 'create')" class="btn btn-ghost btn-sm" style="margin-top: 8px" @click="createFolder"><v-icon size="16">mdi-folder-plus-outline</v-icon> Thư mục mới</button>
      </aside>

      <section class="ee-body">
        <div v-if="loading" class="ee-empty"><v-progress-circular indeterminate size="28" /></div>
        <div v-else-if="!blocks.length" class="ee-empty"><v-icon size="40">mdi-message-text-outline</v-icon><div>Chưa có Khối nào</div></div>
        <div v-else class="blk-grid">
          <div v-for="b in blocks" :key="b.id" class="card blk-card" @click="openEditor(b)">
            <div class="blk-card-head">
              <span class="chip" :class="b.actionType === 'update_status' ? 'chip-purple' : 'chip-blue'">{{ b.actionType === 'update_status' ? 'Đổi trạng thái' : `${(b.content.items ?? []).length} thành phần` }}</span>
              <v-spacer />
              <v-menu>
                <template #activator="{ props: p }"><button class="btn btn-ghost btn-icon btn-sm" v-bind="p" @click.stop><v-icon size="16">mdi-dots-horizontal</v-icon></button></template>
                <v-list density="compact">
                  <v-list-item title="Nhân bản" prepend-icon="mdi-content-copy" @click="duplicate(b)" />
                  <v-list-item title="Lưu trữ" prepend-icon="mdi-archive-outline" @click="archive(b)" />
                </v-list>
              </v-menu>
            </div>
            <div class="blk-name">{{ b.name }}</div>
            <div class="blk-preview">{{ previewText(b) }}</div>
            <div class="ee-muted">Đã dùng {{ b.usageCount }} lần · {{ b.folder?.name ?? 'Chưa phân loại' }}</div>
          </div>
        </div>
      </section>
    </div>

    <v-dialog v-model="editor.open" max-width="760" scrollable>
      <v-card>
        <v-card-title class="d-flex align-center">{{ editor.id ? 'Sửa Khối' : 'Tạo Khối' }}<v-spacer /><button class="btn btn-ghost btn-icon btn-sm" @click="editor.open = false"><v-icon>mdi-close</v-icon></button></v-card-title>
        <v-card-text class="d-flex flex-column ga-3">
          <div class="ee-grid-2">
            <v-text-field v-model="editor.name" label="Tên Khối" density="compact" variant="outlined" hide-details />
            <v-select v-model="editor.folderId" :items="folderOptions" label="Thư mục" density="compact" variant="outlined" hide-details />
          </div>
          <v-btn-toggle v-model="editor.actionType" density="compact" mandatory divided variant="outlined" :disabled="!!editor.id">
            <v-btn value="send_message">Gửi tin nhắn</v-btn>
            <v-btn value="update_status">Đổi trạng thái khách</v-btn>
          </v-btn-toggle>
          <BlockEditor v-if="editor.actionType === 'send_message'" v-model="editor.items" />
          <v-select v-else v-model="editor.statusId" :items="statuses" item-title="name" item-value="id" label="Chuyển khách sang trạng thái" density="compact" variant="outlined" hide-details />
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <button class="btn btn-ghost btn-sm" @click="editor.open = false">Huỷ</button>
          <button class="btn btn-primary btn-sm" :disabled="saving" @click="save">{{ saving ? 'Đang lưu…' : 'Lưu Khối' }}</button>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useAuthStore } from '@/stores/auth';
import { useToast } from '@/composables/use-toast';
import BlockEditor from '../automation/components/BlockEditor.vue';
import { blocksApi, errMsg, lookups, type BlockItem, type BlockRow, type FolderRow, type NamedItem } from '../api';

const auth = useAuthStore();
const toast = useToast();
const blocks = ref<BlockRow[]>([]);
const folders = ref<FolderRow[]>([]);
const statuses = ref<NamedItem[]>([]);
const folderId = ref('');
const q = ref('');
const loading = ref(false);
const saving = ref(false);

const folderOptions = computed(() => [{ title: 'Chưa phân loại', value: null as string | null }, ...folders.value.map((f) => ({ title: f.name, value: f.id }))]);

async function load() {
  loading.value = true;
  try {
    blocks.value = await blocksApi.list({ folderId: folderId.value || undefined, q: q.value || undefined });
  } catch (e) { toast.push(errMsg(e), 'error'); } finally { loading.value = false; }
}
let t: ReturnType<typeof setTimeout> | undefined;
const loadDebounced = () => { clearTimeout(t); t = setTimeout(load, 300); };
const loadFolders = async () => { folders.value = await blocksApi.folders().catch(() => []); };
const selectFolder = (id: string) => { folderId.value = id; load(); };

function previewText(b: BlockRow) {
  if (b.actionType === 'update_status') return 'Chuyển trạng thái khách hàng';
  const items = (b.content.items ?? []) as BlockItem[];
  const text = items.find((i) => i.type === 'text') as { text: string } | undefined;
  const media = items.filter((i) => i.type !== 'text').length;
  return [text?.text?.slice(0, 140), media ? `+ ${media} media` : ''].filter(Boolean).join(' ') || '(trống)';
}

const editor = reactive({ open: false, id: '', name: '', folderId: null as string | null, actionType: 'send_message', items: [] as BlockItem[], statusId: null as string | null });
function openEditor(b?: BlockRow) {
  Object.assign(editor, {
    open: true, id: b?.id ?? '', name: b?.name ?? '', folderId: b?.folderId ?? (folderId.value && folderId.value !== 'none' ? folderId.value : null),
    actionType: b?.actionType ?? 'send_message', items: JSON.parse(JSON.stringify(b?.content.items ?? [{ type: 'text', text: '' }])),
    statusId: (b?.content.statusId as string) ?? null,
  });
}
async function save() {
  if (!editor.name.trim()) return toast.push('Nhập tên Khối', 'warning');
  saving.value = true;
  const content = editor.actionType === 'update_status' ? { statusId: editor.statusId } : { items: editor.items };
  const body = { name: editor.name, folderId: editor.folderId, actionType: editor.actionType, content } as Partial<BlockRow>;
  try {
    if (editor.id) await blocksApi.update(editor.id, body); else await blocksApi.create(body);
    toast.push('Đã lưu Khối', 'success');
    editor.open = false;
    await Promise.all([load(), loadFolders()]);
  } catch (e) { toast.push(errMsg(e), 'error'); } finally { saving.value = false; }
}
async function duplicate(b: BlockRow) { await blocksApi.duplicate(b.id).catch((e) => toast.push(errMsg(e), 'error')); load(); }
async function archive(b: BlockRow) {
  if (!confirm(`Lưu trữ Khối "${b.name}"? Chuỗi đang dùng Khối này sẽ bỏ qua bước tương ứng.`)) return;
  await blocksApi.archive(b.id).catch((e) => toast.push(errMsg(e), 'error'));
  await Promise.all([load(), loadFolders()]);
}

async function createFolder() {
  const name = prompt('Tên thư mục mới');
  if (!name?.trim()) return;
  await blocksApi.createFolder(name.trim(), 'public').catch((e) => toast.push(errMsg(e), 'error'));
  loadFolders();
}
async function renameFolder(f: FolderRow) {
  const name = prompt('Tên thư mục', f.name);
  if (!name?.trim()) return;
  await blocksApi.updateFolder(f.id, { name: name.trim() });
  loadFolders();
}
async function toggleFolderVisibility(f: FolderRow) {
  await blocksApi.updateFolder(f.id, { visibility: f.visibility === 'private' ? 'public' : 'private' });
  loadFolders();
}
async function deleteFolder(f: FolderRow) {
  if (!confirm(`Xoá thư mục "${f.name}"? Khối bên trong chuyển về "Chưa phân loại".`)) return;
  await blocksApi.deleteFolder(f.id);
  if (folderId.value === f.id) folderId.value = '';
  await Promise.all([load(), loadFolders()]);
}

onMounted(async () => {
  await Promise.all([load(), loadFolders()]);
  statuses.value = await lookups.statuses().catch(() => []);
});
</script>

<style scoped>
.blk-layout { flex: 1; min-height: 0; display: flex; }
.blk-folders { flex: 0 0 220px; border-right: 1px solid var(--line); background: var(--surface); padding: 12px 8px; display: flex; flex-direction: column; gap: 2px; overflow-y: auto; }
.blk-folder { display: flex; align-items: center; gap: 8px; padding: 7px 10px; border-radius: 8px; font-size: 13px; color: var(--ink-2); cursor: pointer; border: 0; background: none; text-align: left; }
.blk-folder:hover { background: var(--surface-3); }
.blk-folder.on { background: var(--brand-soft); color: var(--brand-700); font-weight: 600; }
.blk-folder-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.blk-folder-more { border: 0; background: none; cursor: pointer; opacity: .6; }
.blk-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 12px; }
.blk-card { padding: 12px 14px; cursor: pointer; display: flex; flex-direction: column; gap: 6px; }
.blk-card:hover { border-color: var(--brand); }
.blk-card-head { display: flex; align-items: center; }
.blk-name { font-weight: 700; color: var(--ink); }
.blk-preview { font-size: 12.5px; color: var(--ink-2); display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; min-height: 36px; white-space: pre-line; }
@media (max-width: 760px) { .blk-folders { display: none; } }
</style>
