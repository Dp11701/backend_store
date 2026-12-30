import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import type { Request } from 'express';
import { Observable, tap } from 'rxjs';
import { StorefrontRevalidateService } from './storefront-revalidate.service';

/**
 * The routes that change what the storefront shows. Orders and uploads are left out
 * on purpose: they do not change any page, and rebuilding the whole storefront for
 * each of them would waste the server's single core.
 */
const CATALOG_WRITE_PATH =
  /^\/api\/(admin\/(products|categories|vouchers|size-charts)|seed)(\/|$)/;

/**
 * After a successful catalog write through the admin or seed routes, asks the storefront to
 * rebuild its cached pages. Reads and failed requests are ignored.
 */
@Injectable()
export class StorefrontRevalidateInterceptor implements NestInterceptor {
  constructor(private readonly storefront: StorefrontRevalidateService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest<Request>();
    const path = (req.originalUrl ?? req.url ?? '').split('?')[0];
    const isWrite = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    if (!isWrite || !CATALOG_WRITE_PATH.test(path)) return next.handle();
    return next.handle().pipe(tap(() => this.storefront.notify()));
  }
}
