import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { MongooseModule } from '@nestjs/mongoose';
import { Product, ProductSchema } from '../products/schemas/product.schema';
import { StorefrontRevalidateInterceptor } from './storefront-revalidate.interceptor';
import { StorefrontRevalidateService } from './storefront-revalidate.service';

@Module({
  imports: [MongooseModule.forFeature([{ name: Product.name, schema: ProductSchema }])],
  providers: [
    StorefrontRevalidateService,
    { provide: APP_INTERCEPTOR, useClass: StorefrontRevalidateInterceptor },
  ],
})
export class StorefrontModule {}
