# Thiên Nga API (NestJS + MongoDB)

## Cấu hình

1. Tạo `backend/.env` theo `env.sample.md` ở repo root (không commit `.env`).
2. URI nên có tên database: `...mongodb.net/thiennga?retryWrites=true&w=majority`

### Lỗi `MongooseServerSelectionError` / IP whitelist (Atlas)

API không khởi động xong cho đến khi MongoDB kết nối được.

1. [MongoDB Atlas](https://cloud.mongodb.com) → **Network Access** → **Add IP Address** → **Add Current IP Address** (hoặc `0.0.0.0/0` chỉ khi dev).
2. Đợi ~1 phút, kiểm tra user/password trong `MONGODB_URI` khớp **Database Access**.
3. Hoặc chạy MongoDB local: `MONGODB_URI=mongodb://127.0.0.1:27017/thiennga` rồi `pnpm seed`.

## Chạy

```bash
pnpm install
pnpm dev          # http://localhost:8888/api
pnpm seed         # nạp categories, products, vouchers
```

## Endpoints

| Method | Path | Mô tả |
|--------|------|--------|
| GET | `/api/health` | Health check |
| POST | `/api/seed?force=true` | Seed DB |
| GET | `/api/products` | Danh sách SP (`?category=&search=&isNew=&isSale=`) |
| GET | `/api/products/slug/:slug` | Chi tiết theo slug |
| GET | `/api/categories` | Danh mục |
| GET | `/api/vouchers` | Mã giảm giá active |
| GET | `/api/vouchers/:code` | Validate voucher |
| POST/PATCH/DELETE | `/api/admin/products` | CMS CRUD |
| GET | `/api/admin/categories` | Danh sách danh mục (CMS) |
| POST/PATCH/DELETE | `/api/admin/categories` | CMS CRUD |
| GET/POST/PATCH/DELETE | `/api/admin/vouchers` | CMS CRUD (GET: mọi voucher, kể cả riêng tư) |
| GET | `/api/admin/uploads/status` | Upload ảnh đã sẵn sàng? |
| POST | `/api/admin/uploads` | Upload ảnh (`multipart`: `file`, `folder`) |

**Route quản trị** (`/api/admin/*`, `/api/seed*`) cần header `x-admin-key: <ADMIN_API_KEY>`
(guard `src/auth/admin-key.guard.ts`). Chưa đặt `ADMIN_API_KEY`: dev thì cho qua kèm cảnh báo,
`NODE_ENV=production` thì trả 503. Ảnh của khách (tư vấn size) đi qua `POST /api/stylist/upload`, không cần khoá.

```bash
curl -X POST "http://localhost:8888/api/seed?force=true" -H "x-admin-key: $ADMIN_API_KEY"
```

Upload ảnh: `folder` = `products` \| `categories` \| `misc` → file lưu tại `{MEDIA_DIR}/store/{folder}/...`

### Ảnh upload — lưu trên máy chủ

Ảnh nằm trên đĩa của chính máy chạy API (`src/uploads/uploads.service.ts`), không dùng S3/CloudFront.

- `MEDIA_DIR`: thư mục chứa ảnh (mặc định `./media`; trong Docker là `/data/media`, gắn volume vào đó).
- `MEDIA_PUBLIC_BASE_URL`: URL công khai của thư mục. Dev để trống thì API tự phục vụ tại
  `http://localhost:8888/media`. Production phải đặt, ví dụ `https://www.ten-mien.vn/media`,
  và reverse proxy (Caddy) phục vụ thẳng thư mục ảnh tại đường dẫn đó.
- URL trả về: `{MEDIA_PUBLIC_BASE_URL}/store/products/ten-file.jpg`. Storefront phải build với
  `NEXT_PUBLIC_MEDIA_BASE_URL` cùng giá trị.
- File được nhận dạng theo nội dung (JPEG/PNG/WebP/GIF), đuôi file đặt theo loại thật.
- Upload bị từ chối (503) khi đĩa còn ít hơn `MEDIA_MIN_FREE_BYTES` (mặc định 1 GB).
- **Sao lưu:** ảnh chỉ có một bản trên máy chủ. Sao lưu thư mục/volume ảnh định kỳ.

Giỏ hàng vẫn xử lý **phía client** (Zustand + localStorage). API cung cấp dữ liệu sản phẩm đồng bộ.

### Trang quản trị (`cms/`)

Trang tĩnh (HTML + JS thuần, không cần build) do chính API phục vụ tại `/cms`:
dev là http://localhost:8888/cms/, production là `https://api.<tên-miền>/cms/`.

- Đăng nhập bằng `ADMIN_API_KEY`; khoá được gửi kèm mọi request qua header `x-admin-key`.
- Sản phẩm: thêm, sửa, xoá, upload và sắp xếp ảnh (ảnh lớn được thu nhỏ về cạnh dài 2000px trên trình duyệt), lọc sản phẩm thiếu ảnh.
- Danh mục: thêm, sửa, xoá, đổi ảnh. Đơn hàng: xem chi tiết, đổi trạng thái thanh toán và giao hàng.
- Voucher: thêm, sửa, tắt/bật, xoá (danh sách đầy đủ lấy từ `GET /api/admin/vouchers`; `GET /api/vouchers` chỉ trả mã công khai còn hiệu lực).
- Bảng size: thêm, sửa, xoá, đặt bảng mặc định, gắn theo danh mục.
