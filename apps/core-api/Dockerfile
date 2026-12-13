# Production image of core-api (compose.prod.yaml). The same image runs the API
# (node dist/main.js) and the BullMQ worker (node dist/worker.js).
FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npx prisma generate && npx nest build

FROM node:24-bookworm-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg libchromaprint-tools openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm install --no-save prisma@7.10.1
COPY --from=build /app/dist ./dist
COPY --from=build /app/src/generated ./src/generated
COPY prisma ./prisma
COPY prisma7.config.ts ./
EXPOSE 8080
ENV PORT=8080
# compose.prod.yaml runs the migrations before starting the API (prisma migrate deploy).
CMD ["node", "dist/main.js"]
