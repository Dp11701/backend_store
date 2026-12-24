import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, timingSafeEqual } from 'crypto';
import type { Request } from 'express';

export const ADMIN_KEY_HEADER = 'x-admin-key';

/** So sánh không lộ thời gian; băm trước để hai buffer luôn cùng độ dài. */
function safeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

/**
 * Bảo vệ các route quản trị (`/api/admin/*`, `/api/seed*`): request phải kèm header
 * `x-admin-key` khớp với biến môi trường `ADMIN_API_KEY`.
 *
 * Khi chưa đặt `ADMIN_API_KEY`:
 * - production: từ chối mọi request (503), để không lỡ mở route quản trị ra ngoài;
 * - môi trường khác: cho qua và cảnh báo một lần, để dev/CMS local vẫn chạy.
 */
@Injectable()
export class AdminKeyGuard implements CanActivate {
  private readonly logger = new Logger(AdminKeyGuard.name);
  private warnedOpen = false;

  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const expected = this.config.get<string>('ADMIN_API_KEY')?.trim();

    if (!expected) {
      if (process.env.NODE_ENV === 'production') {
        throw new ServiceUnavailableException('ADMIN_API_KEY chưa được cấu hình trên máy chủ');
      }
      if (!this.warnedOpen) {
        this.warnedOpen = true;
        this.logger.warn(
          'ADMIN_API_KEY chưa đặt: các route admin/seed đang KHÔNG được bảo vệ (chỉ chấp nhận khi dev).',
        );
      }
      return true;
    }

    const req = context.switchToHttp().getRequest<Request>();
    const header = req.headers[ADMIN_KEY_HEADER];
    const provided = (Array.isArray(header) ? header[0] : header)?.trim();

    if (!provided || !safeEqual(provided, expected)) {
      throw new UnauthorizedException('Thiếu hoặc sai khoá quản trị (header x-admin-key)');
    }
    return true;
  }
}
