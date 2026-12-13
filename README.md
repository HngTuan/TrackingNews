# RawPulse — Official Comic Release Tracker (Tự động cập nhật 24/7 trên GitHub)

## Bước 1: Upload lên GitHub & Bật GitHub Pages
1. Giải nén tệp ZIP và upload toàn bộ thư mục lên repository GitHub (giữ `index.html` và `.github/workflows/sync.yml` đúng vị trí).
2. Vào **Settings → Pages → Build and deployment**: chọn **Deploy from a branch** → nhánh `main` → thư mục `/ (root)` → **Save**.

## Bước 2: Bật tự động cập nhật 24/7 (GitHub Actions — Miễn phí)
1. Vào tab **Actions** trên GitHub và bật Workflows nếu được hỏi.
2. Vào **Settings → Actions → General → Workflow permissions**, đảm bảo đã chọn **Read and write permissions** → **Save**.
3. Workflow **RawPulse Auto-Sync 24/7** sẽ tự động chạy mỗi **30 phút** (hoặc bạn có thể bấm **Run workflow** để chạy ngay lập tức): quét 24 trang GigaViewer RSS + AniList đa lát cắt (JP/KR/CN), cập nhật `data/latest.json` và tự đẩy lên repo.
4. *(Tùy chọn)* Thêm Secret `DISCORD_WEBHOOK_URL` trong **Settings → Secrets and variables → Actions** để tự động báo chương mới về Discord 24/7.

## Chạy bản Full-Stack Node.js trên máy / VPS (Tùy chọn)
```bash
npm install
npm run sync:all
npm start
```
