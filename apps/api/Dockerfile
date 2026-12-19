# syntax=docker/dockerfile:1
# Build context is the repository root (see docker-compose.yml).
FROM node:22-alpine AS build
RUN apk add --no-cache openssl python3 make g++
WORKDIR /repo
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm ci --workspace @aurevia/api --include-workspace-root --no-audit --no-fund
COPY apps/api apps/api
RUN npm run prisma:generate -w @aurevia/api && npm run build -w @aurevia/api \
    && mkdir -p apps/api/node_modules

FROM node:22-alpine AS runtime
RUN apk add --no-cache openssl && addgroup -S aurevia && adduser -S aurevia -G aurevia
ENV NODE_ENV=production PORT=4000
WORKDIR /repo
# node_modules is copied from the build stage because it contains the Prisma CLI
# used by `prisma migrate deploy` on startup and the generated Prisma client.
COPY --from=build /repo/package.json /repo/package-lock.json ./
COPY --from=build /repo/node_modules ./node_modules
COPY --from=build /repo/apps/api/package.json ./apps/api/package.json
COPY --from=build /repo/apps/api/node_modules ./apps/api/node_modules
COPY --from=build /repo/apps/api/dist ./apps/api/dist
COPY --from=build /repo/apps/api/prisma ./apps/api/prisma
USER aurevia
WORKDIR /repo/apps/api
EXPOSE 4000
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/main.js"]
