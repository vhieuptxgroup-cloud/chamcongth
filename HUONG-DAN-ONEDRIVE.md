# Đồng bộ dữ liệu qua OneDrive

## A. Làm một lần (admin) – đăng ký ứng dụng Microsoft (miễn phí, ~5 phút)
1. Vào https://entra.microsoft.com → **Applications → App registrations → New registration**.
2. Tên: `PTX Cham Cong`. Supported account types: chọn loại gồm **cả tài khoản cá nhân** nếu dùng OneDrive cá nhân
   (hoặc "Accounts in any organizational directory and personal Microsoft accounts"); chỉ dùng Microsoft 365 công ty thì chọn loại công ty.
3. Redirect URI: nền tảng **Single-page application (SPA)**, giá trị đúng như sau (có dấu `/` cuối):
   `https://vhieuptxgroup-cloud.github.io/chamcongth/`
4. **API permissions → Add → Microsoft Graph → Delegated**: `Files.ReadWrite.All`, `User.Read`. (`offline_access` tự có.)
5. Chép **Application (client) ID** (dạng `xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx`).

## B. Máy admin đầu tiên
1. Mở https://vhieuptxgroup-cloud.github.io/chamcongth/ → màn hình đăng nhập → **☁️ Kết nối OneDrive**.
2. Dán **Client ID** → **Đăng nhập Microsoft** → đồng ý quyền. App tự tạo thư mục `PTX-ChamCong` trong OneDrive của admin
   và đẩy dữ liệu hiện có lên (nếu máy này đang có dữ liệu cũ, đây là bản "gốc").
3. Đăng nhập admin → **Cài đặt → Đồng bộ OneDrive** → sao chép **Mã kết nối**.
4. Trên OneDrive (web hoặc máy tính) chia sẻ thư mục `PTX-ChamCong` cho từng nhân viên (email Microsoft của họ) với quyền **Có thể chỉnh sửa**.

## C. Máy khác (admin điện thoại, nhân viên máy tính)
1. Mở cùng địa chỉ web → **☁️ Kết nối OneDrive** → dán **Mã kết nối** → **Đăng nhập Microsoft** (tài khoản đã được chia sẻ thư mục).
2. Chờ vài giây, dữ liệu về máy; sau đó đăng nhập app như bình thường.
3. Điện thoại: Chrome/Safari → "Thêm vào màn hình chính" để dùng như ứng dụng.

## Quy tắc
- Tự đồng bộ ~20 giây/lần và ngay sau khi có thay đổi. Mất mạng vẫn dùng được, có mạng lại tự gửi.
- Hai người cùng sửa một bản ghi: bản sửa sau cùng thắng. Chấm công của người khác nhau không bao giờ đè nhau.
- App chặn xóa hàng loạt bất thường (hỏi xác nhận ở Cài đặt) để tránh mất dữ liệu do lỗi.
- Nhân viên bị chặn đăng nhập trên điện thoại (chặn theo trình duyệt; chỉ là lớp hạn chế mềm).
- Mọi người có quyền sửa thư mục đều đọc được toàn bộ dữ liệu trong đó (kể cả mật khẩu đã băm của nhân viên). Chỉ chia sẻ cho người cần.
- Tự Check-out cuối ngày và tự Check-in/out theo giờ chỉ chạy khi có máy đang mở app.
