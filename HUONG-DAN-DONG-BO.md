# Đồng bộ dữ liệu qua Firebase (miễn phí)

Dự án Firebase: `chamcongvhieu` (đã điền sẵn trong app). Cần làm **một lần** trên https://console.firebase.google.com :

## 1. Bật đăng nhập Email/Password
Build → **Authentication** → Get started → tab **Sign-in method** → **Email/Password** → Enable → Save.

## 2. Tạo tài khoản đồng bộ chung
Authentication → tab **Users** → **Add user** → nhập một email và mật khẩu (ví dụ `dongbo@ptxgroup.vn` hoặc một Gmail riêng; email không cần có thật).
Ghi nhớ email và mật khẩu này: đây là "chìa khóa" chung của các máy.

## 3. Tạo cơ sở dữ liệu Firestore
Build → **Firestore Database** → Create database → chọn vị trí **asia-southeast1 (Singapore)** → chọn **Production mode** → Create.

## 4. Dán luật bảo mật (rất quan trọng)
Firestore Database → tab **Rules** → xóa nội dung cũ, dán đoạn sau, thay `EMAIL_DONG_BO` bằng email ở bước 2 → **Publish**:

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /ptx/{doc} {
      allow read, write: if request.auth != null
                         && request.auth.token.email == 'EMAIL_DONG_BO';
    }
  }
}
```
Chỉ tài khoản đồng bộ mới đọc/ghi được; mọi người khác bị từ chối kể cả khi biết địa chỉ dự án.

## 5. Kết nối các máy
- **Máy admin đầu tiên:** mở trang → màn hình đăng nhập → **☁️ Kết nối đồng bộ dữ liệu** → nhập email + mật khẩu ở bước 2 → Kết nối. Dữ liệu đang có trên máy này sẽ được đưa lên.
- Đăng nhập admin → **Cài đặt → Đồng bộ dữ liệu** → sao chép **Mã kết nối** → gửi cho các máy khác (chứa mật khẩu đồng bộ, đừng đăng công khai).
- **Máy khác:** ☁️ Kết nối đồng bộ dữ liệu → dán Mã kết nối vào ô cuối → Kết nối. Chờ vài giây rồi đăng nhập app như bình thường (nhân viên chỉ trên máy tính).
- Điện thoại admin: mở trang bằng Chrome/Safari → "Thêm vào màn hình chính".

## Quy tắc & lưu ý
- Tự đồng bộ ngay sau khi có thay đổi và kiểm tra thay đổi từ máy khác mỗi ~45 giây. Mất mạng vẫn dùng được, có mạng lại tự gửi.
- Hai người cùng sửa một bản ghi: bản sửa sau cùng thắng. Chấm công của người khác nhau không đè nhau.
- App chặn xóa hàng loạt bất thường (hỏi xác nhận ở Cài đặt) để tránh mất dữ liệu do lỗi.
- Gói miễn phí: 50.000 lượt đọc và 20.000 lượt ghi mỗi ngày. Mỗi máy đang mở app dùng khoảng 2.000 lượt đọc/ngày khi không có thay đổi; máy mới kết nối phải tải toàn bộ dữ liệu một lần.
- Bất kỳ ai có Mã kết nối đều đọc được toàn bộ dữ liệu, kể cả mật khẩu đã băm của nhân viên. Đổi mật khẩu đồng bộ (bước 2) và kết nối lại nếu lộ mã.
- Nhân viên bị chặn đăng nhập trên điện thoại (chặn theo trình duyệt, chỉ là lớp hạn chế mềm).
- Tự Check-out cuối ngày và tự Check-in/out theo giờ chỉ chạy khi có máy đang mở app.
- Vẫn nên bấm **Sao lưu toàn bộ dữ liệu** định kỳ để giữ một bản ra file.
