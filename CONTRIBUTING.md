# Đóng góp cho Zalo Manager

Cảm ơn bạn đã quan tâm đóng góp! Mã nguồn: <https://github.com/dutm706/Zalo-Manager>

Zalo Manager là bản phát triển tiếp từ [ZaloCRM](https://github.com/locphamnguyen/ZaloCRM)
(© 2026 Nguyễn Tiến Lộc), phát hành theo **GNU AGPL-3.0** (xem [LICENSE](LICENSE) và [NOTICE](NOTICE)).
Khi gửi đóng góp, bạn đồng ý phát hành đóng góp đó theo AGPL-3.0 và ký xác nhận DCO (xem [DCO](DCO)):
`git commit -s`.

## Quy trình

1. **Fork** `dutm706/Zalo-Manager` → tạo branch từ nhánh chính: `git checkout -b feat/ten-tinh-nang`.
2. Code + **chạy kiểm tra trước khi gửi**:
   ```bash
   (cd backend && npx tsc --noEmit && npx vitest run tests/ee-pure.test.ts)
   (cd frontend && npx vue-tsc -b && npm run build)
   ```
3. Commit theo **Conventional Commits** + `-s` (DCO): `feat:`, `fix:`, `refactor:`, `docs:`, `chore:`, `test:` …
4. Mở **Pull Request** về `dutm706/Zalo-Manager`, mô tả rõ thay đổi + cách kiểm thử.

## Quy ước code

- TypeScript strict; backend NodeNext (import `.js` extension). Vue 3 `<script setup>`.
- File nguồn mới giữ **SPDX header** `// SPDX-License-Identifier: AGPL-3.0-or-later`.
  KHÔNG xoá dòng bản quyền có sẵn trong file gốc từ ZaloCRM.
- **KHÔNG** gỡ / ẩn phần ghi công tác giả trong ứng dụng (banner liên hệ, liên kết "Mã nguồn" ở trang đăng nhập) — xem NOTICE.
- **KHÔNG commit secrets** — `.env` đã được `.gitignore`. Dùng `.env.example` làm mẫu.
- Không sửa file migration đã phát hành (`backend/prisma/migrations/*`) — thay đổi DB luôn bằng migration mới.

## Báo lỗi / đề xuất

Mở **Issue** trên `dutm706/Zalo-Manager` với: mô tả, bước tái hiện, log/ảnh, môi trường (OS, Docker, version).
Lỗi bảo mật: gửi qua **GitHub → Security → Report a vulnerability** (đừng mở issue công khai).

## Giấy phép thương mại cho mã nguồn gốc

Muốn dùng phần mã gốc ZaloCRM không chịu ràng buộc copyleft của AGPL: liên hệ tác giả gốc
**locnt@locnguyendata.com** (xem NOTICE).
