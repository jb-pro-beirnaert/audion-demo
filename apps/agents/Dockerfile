# Production image of the agents (Mastra server, compose.prod.yaml): `mastra build` output,
# ffmpeg for the counter-ad spots. espeak-ng is not installed: Google TTS only online.
FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM node:24-bookworm-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production PORT=8080 MASTRA_HOST=0.0.0.0
COPY --from=build /app/.mastra/output ./
EXPOSE 8080
CMD ["node", "index.mjs"]
