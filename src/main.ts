import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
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

  const port = Number(process.env.PORT ?? 8888);
  await app.listen(port);
  console.log(`API http://localhost:${port}/api (CORS: all origins)`);
}

bootstrap();
