FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl && rm -rf /var/lib/apt/lists/*
WORKDIR /app/marketplaces/apify
COPY --chown=node:node marketplaces/apify/package*.json ./
RUN npm ci --omit=dev --ignore-scripts && install -d -o node -g node /app/marketplaces/apify/storage
COPY --chown=node:node scripts /app/scripts
COPY --chown=node:node config /app/config
COPY --chown=node:node marketplaces/apify/*.mjs ./
ENV STANDALONE_EXPORT=1
USER node
WORKDIR /app
CMD ["node", "marketplaces/apify/entrypoint.mjs"]
