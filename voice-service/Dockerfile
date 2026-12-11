# WABEK voice & video service — Railway (or any container host). Not deployed by CI.
# Ubuntu 24.04: ffmpeg 6.1 built with libharfbuzz + libfribidi (Arabic shaping in drawtext)
# and the Noto fonts used for overlays.
FROM ubuntu:24.04
ENV DEBIAN_FRONTEND=noninteractive NODE_ENV=production
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl gnupg ffmpeg fonts-noto-core fonts-dejavu-core \
 && curl -fsSL https://deb.nodesource.com/setup_20.x | bash - \
 && apt-get install -y --no-install-recommends nodejs \
 && apt-get purge -y gnupg && apt-get autoremove -y && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --omit=dev --no-audit --no-fund
COPY src ./src
RUN useradd --system --home /app voice && chown -R voice /app
USER voice
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD curl -fs http://localhost:${PORT:-8080}/health || exit 1
CMD ["node", "src/server.mjs"]
