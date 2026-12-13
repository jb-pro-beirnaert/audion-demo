# Production image of the front end (compose.prod.yaml): static build served by nginx, which
# proxies /api to core-api (CORE_API_URL), SSE included. Optional Basic Auth:
# BASIC_AUTH_USER and BASIC_AUTH_PASSWORD (deploy/15-basic-auth.sh).
FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM nginx:1.27-alpine
COPY deploy/default.conf.template /etc/nginx/templates/default.conf.template
COPY --chmod=755 deploy/15-basic-auth.sh /docker-entrypoint.d/15-basic-auth.sh
COPY --from=build /app/dist /usr/share/nginx/html
ENV PORT=8080
EXPOSE 8080
