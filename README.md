<img src="assets/brand/zalo-manager-logo-ngang.png" alt="Zalo Manager" width="360" />

# Zalo Manager v3.5 — Quản lý nhiều tài khoản Zalo cá nhân

Hệ thống quản lý tập trung nhiều tài khoản Zalo cá nhân trên 1 giao diện web. Chat real-time, gửi ảnh/video/audio/file qua MinIO/S3/R2, cầu **Zalo ↔ Telegram** 2 chiều, AI assistant, tích hợp đa nền tảng, analytics nâng cao, PWA mobile.

**Mã nguồn:** [github.com/dutm706/Zalo-Manager](https://github.com/dutm706/Zalo-Manager) — phát hành theo **AGPL-3.0**. Phát triển tiếp từ [ZaloCRM](https://github.com/locphamnguyen/ZaloCRM) của Nguyễn Tiến Lộc.

## Ảnh chụp giao diện

| Dashboard | Báo cáo |
|---|---|
| ![Dashboard](docs/release-images/v3.4/01-dashboard.png) | ![Báo cáo](docs/release-images/v3.4/07-reports.png) |

| Chat | Khách hàng |
|---|---|
| ![Chat](docs/release-images/v3.4/02-chat.png) | ![Khách hàng](docs/release-images/v3.4/03-contacts.png) |

| Nhóm | Lịch hẹn |
|---|---|
| ![Nhóm](docs/release-images/v3.4/05-groups.png) | ![Lịch hẹn](docs/release-images/v3.4/06-appointments.png) |

> 📖 Hướng dẫn cài đặt & triển khai đầy đủ: [docs/HUONG-DAN-TRIEN-KHAI-PRODUCTION-COMMUNITY.md](docs/HUONG-DAN-TRIEN-KHAI-PRODUCTION-COMMUNITY.md).
> 📣 Changelog đầy đủ (mọi phiên bản): [CHANGELOG.md](CHANGELOG.md).

## Tính năng

### Mới trong v3.5 — Automation · Marketing · Lead Pool · Facebook Lead Ads
- **Khối nội dung** — thư viện kịch bản tin (chữ có biến thể ngẫu nhiên, ảnh, album, video, tệp), biến `{gender} {name} {sale} {phone}…` giữ nguyên định dạng; dùng chung cho chat, chuỗi và chiến dịch
- **Chuỗi chăm sóc + Trigger** — kịch bản nhiều bước (delay ± ngẫu nhiên, khung giờ gửi). Khách tự vào chuỗi khi: nhắn lần đầu, nhắn đúng từ khoá, kết bạn, vào Tệp khách hàng… Khách trả lời → dừng / tạm dừng / gửi tiếp theo luật. Trang **Phiên chăm sóc** cho sale theo dõi, tạm dừng, đóng tay
- **Chiến dịch gửi hàng loạt** — chọn Tệp / trạng thái / tag / nick, xem trước số người nhận, chạy ngay · hẹn giờ · lặp hằng ngày/tuần; tạm dừng / tiếp tục / huỷ, tiến độ theo từng nick
- **Worker riêng cho từng nick** — mỗi nick tự gửi tuần tự theo nhịp nghỉ ngẫu nhiên, trần tin/giờ và trần SDK/ngày; nick offline tự chờ. Postgres là nguồn sự thật (claim `SKIP LOCKED`, không mất việc khi restart)
- **Lead Pool** — nút "Nhận khách" trong chat: lead mới từ tệp hoặc khách cũ bị quên; giới hạn lượt/ngày, giãn cách, bắt buộc ghi chú, tự trả lead quá hạn, quản lý cấp thêm lượt, nhật ký chia
- **Facebook Lead Ads** — kết nối Page, gán Form → Tệp khách hàng, nhận lead realtime qua webhook (xác thực chữ ký) + kéo định kỳ dự phòng/kéo lead cũ; gộp theo SĐT, chia sale xoay vòng theo trọng số, báo sale qua Zalo, tự tìm Zalo
- **Báo cáo Automation & Chăm sóc** + nhật ký sự kiện automation

> Nâng cấp: chạy `npx prisma migrate deploy` (thêm migration `20261216000000_zm_runtime`, chỉ cộng thêm cột/bảng). Facebook: điền App ID/Secret ở **Cài đặt → Kênh & Tự động → Facebook Lead Ads**, đặt `FB_TOKEN_ENC_KEY` (64 hex) trong `.env`.

### Mới trong v3.4
- **Giao diện mới** — Redesign toàn diện UI: layout, theme sáng/tối, responsive desktop/mobile
- **Giao diện Dashboard mới** — Trang điều hành thiết kế lại, biểu đồ + KPI trực quan hơn
- **Nâng cao bảo mật** — Access token ngắn + **refresh token rotation**, CSP + security headers, RBAC phòng ban/đội nhóm, audit log, Privacy PIN
- **Quét nhóm Zalo** — Quét nhóm & danh sách thành viên (GroupMember/GroupScan) bằng worker nền, trong menu Marketing
- **Bộ báo cáo mới** — Tổng quan điều hành · Vận hành Nick Zalo · Hiệu suất Sale & Team · Tương tác khách hàng · Audit & Sức khoẻ hệ thống · **Phân tích nâng cao**
- **Cầu Zalo ↔ Telegram** — Mirror tin nhắn **2 chiều** (vào/ra) giữa Zalo và Telegram, kèm **media** (ảnh/video/audio/file, giữ tên file gốc), realtime + badge chống lặp
- **Chuông "đang theo dõi"** sau tên khách trong chat + **Phạm vi làm việc** (scope thành điều kiện load hội thoại)
- **AI** — Quản lý API key + model provider per-org ngay trên giao diện
- **API hoàn chỉnh cho Zalo Manager Mobile App** — Bộ REST API đầy đủ phục vụ ứng dụng di động (auth, chat, contacts, lịch hẹn, báo cáo, push)
- **Public REST API** (X-API-Key) + tài liệu API (vi/en) + Postman collection
- **Mã nguồn mở AGPL-3.0** — Relicense sang AGPL-3.0 (copyleft + §13 SaaS), dual-license thương mại, kèm CONTRIBUTING + DCO

### Mới trong v3.3
- **Media forward đầy đủ** — Chuyển tiếp hình ảnh, video, audio trong chat thay vì chỉ chuyển tiếp text
- **Inbound media mirror** — Ảnh/video khách gửi đến được mirror/backfill từ Zalo CDN sang MinIO/S3/R2 để CRM kiểm soát file tốt hơn
- **Cloudflare R2 support** — `.env.example` có block R2, dùng chung cấu hình S3-compatible với MinIO/Amazon S3
- **Env parser chắc hơn** — Secret/password có ký tự `#` không còn bị hiểu nhầm là comment khi đọc `.env`
- **Video thumbnail + drag/drop** — Sửa thumbnail video và khôi phục kéo thả file/hình/video vào màn hình chat
- **Privacy/RBAC/Zalo redesign** — Privacy PIN V2, RBAC phòng ban, Zalo Accounts metrics/status, reaction/read receipt/typing dots
- **Fix issues #24/#25** — Fallback JSON lỗi từ `getFriendOnlines` và nhận diện message type `webchat`

### v3.2 (21/05/2026)
- **Lead Scoring** — Signal detector, auto-decay, 7 auto tag, stuck lead dashboard, scoring settings
- **UI redesigns** — Appointments, Friends, Zalo Accounts, Settings layout
- **Touch profile + alias sync** — Bổ sung thông tin khách từ SDK và đồng bộ alias Zalo Real ↔ CRM

### v3.1 (04/2026)
- **CrmTag system** — Quản lý tag riêng cho CRM, Settings tabs, optimistic UI
- **Notes thread** — Ghi chú CRM-style trong tab Hồ Sơ, AI suggest lịch hẹn
- **Zalo Labels 2-way sync** — Native dropdown, on-demand mode, auto-sync khi reconnect
- **DM history backfill** — Endpoint `/sync-history` + nút đồng bộ lịch sử DM
- **Duplicate review** — Dialog 3 cột để rà soát/gộp khách hàng trùng

### v3.0 (2026)
- **📎 Chat attachments** — Gửi/nhận hình ảnh, video, file (PDF, Excel, Word, ZIP…) qua composer chat, mirror lên MinIO để hiển thị trong CRM
- **🎬 Video player inline** — Tin nhắn video render trực tiếp với controls trong bubble (không cần download)
- **🎨 UI refactor 3 trang** — Chat / Contacts / Friends thiết kế Smax style, layout cố định, badge số tin chưa đọc
- **👥 Friend model + aggregates** — Model `Friend` + `FriendshipAttempt` riêng, đếm nick CRM đang chăm khách (`chattingNicksCount`, `acceptedNicksCount`)
- **😀 Reaction multi-emoji** — Đổng bộ 2 chiều Zalo ↔ CRM, mỗi user 1 reaction/emoji
- **🎟️ Sticker animated** — Render sticker động Zalo qua proxy `getStickersDetail` + picker gửi sticker từ CRM
- **🏦 Bank/QR card render** — Hiển thị card chuyển khoản, QR theo style zinstant của Zalo, clickable
- **👤 Zalo user info popup** — Click vào avatar trong nhóm xem thông tin user
- **🔗 Contact merge by Zalo globalId** — Gộp khách hàng cha-con tự động, policy hard/soft merge
- **🌐 Proxy per-account UI** — Cấu hình proxy HTTP/SOCKS5 cho từng Zalo qua giao diện (mặc định: kết nối thẳng internet)
- **🗃️ MinIO/S3 storage** — Object storage tích hợp Docker Compose cho file attachment
- **🐛 Fix: Dup message** — Đúng shape `sendResult.message.msgId` của zca-js
- **🐛 Fix: Image preview rỗng** — Upload `uploadAttachment` lấy hdUrl thật trước khi lưu Message
- **🐛 Fix: Reply preview JSON** — Hiển thị `[Hình ảnh]`/`[Video]`/`[Tệp]` thay vì raw JSON khi reply attachment
- **🐛 Fix: @mention không bôi lố** — Mention tô đúng vùng, ellipsis tên nhóm dài
- **⚡ Performance** — Cải thiện độ trễ khi đổi hội thoại + nhóm

### v2.1 (16/04/2026)
- Tab "Khác": ẩn hội thoại không quan trọng, chuyển tab bằng chuột phải
- Tên KH 2 lớp: CRM Name + Zalo Name, ưu tiên CRM Name
- Bộ lọc hội thoại: chưa đọc, chưa trả lời, thời gian, tags
- Template nhanh: gõ `/` để chèn mẫu tin nhắn với biến động
- Tin nhắn đặc biệt: hiển thị sticker, ảnh, video, file, chuyển khoản, cuộc gọi
- Đồng bộ tin nhắn: lấy 50 tin cũ, selfListen dedup, tự tạo contact
- Fix: tên "Unknown", PWA setup, tin nhắn trùng lặp khi gửi

### v2.0 (31/03/2026)
- AI Assistant: gợi ý trả lời, tóm tắt, phân tích cảm xúc
- Workflow Automation: tự động gửi tin, phân loại khách
- Integration Hub: Google Sheets, Telegram, Facebook, Zapier
- Mobile PWA: offline, responsive, installable
- Contact Intelligence: gộp trùng, lead scoring, auto-tag
- Advanced Analytics: funnel, team perf, report builder
- Multi-Provider AI: Anthropic, OpenAI, Qwen, Kimi
- Proxy per-account: cấu hình proxy riêng cho từng Zalo
- Fix: loại bỏ tin nhắn hiển thị trùng

### Cốt lõi (v1.0)
- **Quản lý nhiều Zalo** — Đăng nhập QR, tự kết nối lại, lưu phiên đăng nhập
- **Chat real-time** — Gửi/nhận tin nhắn, ảnh, file, sticker, nhóm chat
- **Quản lý khách hàng** — Pipeline (Mới → Đã liên hệ → Quan tâm → Chuyển đổi → Mất)
- **Lịch hẹn** — Tạo, theo dõi, nhắc nhở tự động hàng ngày
- **Dashboard** — Biểu đồ tin nhắn, KPI, nguồn khách hàng, trạng thái pipeline
- **Báo cáo** — Xuất Excel, lọc theo thời gian
- **Phân quyền** — Owner / Admin / Member, quản lý đội nhóm, phân quyền Zalo
- **API công khai** — REST API với xác thực API key cho tích hợp bên ngoài
- **Webhook** — Nhận thông báo khi có tin nhắn mới, khách hàng mới, Zalo kết nối/ngắt
- **Chống block Zalo** — Giới hạn 200 tin/ngày, phát hiện gửi quá nhanh
- **Thông báo** — Tin chưa trả lời >30 phút, lịch hẹn sắp tới, Zalo mất kết nối
- **Tìm kiếm toàn hệ thống** — Tìm khách hàng, tin nhắn, lịch hẹn
- **Giao diện** — Theme tối/sáng, thiết kế Liquid Silicon

## Yêu cầu hệ thống

| Thành phần | Tối thiểu | Khuyến nghị |
|-----------|----------|------------|
| CPU | 2 vCPU | 4 vCPU |
| RAM | 2 GB | 4 GB |
| Ổ cứng | 20 GB | 40 GB SSD |
| Hệ điều hành | Ubuntu 20.04+ | Ubuntu 22.04 LTS |
| Phần mềm | Docker + Docker Compose | Docker 24+ |

> v3.x dùng thêm Redis + object storage (MinIO/S3/R2) nên production nên có tối thiểu 4 GB RAM nếu chạy đủ service trên cùng VPS.

## Cài đặt mới

### ⚡ Cách nhanh nhất — 1 lệnh (tự động)

**1 lệnh** — tự kiểm tra & cài Docker/Compose/git nếu thiếu, tải/cập nhật mã nguồn, build, migrate (cài mới **hoặc** nâng cấp đều được, tự backup DB):

```bash
curl -fsSL https://raw.githubusercontent.com/dutm706/Zalo-Manager/main/scripts/install.sh | bash
```

> Tự cài vào `~/zalo-manager` (đổi: `ZM_DIR=/srv/zalo-manager curl ... | bash`). Đã có mã nguồn thì chạy thẳng:
> ```bash
> git clone https://github.com/dutm706/Zalo-Manager.git && cd Zalo-Manager && ./scripts/zalo-manager-deploy.sh
> ```

Truy cập **http://IP-server:3080** → trang `/setup` tạo tổ chức + tài khoản chủ.

### Hoặc thủ công từng bước

```bash
git clone https://github.com/dutm706/Zalo-Manager.git
cd Zalo-Manager
cp .env.example .env
# Sửa file .env — đặt JWT_SECRET, ENCRYPTION_KEY, DB_PASSWORD, MINIO_ROOT_PASSWORD
docker compose up -d --build
```

Truy cập **http://IP-server:3080** → Tạo tài khoản admin lần đầu.

> 📘 Hướng dẫn triển khai production đầy đủ: [docs/HUONG-DAN-TRIEN-KHAI-PRODUCTION-COMMUNITY.md](docs/HUONG-DAN-TRIEN-KHAI-PRODUCTION-COMMUNITY.md)

### Tạo secret keys
```bash
# JWT_SECRET (32+ chars)
openssl rand -hex 32

# ENCRYPTION_KEY (32 bytes = 64 hex chars)
openssl rand -hex 32
```

## Nâng cấp lên v3.4 (từ v3.x)

> 📘 Hướng dẫn triển khai production đầy đủ: [docs/HUONG-DAN-TRIEN-KHAI-PRODUCTION-COMMUNITY.md](docs/HUONG-DAN-TRIEN-KHAI-PRODUCTION-COMMUNITY.md)

> ⚠️ **Backup database trước khi nâng cấp.** v3.4 thêm **cầu Zalo ↔ Telegram** (migration additive an toàn, chỉ thêm bảng/field mới), cùng Privacy/RBAC/Zalo UI, media forward và object storage mirror. Không commit `.env` thật lên git.

```bash
# 1. Backup database
docker exec zalo-manager-db pg_dump -U zmuser zalomanager > backup-v3.x-$(date +%Y%m%d-%H%M).sql

# 2. Pull code mới nhất
cd /path/to/Zalo-Manager
git fetch origin
git checkout main
git pull origin main

# 3. Đồng bộ biến môi trường mới
#    Mở .env.example mới và copy các biến còn thiếu sang .env thật.
#    Nếu dùng Cloudflare R2, dùng endpoint/account/key của R2 trong block S3_*.
diff .env .env.example

# 4. Rebuild app
docker compose up -d --build app

# 5. Áp migration (migrate deploy thủ công) rồi restart app
docker exec zalo-manager-app npx prisma migrate deploy
docker compose restart app

# 6. Verify
curl http://localhost:3080/
docker logs zalo-manager-app --tail 50 | grep -E "telegram|media|storage|listener|cron"
```

### Biến môi trường cần rà soát ở v3.4

| Nhóm | Biến cần kiểm tra | Ghi chú |
|---|---|---|
| Object storage | `S3_ENDPOINT`, `S3_PUBLIC_URL`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` | Dùng được cho MinIO, Amazon S3 hoặc Cloudflare R2 |
| MinIO local | `MINIO_ROOT_USER`, `MINIO_ROOT_PASSWORD` | Chỉ dùng khi chạy service MinIO trong Docker Compose |
| Telegram bridge | `TELEGRAM_BRIDGE_BOT_TOKEN` | (tuỳ chọn) bật cầu Zalo ↔ Telegram, để trống = tắt |
| Security | `JWT_SECRET`, `ENCRYPTION_KEY`, `DB_PASSWORD` | Không để trống ở production |

### Cloudflare R2 example

```env
S3_ENDPOINT=https://<account_id>.r2.cloudflarestorage.com
S3_PUBLIC_URL=https://<public-r2-domain-or-custom-domain>
S3_BUCKET=zalo-manager-attachments
S3_REGION=auto
S3_ACCESS_KEY=<r2-access-key-id>
S3_SECRET_KEY=<r2-secret-access-key>
```

`S3_PUBLIC_URL` phải là URL browser truy cập được để ảnh/video hiển thị trong CRM. Nếu bucket private, gắn custom domain/public access hoặc cơ chế signed URL phù hợp.

### Backfill media cũ từ Zalo CDN

Sau khi cấu hình storage đúng, chạy lại job/script backfill media của hệ thống nếu DB còn message có URL dạng `zpc.zdn.vn`. Mục tiêu là object mới xuất hiện trong MinIO/S3/R2 và message trong DB trỏ về URL storage mới.

### Rollback về bản v3.x cũ

```bash
docker compose down
git checkout <tag-v3.x-cu>
docker exec zalo-manager-db psql -U zmuser -d zalomanager < backup-v3.x-<datetime>.sql
docker compose up -d --build
```

---

## Nâng cấp từ v3.1 lên v3.2

> ⚠️ **Backup database trước khi nâng cấp.** Schema v3.2 thêm các bảng Phase 6 (ScoringConfig, ScoreSignalRule, StageTransitionRule, StuckThreshold, NbaTemplate) + field `Organization.timezone`, `Contact.priorityScore/priorityUpdatedAt`.

```bash
# 1. Backup database
docker exec zalo-manager-db pg_dump -U zmuser zalomanager > backup-v3.1-$(date +%Y%m%d-%H%M).sql

# 2. Pull code v3.2
git pull origin main

# 3. Rebuild + restart (entrypoint tự `prisma db push --accept-data-loss`)
docker compose up -d --build app

# 4. Verify
curl http://localhost:3080/                                                              # HTTP 200
docker logs zalo-manager-app --tail 30 | grep -E "scoring|stuck|cron-scheduler"
```

### Tính năng mới v3.2

#### 📊 Lead Scoring (Phase 6) — chấm điểm + phát hiện KH đình trệ
- Scoring engine: signal detect (inbound/outbound/meeting) + auto decay
- Auto-tag 7 tags: `cold-lead`, `warm-lead`, `hot-lead`, `champion`, `cooling`, `at-risk`, `dormant`
- Stuck detection cron + `/leads/stuck` dashboard riêng
- Stage promotion logic + breakdown modal explainability
- `/settings/crm/scoring` để cấu hình weights + thresholds

#### 🎨 UI redesigns lớn
- **AppointmentsView** redesign theo Airtable-design spec
- **FriendsView** flat per-pair table + kind tabs
- **ZaloAccountsView** dashboard 2-axis status
- **Settings layout** overhaul: nav nhóm Personal / Team / CRM / Channels / Dev
- **Responsive overhaul** per Airtable breakpoints

#### ⚙️ Other
- ContactProfileView, CustomerActivityLogView
- Touch-profile endpoint: fill gender/phone/birthday/hasZalo từ SDK khi click conv
- Alias 2-way sync: `Friend.aliasInNick` Zalo Real ↔ CRM (pagination 200/page)
- Scripts mới: `deploy-local.sh`

### Rollback về v3.1
```bash
docker compose down
git checkout v3.1.2
docker exec zalo-manager-db psql -U zmuser -d zalomanager < backup-v3.1-<datetime>.sql
docker compose up -d --build
```

---

## Nâng cấp từ v3.0 lên v3.1

> ⚠️ **Backup database trước khi nâng cấp.** Schema v3.1 thêm các bảng mới: `statuses`, `zalo_labels`, `notes`, `crm_tags` và một số field FK trên `contacts`, `friends`, `zalo_accounts`.

```bash
# 1. Backup database
docker exec zalo-manager-db pg_dump -U zmuser zalomanager > backup-v3.0-$(date +%Y%m%d-%H%M).sql

# 2. Pull code v3.1
cd /path/to/Zalo-Manager
git fetch origin
git checkout main
git pull origin main

# 3. Rebuild + restart (Dockerfile entrypoint tự `prisma db push --accept-data-loss`)
docker compose up -d --build app

# 4. Verify
curl http://localhost:3080/                                                          # HTTP 200
docker exec zalo-manager-db psql -U zmuser -d zalomanager -c "\dt statuses zalo_labels notes crm_tags"
docker logs zalo-manager-app --tail 30 | grep -E "listener|backfill"
```

### Tính năng mới v3.1
| Tính năng | Mô tả |
|-----------|-------|
| **CrmTag system** | Quản lý tag riêng cho CRM, Settings tabs, optimistic UI |
| **Notes thread** | Ghi chú CRM-style trong tab Hồ Sơ, AI suggest lịch hẹn |
| **Zalo Labels 2-way sync** | Native dropdown, on-demand mode (5s cooldown) |
| **DM history backfill** | Endpoint `/sync-history` + UI button — port openzca CLI `db sync` |
| **AI parse fallback** | Rule-based khi Gemini quota 429 |
| **Phone normalization** | `phoneNormalized` canonical, resolve-by-keys |
| **DuplicateReviewDialog** | 3-column compare UX, filter, dismiss |

### Rollback về v3.0
```bash
docker compose down
git checkout v3.0
docker exec zalo-manager-db psql -U zmuser -d zalomanager < backup-v3.0-<datetime>.sql
docker compose up -d --build
```

## Nâng cấp từ v2.1 lên v3.0

> ⚠️ **Backup database trước khi nâng cấp.** Schema v3.0 thêm một số bảng và field aggregate mới.

```bash
# 1. Backup database
docker exec zalo-manager-db pg_dump -U zmuser zalomanager > backup-v2.1-$(date +%Y%m%d-%H%M).sql

# 2. Pull code v3.0
cd /path/to/Zalo-Manager
git fetch origin
git checkout main
git pull origin main

# 3. Bổ sung biến môi trường mới vào .env (MinIO/S3)
#    Mở .env.example mới và copy block "Object Storage" + REDIS_URL vào .env
diff .env .env.example   # xem var nào thiếu

# Cần thêm vào .env:
cat >> .env <<'EOF'

# === v3.0 — MinIO/S3 storage ===
REDIS_URL=redis://redis:6379
S3_ENDPOINT=http://minio:9000
S3_PUBLIC_URL=http://<DOMAIN-HOẶC-IP-SERVER>:9000
S3_BUCKET=zalo-manager-attachments
S3_REGION=us-east-1
S3_ACCESS_KEY=minioadmin
S3_SECRET_KEY=minioadmin
MINIO_ROOT_USER=minioadmin
MINIO_ROOT_PASSWORD=<ĐẶT-MẬT-KHẨU-MẠNH>
EOF

# ⚠️ Quan trọng:
#   - S3_PUBLIC_URL phải là URL trình duyệt user truy cập được (không dùng localhost
#     nếu user khác máy server)
#   - S3_ACCESS_KEY/S3_SECRET_KEY phải khớp MINIO_ROOT_USER/MINIO_ROOT_PASSWORD

# 4. Rebuild + restart stack (Docker Compose sẽ tự tạo container minio + minio-init)
docker compose down
docker compose up -d --build

# 5. Apply schema mới
#    Dockerfile entrypoint tự chạy "prisma db push --accept-data-loss" khi container start
#    → bước này thường không cần làm thủ công. Nếu muốn force:
docker exec zalo-manager-app npx prisma db push --accept-data-loss

# 6. Verify
curl http://localhost:3080/                                              # HTTP 200
docker exec zalo-manager-db psql -U zmuser -d zalomanager -c "\dt friends"     # tồn tại
docker logs zalo-manager-app --tail 20                                       # listener OK
```

### Lưu ý khi nâng cấp
| Mục | Chi tiết |
|---|---|
| **`--accept-data-loss`** | v3.0 CHỈ THÊM bảng/field mới, không drop gì → an toàn. Nhưng PHẢI backup trước phòng rollback. |
| **`S3_PUBLIC_URL`** | URL browser dùng để hiển thị file attachment. Production: domain/IP server, không dùng `localhost`. |
| **Tin nhắn cũ** | Vẫn hiển thị bình thường. Chỉ file gửi từ thời điểm v3.0 trở đi mới đi qua MinIO. |
| **Recipient nhận file** | Không ảnh hưởng `S3_PUBLIC_URL` — file gửi trực tiếp qua Zalo CDN, độc lập với MinIO. |

### Rollback về v2.1
```bash
docker compose down
git checkout v2.1
docker compose up -d --build
docker exec zalo-manager-db psql -U zmuser -d zalomanager < backup-v2.1-<datetime>.sql
```

## Công nghệ sử dụng

| Thành phần | Công nghệ |
|-----------|----------|
| Backend | Node.js 20 / Fastify 5 / Prisma 7 |
| Frontend | Vue 3 / Vuetify 3 / TipTap / Chart.js / Pinia |
| AI | Anthropic Claude / OpenAI / Gemini / Qwen / Kimi |
| Cơ sở dữ liệu | PostgreSQL 16 |
| Real-time | Socket.IO |
| Object Storage | MinIO (S3-compatible) |
| Cache / Event Buffer | Redis 7 |
| Zalo | zca-js 2.x |
| Mobile | PWA (Service Worker + Web App Manifest) |
| Triển khai | Docker Compose |

## API & Webhook

> 📖 Hướng dẫn sử dụng (tài liệu của ZaloCRM gốc, phần lớn vẫn áp dụng): **https://docs.locnguyendata.com/**

### Xác thực API
```
Header: X-API-Key: your-api-key
```

### Endpoint chính
| Phương thức | Đường dẫn | Mô tả |
|------------|----------|-------|
| GET | `/api/public/contacts` | Danh sách khách hàng |
| POST | `/api/public/contacts` | Tạo khách hàng mới |
| POST | `/api/public/messages/send` | Gửi tin nhắn text |
| POST | `/api/v1/conversations/:id/attachments` | Gửi ảnh/video/file (multipart) |
| GET | `/api/public/appointments` | Danh sách lịch hẹn |
| PUT | `/api/v1/zalo-accounts/:id/proxy` | Cập nhật proxy |

### Sự kiện Webhook
| Sự kiện | Mô tả |
|---------|-------|
| `message.received` | Tin nhắn mới đến |
| `message.sent` | Tin nhắn gửi đi |
| `contact.created` | Khách hàng mới |
| `zalo.connected` | Zalo kết nối |
| `zalo.disconnected` | Zalo mất kết nối |

## Hỗ trợ

Báo lỗi / đề xuất: mở Issue tại [dutm706/Zalo-Manager](https://github.com/dutm706/Zalo-Manager/issues). Quy trình đóng góp: [CONTRIBUTING.md](CONTRIBUTING.md).

## Miễn trừ trách nhiệm & Thông báo pháp lý

**Zalo Manager** là dự án mã nguồn mở độc lập, không chính thức, do bên thứ ba phát triển. Dự án **không** liên kết, không được tài trợ, không được chứng nhận và không có bất kỳ mối quan hệ nào với Zalo hoặc Công ty Cổ phần VNG.

"Zalo" là nhãn hiệu đã đăng ký của Công ty Cổ phần VNG. Mọi nhãn hiệu, nhãn hiệu dịch vụ và tên thương mại được nhắc tới trong dự án này thuộc sở hữu của chủ sở hữu tương ứng, được sử dụng duy nhất cho mục đích nhận diện và mô tả.

Phần mềm này được cung cấp **chỉ cho mục đích học tập, nghiên cứu cá nhân và tự động hoá cá nhân hợp pháp**. Đây là công cụ dành cho lập trình viên để khám phá API nhắn tin từ góc độ nghiên cứu.

Zalo Manager được xây dựng trên thư viện mã nguồn mở công khai `zca-js` (giấy phép MIT) thông qua cầu nối CLI `openzca`. **Không có mã nguồn độc quyền nào thuộc về Zalo hoặc VNG được sử dụng trong dự án này.**

Việc sử dụng công cụ tự động hoá **có thể vi phạm Điều khoản Dịch vụ của Zalo** và có thể dẫn tới việc tài khoản bị khoá hoặc hạn chế. Người dùng **chịu hoàn toàn trách nhiệm** đảm bảo việc sử dụng tuân thủ pháp luật hiện hành, các quy định liên quan, và Điều khoản Dịch vụ của Zalo.

Phần mềm được cung cấp **"nguyên trạng" (as is)**, không kèm bất kỳ bảo đảm nào, dù rõ ràng hay ngầm định. Tác giả và những người đóng góp **không chịu trách nhiệm** đối với bất kỳ thiệt hại nào phát sinh từ việc sử dụng phần mềm này.

Khi sử dụng Zalo Manager, bạn xác nhận rằng đã đọc, hiểu và chấp nhận các điều khoản trên, đồng thời tự chịu trách nhiệm và rủi ro khi sử dụng công cụ này.

---

### Disclaimer & Legal Notice (English)

**Zalo Manager** is an independent, unofficial, third-party open-source project. It is **not** affiliated with, endorsed by, sponsored by, or associated with Zalo or VNG Corporation in any way.

"Zalo" is a registered trademark of VNG Corporation. All trademarks, service marks, and trade names referenced herein are the property of their respective owners and are used solely for identification and descriptive purposes.

This software is provided **for educational purposes, personal research, and legitimate personal automation only**. It is intended as a developer tool for exploring messaging APIs from a research perspective.

Zalo Manager is built on the publicly available `zca-js` open-source library (MIT license) via the `openzca` CLI bridge. **No proprietary code belonging to Zalo or VNG Corporation is included in this project.**

Using automation tools **may violate Zalo's Terms of Service** and could result in account suspension or restrictions. Users are **solely responsible** for ensuring their use complies with all applicable laws, regulations, and Zalo's Terms of Service.

This software is provided **"as is"**, without warranty of any kind, express or implied. The authors and contributors **shall not be held liable** for any damages arising from the use of this software.

By using Zalo Manager, you acknowledge that you understand and accept these terms and that you use this tool **at your own risk and responsibility**.

## Giấy phép

Zalo Manager là **phần mềm tự do** phát hành theo **GNU Affero General Public License v3.0 (AGPL-3.0)** — xem [LICENSE](LICENSE) và [NOTICE](NOTICE).

- Mã nguồn gốc **ZaloCRM** — Copyright © 2026 **Nguyễn Tiến Lộc** (<https://github.com/locphamnguyen/ZaloCRM>).
- Phần sửa đổi và bổ sung (Automation, Marketing, Lead Pool, Facebook Lead Ads, đổi tên) — các tác giả Zalo Manager, cùng giấy phép AGPL-3.0.
- Mã nguồn của bản này: <https://github.com/dutm706/Zalo-Manager>.

### Nghĩa vụ khi phân phối / chạy dạng dịch vụ (AGPL §13)
Mọi bản **phân phối lại HOẶC cung cấp dưới dạng dịch vụ qua mạng (SaaS)** — kể cả bản đã chỉnh sửa — **bắt buộc**:
- Phát hành dưới cùng **AGPL-3.0** và **công khai mã nguồn đầy đủ** cho người dùng (kể cả người dùng truy cập qua mạng — liên kết "Mã nguồn" ở trang đăng nhập).
- Giữ nguyên thông báo bản quyền, giấy phép và **phần ghi công tác giả gốc** hiển thị trong ứng dụng (NOTICE, AGPL §7b).

Muốn dùng phần mã gốc ZaloCRM **không** chịu ràng buộc copyleft: liên hệ tác giả gốc **locnt@locnguyendata.com**.

### Thương hiệu
"ZaloCRM" và logo ZaloCRM thuộc tác giả gốc — Zalo Manager dùng tên và logo riêng. "Zalo" là nhãn hiệu đã đăng ký của Công ty Cổ phần VNG; Zalo Manager không liên kết với Zalo / VNG.

---

## Lời cảm ơn

- [Nguyễn Tiến Lộc — ZaloCRM](https://github.com/locphamnguyen/ZaloCRM) — mã nguồn gốc mà Zalo Manager phát triển tiếp
- [hsholding](https://github.com/hsholding) — ý tưởng, kinh nghiệm thực tế và codebase đóng góp cho ZaloCRM
- [vuongnguyenbinh/ZaloCRM](https://github.com/vuongnguyenbinh/ZaloCRM) — ý tưởng và codebase ban đầu
- [darkamenosa/openzca](https://github.com/darkamenosa/openzca) — CLI tích hợp Zalo (zca-js wrapper) dùng làm cầu nối tới tài khoản Zalo

> 📄 Bản gốc giấy phép MIT của các dự án source-fork được lưu trong [THIRD-PARTY-LICENSES.md](THIRD-PARTY-LICENSES.md).
