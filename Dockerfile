# syntax=docker/dockerfile:1

FROM node:20-alpine AS builder

WORKDIR /app

RUN corepack enable && corepack prepare pnpm@10.11.0 --activate

COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

COPY tsconfig.json nest-cli.json ./
COPY src ./src
RUN pnpm build

FROM node:20-alpine AS production

WORKDIR /app

RUN corepack enable && corepack prepare pnpm@10.11.0 --activate

ENV NODE_ENV=production
ENV PORT=8888

COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile --prod

COPY --from=builder /app/dist ./dist
# Trang quản trị tĩnh, API phục vụ tại /cms
COPY cms ./cms

# Thư mục ảnh upload. Gắn volume vào đây; volume mới sẽ nhận sẵn quyền của user app.
ENV MEDIA_DIR=/data/media
RUN addgroup -S app && adduser -S app -G app \
  && mkdir -p /data/media && chown app:app /data/media
VOLUME /data/media
USER app

EXPOSE 8888

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8888)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist/main.js"]
