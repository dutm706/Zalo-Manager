<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- Soạn nội dung Khối: danh sách thành phần gửi theo thứ tự (chữ / ảnh / album / video / tệp). -->
<template>
  <div class="be">
    <div v-if="!items.length" class="be-empty">Chưa có thành phần. Thêm tin nhắn chữ hoặc media bên dưới.</div>

    <div v-for="(it, i) in items" :key="i" class="be-item">
      <div class="be-item-head">
        <v-icon size="16">{{ ICONS[it.type] }}</v-icon>
        <b>{{ i + 1 }}. {{ LABELS[it.type] }}</b>
        <v-spacer />
        <button class="btn btn-ghost btn-icon btn-sm" :disabled="i === 0" title="Lên" @click="move(i, -1)"><v-icon size="16">mdi-arrow-up</v-icon></button>
        <button class="btn btn-ghost btn-icon btn-sm" :disabled="i === items.length - 1" title="Xuống" @click="move(i, 1)"><v-icon size="16">mdi-arrow-down</v-icon></button>
        <button class="btn btn-danger-soft btn-icon btn-sm" title="Xoá" @click="remove(i)"><v-icon size="16">mdi-delete-outline</v-icon></button>
      </div>

      <template v-if="it.type === 'text'">
        <v-textarea
          :ref="(el) => (textRefs[i] = el)"
          v-model="it.text" rows="3" auto-grow density="compact" variant="outlined" hide-details
          placeholder="Nội dung tin nhắn… dùng biến như {gender} {name}"
          @update:model-value="emitChange"
        />
        <div class="be-vars">
          <span class="ee-muted">Chèn biến:</span>
          <button v-for="v in VARS" :key="v.key" class="chip chip-blue be-var" :title="v.hint" @click="insertVar(i, v.key)">{{ '{' + v.key + '}' }}</button>
        </div>
        <div v-for="(_, vi) in it.variants ?? []" :key="vi" class="be-variant">
          <v-textarea v-model="it.variants![vi]" rows="2" auto-grow density="compact" variant="outlined" hide-details :placeholder="`Biến thể ${Number(vi) + 2}`" @update:model-value="emitChange" />
          <button class="btn btn-ghost btn-icon btn-sm" @click="it.variants!.splice(vi, 1); emitChange()"><v-icon size="16">mdi-close</v-icon></button>
        </div>
        <button class="btn btn-soft btn-sm be-add-variant" @click="(it.variants ??= []).push(''); emitChange()">
          <v-icon size="16">mdi-shuffle-variant</v-icon> Thêm biến thể (gửi ngẫu nhiên 1 bản — chống trùng lặp)
        </button>
      </template>

      <template v-else-if="it.type === 'album'">
        <div class="be-thumbs">
          <div v-for="(m, mi) in it.items" :key="mi" class="be-thumb">
            <img :src="m.url" alt="" />
            <button class="be-thumb-x" @click="it.items.splice(mi, 1); emitChange()">✕</button>
          </div>
          <button class="be-thumb be-thumb-add" @click="openPicker(i, 'image', true)"><v-icon>mdi-plus</v-icon></button>
        </div>
        <v-text-field v-if="it.items[0]" v-model="it.items[0].caption" density="compact" variant="outlined" hide-details placeholder="Chú thích (tuỳ chọn)" @update:model-value="emitChange" />
      </template>

      <template v-else>
        <div class="be-media">
          <img v-if="it.type === 'image' && it.url" :src="it.url" class="be-media-preview" alt="" />
          <div v-else-if="it.url" class="be-media-file"><v-icon>{{ ICONS[it.type] }}</v-icon> {{ it.filename || it.url.split('/').pop() }}</div>
          <div class="be-media-fields">
            <div class="be-media-row">
              <v-text-field v-model="it.url" density="compact" variant="outlined" hide-details placeholder="Dán URL hoặc chọn từ Kho" @update:model-value="emitChange" />
              <button class="btn btn-ghost btn-sm" @click="openPicker(i, it.type, false)"><v-icon size="16">mdi-folder-image</v-icon> Kho</button>
            </div>
            <v-text-field v-model="it.caption" density="compact" variant="outlined" hide-details placeholder="Chú thích (tuỳ chọn, dùng được biến)" @update:model-value="emitChange" />
          </div>
        </div>
      </template>
    </div>

    <div class="be-add">
      <button class="btn btn-ghost btn-sm" @click="add({ type: 'text', text: '' })"><v-icon size="16">mdi-format-text</v-icon> Chữ</button>
      <button class="btn btn-ghost btn-sm" @click="pickNew('image', false)"><v-icon size="16">mdi-image-outline</v-icon> Ảnh</button>
      <button class="btn btn-ghost btn-sm" @click="pickNew('image', true)"><v-icon size="16">mdi-image-multiple-outline</v-icon> Album</button>
      <button class="btn btn-ghost btn-sm" @click="pickNew('video', false)"><v-icon size="16">mdi-video-outline</v-icon> Video</button>
      <button class="btn btn-ghost btn-sm" @click="pickNew('file', false)"><v-icon size="16">mdi-paperclip</v-icon> Tệp</button>
    </div>

    <MediaPickerDialog
      v-if="picker"
      :kind="picker.kind"
      :multiple="picker.multiple"
      @pick="onPicked"
      @close="picker = null"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, watch, nextTick } from 'vue';
import MediaPickerDialog from '@/components/media/MediaPickerDialog.vue';
import type { MediaAssetItem } from '@/api/media';
import type { BlockItem } from '../../api';

