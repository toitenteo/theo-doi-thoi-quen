# BuJoHabit — Bullet Journal Planner & Habit Tracker

Ứng dụng web **Bullet Journal tối giản** (chuẩn Ryder Carroll) kết hợp **Theo dõi Thói quen (Heatmap)**, **Time-blocking**, **Weekly / Monthly / Future Log**, và **Goals / OKR 2 tầng**.

Chạy hoàn toàn trên trình duyệt (PWA, Offline-first với **IndexedDB / Dexie.js**), triển khai tĩnh miễn phí trên **GitHub Pages**, và đồng bộ đa thiết bị không cần server riêng qua **GitHub Private Repo** riêng tư của bạn.

## Tính năng chính

- **Daily Log (Nhật ký ngày):**
  - Rapid Logging với 3 loại mục: `•` Việc (Task), `○` Sự kiện (Event), `—` Ghi chú (Note) — hỗ trợ gõ tiền tố nhanh `. `, `o `, `- `.
  - Trạng thái chuẩn BuJo: `×` Hoàn thành, `>` Migrated, `<` Future Log, `✕` Hủy gạch ngang + cảnh báo nhẹ khi 1 việc bị dời quá 3 lần.
  - Top 3 MIT (`★`), mức ưu tiên, nhãn (Tag), việc con (Subtasks).
  - **Time-blocking 06:00–23:00** hiển thị song song 2 cột trên máy tính và bật/tắt gọn trên điện thoại.
  - Check-in thói quen ngay trong ngày, hỗ trợ cả kiểu Có/Không, Đếm số lượng, và tần suất linh hoạt (*Hằng ngày* / *X ngày mỗi tuần* / *Các thứ cố định*).
- **Plan & Review:** Weekly Log + Hộp chờ (Inbox), Monthly Log kết hợp lịch tháng, Future Log 6 tháng tới, và quy trình Migration & Review cuối tuần/tháng.
- **Goals & OKR 2 tầng:** Mục tiêu Năm/Quý (`Objective`) → `Key Results` tự động cộng tiến độ từ Thói quen hoặc Công việc liên kết.
- **Habits & Heatmap:** 4 thẻ KPI, biểu đồ xu hướng 14 ngày, lưới nhiệt Heatmap 6 mức đậm nhạt theo Tuần / Tháng / Năm.
- **Đồng bộ GitHub Private Repo (Zero-Server):**
  - Tách riêng **repo code public** và **repo dữ liệu private** (vd: `bujo-data`).
  - Phân mảnh dữ liệu theo tháng (`meta/habits.json`, `meta/goals.json`, `entries/YYYY-MM.json`, `logs/YYYY-MM.json`, `plans/future-YYYY.json`, `plans/reviews-YYYY.json`).
  - Gom thay đổi thành 1 **Atomic Commit** bằng Git Trees API + merge cấp bản ghi theo `updatedAt` và `deletedAt` tombstone.
- **Tương thích 100% bản v1 (`index.html`):** Tự động di trú dữ liệu từ `localStorage['habittrack_local_v1']` hoặc nhập trực tiếp file JSON sao lưu cũ.

## Phát triển cục bộ

```bash
npm install
npm run dev       # Chạy dev server
npm test          # Chạy unit tests (Vitest)
npm run build     # Kiểm tra TypeScript & build bản production cho GitHub Pages
```
