FROM oven/bun:1.4.2 AS deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --ignore-scripts --frozen-lockfile --production
FROM node@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --chmod=0444 inbox.mjs server.mjs ./
USER node
CMD ["node","server.mjs"]
