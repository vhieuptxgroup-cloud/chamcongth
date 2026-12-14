# PTX Chấm Công — Hướng dẫn đóng gói

Có 3 cách dùng, từ đơn giản đến "phần mềm thật". Dữ liệu luôn lưu trong IndexedDB trên **máy đang chạy**.

## 1. Mở nhanh trên Windows (không cần cài gì)
Bấm đúp `Mo-Nhanh-Windows.bat`. Phần mềm mở trong cửa sổ riêng của Edge hoặc Chrome, không có thanh địa chỉ.
Không di chuyển hay đổi tên thư mục sau khi bắt đầu dùng, vì dữ liệu gắn với đường dẫn file.

## 2. Phần mềm cài đặt trên Windows (.exe) — thư mục `desktop-electron`
Cần cài Node.js 20 trở lên, chạy trên máy có internet, một lần duy nhất:
```
cd desktop-electron
npm install
npm start          # chạy thử
npm run dist       # tạo bộ cài trong thư mục dist/
```
Kết quả: file cài đặt `PTX Chấm Công Setup 1.0.0.exe` (có shortcut ngoài Desktop) và bản `portable` chạy thẳng không cần cài.
Muốn đổi biểu tượng: thay `build/icon.ico` và `build/icon.png`.

## 3. Ứng dụng web cài được (PWA) — thư mục `web-pwa`
Đưa cả thư mục lên một máy chủ web **HTTPS** (hoặc chạy `python -m http.server 8080` rồi mở `http://localhost:8080`).
Mở bằng Chrome/Edge, chọn "Cài đặt ứng dụng". Điện thoại Android/iOS: "Thêm vào màn hình chính". Chạy offline sau lần mở đầu.

## Lưu ý quan trọng
- Mỗi máy có **cơ sở dữ liệu riêng**. Nếu nhiều nhân viên chấm công trên máy của họ, dữ liệu không tự gộp lại. Nên dùng **một máy chấm công dùng chung** (lễ tân/cổng), hoặc cần thêm máy chủ để đồng bộ.
- Hãy dùng **Cài đặt → Xuất toàn bộ dữ liệu (JSON)** định kỳ để sao lưu.
- Cập nhật phiên bản mới: Cài đặt → "Cập nhật phiên bản (Offline)", chọn file `index.html` mới. Dữ liệu được giữ nguyên.
- Đổi mật khẩu admin mặc định (`admin123`) ngay khi triển khai.
