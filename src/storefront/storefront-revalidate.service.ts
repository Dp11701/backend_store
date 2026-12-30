import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Product, ProductDocument } from '../products/schemas/product.schema';

/** Longest delay a Node timer accepts. */
const MAX_TIMEOUT_MS = 2 ** 31 - 1;
/** Several writes in a row (a bulk import, a form that saves twice) become one call. */
const DEBOUNCE_MS = 400;

/**
 * The storefront serves its catalog pages from cache. This tells it to rebuild them:
 *   - after every change made through the admin or seed routes, and
 *   - at the moment a scheduled sale starts or ends, since prices change then
 *     without anyone writing to the database.
 *
 * Configured with WEB_REVALIDATE_URL (the storefront's private address) and
 * REVALIDATE_SECRET. With either missing this does nothing, and the storefront still
 * refreshes on its own within a minute.
 */
@Injectable()
export class StorefrontRevalidateService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(StorefrontRevalidateService.name);
  private readonly url: string;
  private readonly secret: string;
  private debounce: NodeJS.Timeout | null = null;
  private boundary: NodeJS.Timeout | null = null;
  /** Bumped on every (re)schedule so an older, slower lookup cannot set a second timer. */
  private scheduleRun = 0;

  constructor(
    config: ConfigService,
    @InjectModel(Product.name) private readonly productModel: Model<ProductDocument>,
  ) {
    this.url = config.get<string>('WEB_REVALIDATE_URL')?.trim() ?? '';
    this.secret = config.get<string>('REVALIDATE_SECRET')?.trim() ?? '';
  }

  private get enabled() {
    return this.url !== '' && this.secret !== '';
  }

  onModuleInit() {
    if (!this.enabled) {
      this.logger.log('Storefront revalidation is off (WEB_REVALIDATE_URL / REVALIDATE_SECRET not set)');
      return;
    }
    void this.scheduleNextSaleBoundary();
  }

  onModuleDestroy() {
    if (this.debounce) clearTimeout(this.debounce);
    if (this.boundary) clearTimeout(this.boundary);
  }

  /** Ask the storefront to rebuild its cached pages. Never throws, never blocks the caller. */
  notify() {
    if (!this.enabled) return;
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = setTimeout(() => {
      this.debounce = null;
      void this.send();
      // A write may have added, moved or removed a sale window.
      void this.scheduleNextSaleBoundary();
    }, DEBOUNCE_MS);
    this.debounce.unref();
  }

  private async send() {
    try {
      const res = await fetch(this.url, {
        method: 'POST',
        headers: { 'x-revalidate-secret': this.secret },
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) this.logger.warn(`Storefront revalidation answered ${res.status}`);
    } catch (err) {
      // The storefront may be restarting; it refreshes by itself within a minute anyway.
      this.logger.warn(`Storefront revalidation failed: ${(err as Error).message}`);
    }
  }

  /** Sets one timer for the nearest future saleStartsAt / saleEndsAt of any product. */
  private async scheduleNextSaleBoundary() {
    const run = ++this.scheduleRun;
    if (this.boundary) {
      clearTimeout(this.boundary);
      this.boundary = null;
    }
    try {
      const now = new Date();
      const docs = await this.productModel
        .find({
          isSale: true,
          $or: [{ saleStartsAt: { $gt: now } }, { saleEndsAt: { $gt: now } }],
        })
        .select('saleStartsAt saleEndsAt')
        .lean();
      if (run !== this.scheduleRun) return;
      const nowMs = now.getTime();
      const times = docs
        .flatMap((d) => [d.saleStartsAt, d.saleEndsAt])
        .map((t) => (t ? new Date(t).getTime() : NaN))
        .filter((t) => Number.isFinite(t) && t > nowMs);
      if (times.length === 0) return;
      // One second late on purpose: the storefront must ask after the boundary has passed.
      const delay = Math.min(Math.min(...times) - nowMs + 1000, MAX_TIMEOUT_MS);
      this.boundary = setTimeout(() => {
        this.boundary = null;
        void this.send();
        void this.scheduleNextSaleBoundary();
      }, delay);
      this.boundary.unref();
    } catch (err) {
      this.logger.warn(`Could not schedule the next sale boundary: ${(err as Error).message}`);
    }
  }
}
