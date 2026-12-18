# VietVoice Studio — Hệ thống tạo giọng đọc AI tiếng Việt nội bộ (Text → MP3)

Hệ thống web nội bộ giúp chuyển kịch bản video tiếng Việt (`.txt`, `.docx`, `.srt`, `.md` hoặc dán trực tiếp) thành file `.mp3` tự nhiên với cơ chế **kết hợp nhiều Google API Key & tự động chuyển đổi (fallback) qua nhiều model** khi có model không khả dụng hoặc hết quota.

## Tính năng chính

1. **Multi-Model & Multi-Key Automatic Fallback (Không phụ thuộc 1 model cố định)**
   - Kết hợp chuỗi ưu tiên gồm nhiều thế hệ **Gemini TTS** (`gemini-3.8-flash-tts`, `gemini-3.8-flash-lite-tts`, `gemini-3.1-flash-tts`, `gemini-2.5-flash-preview-tts`, `gemini-2.5-pro-preview-tts`...) và **Google Cloud TTS** (`Chirp3-HD`, `Neural2`, `Wavenet`, `Standard`).
   - Nếu một model báo `404`, chưa bật API (`403`), không hỗ trợ giọng hoặc vượt quota (`429`), hệ thống tự động đưa cặp `(key, model)` đó vào cooldown và **chuyển ngay sang model/key tiếp theo**.
   - Nút **Kiểm tra & Dò Model khả dụng** tự động truy vấn API Google để phát hiện các model hoạt động với API key hiện có và tự bổ sung model mới.

2. **Tối ưu độ tự nhiên cho tiếng Việt làm video**
   - **Chuẩn hóa văn bản thông minh:** Tự động đổi ngày tháng, giờ, phần trăm, đơn vị tiền tệ/đo lường thành chữ dễ đọc (dùng chuỗi fallback Gemini Text model → tự lùi về bộ quy tắc tiếng Việt offline nếu hết quota).
   - **Từ điển phát âm nội bộ:** Chuẩn hóa từ viết tắt / tên thương hiệu dùng chung cho cả team (vd: `AI → ây ai`, `KPI → cây pi ai`).
   - **Chia đoạn theo ranh giới câu/đoạn + FFmpeg Post-Processing:** Tự động ghép các đoạn với khoảng nghỉ tự nhiên, tùy chỉnh tốc độ, chuẩn hóa âm lượng `-16 LUFS`, xuất **1 file `.mp3` hoàn chỉnh** hoặc **`.zip` từng đoạn rời** cho dựng phim.

3. **Tối ưu hiệu suất & dùng chung nội bộ**
   - **Content-Hash Chunk Cache (SHA-256):** Chỉ tổng hợp lại các đoạn bị sửa, các đoạn giống nhau lấy ngay từ cache giúp tiết kiệm quota và phản hồi tức thì.
   - **Kho Audio Nội Bộ (SQLite):** Cả team có thể tìm kiếm, nghe lại, tải MP3 hoặc nạp lại kịch bản cũ.
   - **Bảo mật API Key:** Toàn bộ Google API Key lưu ở server; hỗ trợ đặt `TEAM_ACCESS_CODE` để bảo vệ truy cập nội bộ.

## Yêu cầu hệ thống

- **Node.js** >= 22 (dùng `node:sqlite` tích hợp sẵn)
- **FFmpeg** & **FFprobe** có sẵn trong `PATH` (hoặc cấu hình `FFMPEG_PATH` trong `.env`)

## Cài đặt & Chạy trực tiếp

```bash
# 1. Cài dependencies cho backend và frontend
npm install
npm --prefix client install

# 2. (Tùy chọn) Tạo file .env từ mẫu
cp .env.example .env

# 3. Build giao diện frontend
npm run build

# 4. Khởi chạy server nội bộ (mặc định http://localhost:3456)
npm start
```

Hoặc chạy chế độ phát triển (dev hot-reload cho cả server & React):

```bash
npm run dev:all
```

## Triển khai nội bộ bằng Docker

```bash
docker compose up -d --build
```

Sau khi chạy, mở trình duyệt tại `http://<IP-máy-chủ>:3456`, vào tab **API Key & Fallback Model** để thêm 1 hoặc nhiều Google API Key và bấm **Kiểm tra & Dò Model khả dụng**.

## Chạy kiểm thử tự động

```bash
npm test
```
