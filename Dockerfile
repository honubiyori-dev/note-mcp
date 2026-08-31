# --- build stage -----------------------------------------------------------
FROM node:20-alpine AS build
WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# --- runtime stage -----------------------------------------------------------
FROM node:20-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json* ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=build /app/dist ./dist

# 秘密情報（.env等）はどのステージでもCOPYしていない。
# NOTE_SESSION_COOKIE は `docker run` 実行時に環境変数として渡すこと。
RUN addgroup -S app && adduser -S app -G app
USER app

ENTRYPOINT ["node", "dist/index.js"]
