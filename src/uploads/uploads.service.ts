import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'crypto';
import { accessSync, constants, mkdirSync } from 'fs';
import { mkdir, statfs, writeFile } from 'fs/promises';
import { dirname, extname, join, resolve, sep } from 'path';
import {
  MEDIA_KEY_PREFIX,
  MEDIA_ROUTE,
  detectImage,
  resolveMediaDir,
} from './media-storage';

export type UploadFolder = 'products' | 'categories' | 'misc' | 'stylist';

const FOLDERS: UploadFolder[] = ['products', 'categories', 'misc', 'stylist'];
const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;
const DEFAULT_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
/** Ngừng nhận ảnh khi đĩa còn ít hơn mức này, để upload không làm đầy đĩa của máy chủ. */
const DEFAULT_MIN_FREE_BYTES = 1024 * 1024 * 1024;

/**
 * Lưu ảnh trên đĩa của máy chủ (thư mục MEDIA_DIR), không dùng dịch vụ ngoài.
 * File nằm tại `{MEDIA_DIR}/store/{folder}/{tên}` và có URL `{MEDIA_PUBLIC_BASE_URL}/store/{folder}/{tên}`.
 */
@Injectable()
export class UploadsService {
  private readonly logger = new Logger(UploadsService.name);
  private readonly root: string;
  private readonly publicBase: string;
  private readonly maxBytes: number;
  private readonly minFreeBytes: number;
  private readonly allowedMime: Set<string>;
  private readonly configMessage: string | null;

  constructor(private readonly config: ConfigService) {
    this.root = resolveMediaDir(this.config.get<string>('MEDIA_DIR'));
    this.maxBytes = Number(this.config.get('UPLOAD_MAX_BYTES') ?? DEFAULT_MAX_BYTES);
    this.minFreeBytes = Number(
      this.config.get('MEDIA_MIN_FREE_BYTES') ?? DEFAULT_MIN_FREE_BYTES
    );
    const mimeList =
      this.config.get<string>('UPLOAD_ALLOWED_MIME')?.split(',').map((s) => s.trim()) ??
      DEFAULT_MIMES;
    this.allowedMime = new Set(mimeList.filter(Boolean));

    const isProd = this.config.get<string>('NODE_ENV') === 'production';
    const configuredBase = this.config
      .get<string>('MEDIA_PUBLIC_BASE_URL')
      ?.trim()
      .replace(/\/$/, '');
    // Dev: API tự phục vụ thư mục ảnh tại /media (xem main.ts).
    const devBase = `http://localhost:${this.config.get('PORT') ?? 8888}${MEDIA_ROUTE}`;
    this.publicBase = configuredBase || (isProd ? '' : devBase);

    this.configMessage = this.checkConfig();
    if (this.configMessage) {
      this.logger.warn(`Upload ảnh đang tắt: ${this.configMessage}`);
    } else {
      this.logger.log(`Ảnh lưu tại ${this.root}, URL công khai ${this.publicBase}`);
    }
  }

  private checkConfig(): string | null {
    if (!this.publicBase) {
      return 'Thiếu MEDIA_PUBLIC_BASE_URL (vd. https://www.ten-mien.vn/media)';
    }
    try {
      mkdirSync(this.root, { recursive: true });
      accessSync(this.root, constants.W_OK);
    } catch {
      return `Không ghi được vào thư mục ảnh ${this.root} (kiểm tra MEDIA_DIR và quyền ghi)`;
    }
    return null;
  }

  isConfigured(): boolean {
    return this.configMessage === null;
  }

  getStatus(): { configured: boolean; message: string; publicBaseUrl?: string } {
    if (this.configMessage) {
      return { configured: false, message: this.configMessage };
    }
    return {
      configured: true,
      message: 'Upload ảnh sẵn sàng (lưu trên máy chủ)',
      publicBaseUrl: this.publicBase,
    };
  }

  getPublicBaseUrl(): string {
    return this.publicBase;
  }

  async upload(
    file: Express.Multer.File,
    folder: UploadFolder
  ): Promise<{ url: string; key: string }> {
    if (this.configMessage) {
      throw new ServiceUnavailableException(`Upload ảnh chưa cấu hình. ${this.configMessage}`);
    }
    if (!file?.buffer?.length) {
      throw new BadRequestException('Không có file');
    }
    if (file.buffer.length > this.maxBytes) {
      throw new BadRequestException(
        `File quá lớn (tối đa ${Math.round(this.maxBytes / 1024 / 1024)}MB)`
      );
    }
    const detected = detectImage(file.buffer);
    if (!detected) {
      throw new BadRequestException('File không phải ảnh JPEG, PNG, WebP hoặc GIF');
    }
    if (!this.allowedMime.has(detected.mime)) {
      throw new BadRequestException(`Định dạng không hỗ trợ: ${detected.mime}`);
    }

    const safeFolder = FOLDERS.includes(folder) ? folder : 'misc';
    const name = `${Date.now()}-${randomBytes(4).toString('hex')}-${safeBasename(file.originalname)}${detected.ext}`;
    const key = `${MEDIA_KEY_PREFIX}/${safeFolder}/${name}`;
    const target = resolve(this.root, key);
    if (!target.startsWith(join(this.root, MEDIA_KEY_PREFIX) + sep)) {
      throw new BadRequestException('Tên file không hợp lệ');
    }

    try {
      await mkdir(dirname(target), { recursive: true });
      await this.assertFreeSpace(file.buffer.length);
      await writeFile(target, file.buffer, { flag: 'wx', mode: 0o644 });
    } catch (err) {
      if (err instanceof ServiceUnavailableException) throw err;
      this.logger.error(`Ghi ảnh thất bại (${key}): ${err instanceof Error ? err.message : err}`);
      throw new ServiceUnavailableException('Không lưu được ảnh trên máy chủ');
    }

    return { key, url: `${this.publicBase}/${key}` };
  }

  async uploadBuffer(
    buffer: Buffer,
    mime: string,
    folder: UploadFolder,
    originalName = 'generated.png',
  ): Promise<{ url: string; key: string }> {
    return this.upload(
      {
        buffer,
        size: buffer.length,
        mimetype: mime,
        originalname: originalName,
      } as Express.Multer.File,
      folder,
    );
  }

  private async assertFreeSpace(incoming: number): Promise<void> {
    if (this.minFreeBytes <= 0) return;
    const fsStat = await statfs(this.root);
    const free = Number(fsStat.bavail) * Number(fsStat.bsize);
    if (free - incoming < this.minFreeBytes) {
      this.logger.error(
        `Từ chối upload: đĩa chỉ còn ${Math.round(free / 1024 / 1024)} MB trống`
      );
      throw new ServiceUnavailableException('Máy chủ sắp hết dung lượng lưu ảnh');
    }
  }
}

/** Tên file gốc → phần tên an toàn (không dấu, không ký tự lạ, không đuôi). */
function safeBasename(original: string): string {
  const name = decodeMultipartName(original ?? '');
  const base = name
    .replace(extname(name), '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^a-zA-Z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return base || 'image';
}

/** multer đọc tên file theo latin1; tên tiếng Việt (UTF-8) phải giải mã lại mới bỏ dấu đúng. */
function decodeMultipartName(name: string): string {
  if (!/[\u0080-\u00ff]/.test(name) || /[^\u0000-\u00ff]/.test(name)) return name;
  const decoded = Buffer.from(name, 'latin1').toString('utf8');
  return decoded.includes('\ufffd') ? name : decoded;
}