const props = defineProps<{ modelValue: BlockItem[] }>();
const emit = defineEmits<{ 'update:modelValue': [BlockItem[]] }>();

const ICONS: Record<string, string> = { text: 'mdi-format-text', image: 'mdi-image-outline', album: 'mdi-image-multiple-outline', video: 'mdi-video-outline', file: 'mdi-paperclip' };
const LABELS: Record<string, string> = { text: 'Tin nhắn chữ', image: 'Ảnh', album: 'Album ảnh', video: 'Video', file: 'Tệp đính kèm' };
const VARS = [
  { key: 'gender', hint: 'Anh / Chị theo giới tính' },
  { key: 'name', hint: 'Tên gọi (chữ cuối của tên)' },
  { key: 'name_full', hint: 'Họ tên đầy đủ' },
  { key: 'zalo_name', hint: 'Tên Zalo' },
  { key: 'phone', hint: 'Số điện thoại' },
  { key: 'sale', hint: 'Tên sale phụ trách nick' },
  { key: 'nick_name', hint: 'Tên nick Zalo đang gửi' },
  { key: 'date', hint: 'Ngày hôm nay' },
];

const items = ref<any[]>(JSON.parse(JSON.stringify(props.modelValue ?? [])));
watch(() => props.modelValue, (v) => {
  if (JSON.stringify(v) !== JSON.stringify(items.value)) items.value = JSON.parse(JSON.stringify(v ?? []));
});
const textRefs: Record<number, any> = {};
const emitChange = () => emit('update:modelValue', JSON.parse(JSON.stringify(items.value)));

function add(it: any) { items.value.push(it); emitChange(); }
function remove(i: number) { items.value.splice(i, 1); emitChange(); }
function move(i: number, dir: number) {
  const j = i + dir;
  [items.value[i], items.value[j]] = [items.value[j], items.value[i]];
  emitChange();
}

async function insertVar(i: number, key: string) {
  const token = `{${key}}`;
  const it = items.value[i];
  const el: HTMLTextAreaElement | undefined = textRefs[i]?.$el?.querySelector('textarea');
  const pos = el?.selectionStart ?? it.text.length;
  it.text = it.text.slice(0, pos) + token + it.text.slice(pos);
  emitChange();
  await nextTick();
  el?.focus();
  el?.setSelectionRange(pos + token.length, pos + token.length);
}

// Chọn media từ Kho: index = null → thêm thành phần mới.
const picker = ref<{ index: number | null; kind: string; multiple: boolean } | null>(null);
const openPicker = (index: number, kind: string, multiple: boolean) => (picker.value = { index, kind, multiple });
const pickNew = (kind: string, multiple: boolean) => (picker.value = { index: null, kind, multiple });

function onPicked(assets: MediaAssetItem[]) {
  const p = picker.value;
  picker.value = null;
  if (!p || !assets.length) return;
  const toItem = (a: MediaAssetItem) => ({ url: a.url ?? '', mediaAssetId: a.id });
  if (p.multiple) {
    const media = assets.filter((a) => a.url).map(toItem);
    if (p.index === null) add({ type: 'album', items: media });
    else { items.value[p.index].items.push(...media); emitChange(); }
    return;
  }
  const a = assets[0];
  const patch = { ...toItem(a), filename: a.name, thumbnailUrl: a.thumbnailUrl ?? undefined };
  if (p.index === null) add({ type: p.kind, caption: '', ...patch });
  else { Object.assign(items.value[p.index], patch); emitChange(); }
}
</script>

<style scoped>
.be { display: flex; flex-direction: column; gap: 10px; }
.be-empty { padding: 16px; text-align: center; color: var(--ink-3); border: 1px dashed var(--line); border-radius: 10px; font-size: 13px; }
.be-item { border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; background: var(--surface); display: flex; flex-direction: column; gap: 8px; }
.be-item-head { display: flex; align-items: center; gap: 6px; font-size: 13px; color: var(--ink-2); }
.be-vars { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; }
.be-var { cursor: pointer; border: 0; }
.be-variant { display: flex; gap: 6px; align-items: flex-start; }
.be-add-variant { align-self: flex-start; }
.be-add { display: flex; gap: 6px; flex-wrap: wrap; }
.be-thumbs { display: flex; gap: 6px; flex-wrap: wrap; }
.be-thumb { position: relative; width: 72px; height: 72px; border-radius: 8px; overflow: hidden; border: 1px solid var(--line); background: var(--surface-2); }
.be-thumb img { width: 100%; height: 100%; object-fit: cover; }
.be-thumb-x { position: absolute; top: 2px; right: 2px; background: rgba(0,0,0,.55); color: #fff; border: 0; border-radius: 50%; width: 18px; height: 18px; font-size: 10px; cursor: pointer; }
.be-thumb-add { display: flex; align-items: center; justify-content: center; cursor: pointer; }
.be-media { display: flex; gap: 10px; align-items: flex-start; }
.be-media-preview { width: 80px; height: 80px; object-fit: cover; border-radius: 8px; border: 1px solid var(--line); }
.be-media-file { display: flex; align-items: center; gap: 6px; font-size: 12.5px; color: var(--ink-2); max-width: 160px; word-break: break-all; }
.be-media-fields { flex: 1; display: flex; flex-direction: column; gap: 6px; }
.be-media-row { display: flex; gap: 6px; align-items: center; }
</style>
