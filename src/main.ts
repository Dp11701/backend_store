import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { join } from 'path';
import { AppModule } from './app.module';
import { MEDIA_ROUTE, resolveMediaDir } from './uploads/media-storage';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  app.enableCors({ origin: true, credentials: true });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
    })
  );
  app.setGlobalPrefix('api');

  // Ảnh đã upload. Production: Caddy đọc thẳng thư mục này; route ở đây dùng cho dev và dự phòng.
  app.useStaticAssets(resolveMediaDir(), {
    prefix: `${MEDIA_ROUTE}/`,
    index: false,
    dotfiles: 'ignore',
    maxAge: '365d',
    immutable: true,
    setHeaders: (res) => res.setHeader('X-Content-Type-Options', 'nosniff'),
  });

  // Trang quản trị (thư mục cms/, HTML + JS thuần). Trang không chứa dữ liệu: mọi thao tác
  // đi qua /api/admin/* và cần header x-admin-key.
  app.useStaticAssets(join(__dirname, '..', 'cms'), {
    prefix: '/cms/',
    setHeaders: (res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      res.setHeader('X-Frame-Options', 'DENY');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; img-src 'self' https: http://localhost:* data: blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
      );
    },
  });

  const port = Number(process.env.PORT ?? 8888);
  await app.listen(port);
  console.log(`API http://localhost:${port}/api (CORS: all origins)`);
}

bootstrap();
