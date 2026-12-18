FROM node:22-bookworm-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/backend/package.json apps/backend/
COPY apps/frontend/package.json apps/frontend/
RUN npm ci --include=optional --no-audit --no-fund
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1 STREAMSPHERE_API_ORIGIN=http://api:5218
RUN npm run db:generate && npm run build && rm -rf apps/frontend/.next/cache

FROM node:22-bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates python3 python3-venv ffmpeg && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY services/media-engine/requirements.txt services/media-engine/constraints.txt /app/services/media-engine/
RUN python3 -m venv /opt/media-venv && /opt/media-venv/bin/pip install --no-cache-dir -r /app/services/media-engine/requirements.txt
COPY --from=build --chown=node:node /app /app
RUN mkdir -p /app/.local/media && chown -R node:node /app/.local
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 MEDIA_PYTHON=/opt/media-venv/bin/python PYTHONDONTWRITEBYTECODE=1
USER node
CMD ["node", "apps/backend/dist/server.js"]
