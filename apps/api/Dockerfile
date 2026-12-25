# Build from the repository root: docker build -f apps/api/Dockerfile .
FROM node:22-alpine AS build
WORKDIR /app
COPY apps/api/package.json apps/api/package-lock.json ./
RUN npm ci
COPY apps/api/tsconfig.json apps/api/bundle.mjs ./
COPY apps/api/src ./src
RUN npm run build && npm run bundle

# Only the Node program and the two libraries it needs: npm, yarn and the headers stay out of the image.
FROM alpine:3.22
COPY --from=build /usr/local/bin/node /usr/local/bin/node
COPY --from=build /usr/lib/libstdc++.so.6 /usr/lib/libgcc_s.so.1 /usr/lib/
WORKDIR /app
ENV NODE_ENV=production MIGRATIONS_DIR=/app/migrations MARKETPLACE_DIR=/app/marketplace
# Node hands memory back sooner with these. The first is the most it may use for data, in MB: raise it
# if an import of a very large project runs out.
ENV NODE_OPTIONS="--max-old-space-size=512 --max-semi-space-size=4"
COPY --from=build /app/dist-app ./dist
COPY apps/api/package.json ./
COPY db/migrations ./migrations
COPY marketplace ./marketplace
USER 1000:1000
EXPOSE 3000
CMD ["node", "dist/main.js"]
