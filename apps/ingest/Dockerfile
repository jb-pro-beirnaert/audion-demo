# Ingest (Go) — also runs the one-shot `recordings-import` (command: import).
FROM golang:1.25-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY *.go ./
RUN CGO_ENABLED=0 go build -o /out/ingest .

FROM debian:bookworm-slim
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
  && rm -rf /var/lib/apt/lists/*
COPY --from=build /out/ingest /usr/local/bin/ingest
EXPOSE 8080
ENTRYPOINT ["ingest"]
CMD ["serve"]
