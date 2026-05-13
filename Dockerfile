# syntax=docker/dockerfile:1.6

# builder
FROM node:20-alpine3.21 AS builder
WORKDIR /app

RUN apk add --no-cache python3 make g++

COPY package*.json ./
RUN npm ci --no-audit --no-fund

COPY tsconfig*.json nest-cli.json ./
COPY src ./src

RUN npm run build

# prod-deps
FROM node:20-alpine3.21 AS prod-deps
WORKDIR /app
RUN apk add --no-cache python3 make g++

COPY package*.json ./
RUN npm ci --omit=dev --omit=optional --no-audit --no-fund \
    && npm cache clean --force \
    && rm -rf node_modules/typescript node_modules/ts-node node_modules/@types \
    && find node_modules -name "*.md" -delete \
    && find node_modules -name "*.markdown" -delete \
    && find node_modules -name "*.ts" -not -name "*.d.ts" -delete \
    && find node_modules -name "test" -type d -prune -exec rm -rf {} + \
    && find node_modules -name "tests" -type d -prune -exec rm -rf {} + \
    && find node_modules -name "docs" -type d -prune -exec rm -rf {} + \
    && find node_modules -name "examples" -type d -prune -exec rm -rf {} + \
    && find node_modules -name ".github" -type d -prune -exec rm -rf {} +

# ---------- runtime ----------
FROM node:20-alpine3.21 AS runtime
WORKDIR /app

ENV NODE_ENV=production

COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=builder   --chown=node:node /app/dist ./dist
COPY --chown=node:node package.json ./package.json

USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:3000/api/health/live || exit 1

CMD ["node", "dist/main.js"]
