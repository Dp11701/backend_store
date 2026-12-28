import { isAbsolute, resolve } from 'path';

/** Đường dẫn công khai mà API (dev) và Caddy (production) phục vụ thư mục ảnh. */
export const MEDIA_ROUTE = '/media';

/** Mọi key ảnh bắt đầu bằng tiền tố này — storefront dựa vào đó để nhận ra ảnh của cửa hàng. */
export const MEDIA_KEY_PREFIX = 'store';

/** Thư mục gốc chứa ảnh trên đĩa. Trong container: /data/media (volume). */
export function resolveMediaDir(raw = process.env.MEDIA_DIR): string {
  const dir = raw?.trim() || 'media';
  return isAbsolute(dir) ? dir : resolve(process.cwd(), dir);
}

export type DetectedImage = { mime: string; ext: string };

/**
 * Nhận dạng ảnh theo byte đầu file, không tin `mimetype` do client gửi:
 * đuôi file lưu xuống đĩa luôn khớp nội dung thật.
 */
export function detectImage(buf: Buffer): DetectedImage | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mime: 'image/jpeg', ext: '.jpg' };
  }
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { mime: 'image/png', ext: '.png' };
  }
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') {
    return { mime: 'image/webp', ext: '.webp' };
  }
  const head = buf.toString('latin1', 0, 6);
  if (head === 'GIF87a' || head === 'GIF89a') {
    return { mime: 'image/gif', ext: '.gif' };
  }
  return null;
}
