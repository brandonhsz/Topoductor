FROM node:24.22.2-alpine@sha256:8a32c8cf649a49915a66e81e7a609223c708d0adabf288ee3f4077d765542f85 AS build
WORKDIR /app
ENV PATH="/opt/pnpm/node_modules/.bin:$PATH"
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY patches patches
RUN npm install --prefix /opt/pnpm --ignore-scripts --no-audit --no-fund "$(node -p 'require("./package.json").packageManager.split("+")[0]')" \
  && npm audit signatures --prefix /opt/pnpm
COPY apps/database-standby/package.json apps/database-standby/package.json
RUN pnpm install --frozen-lockfile --filter @topo-cloud/database-standby
COPY apps/database-standby apps/database-standby
RUN pnpm --filter @topo-cloud/database-standby build \
  && rm -rf node_modules apps/database-standby/node_modules \
  && pnpm install --prod --frozen-lockfile --filter @topo-cloud/database-standby

FROM node:24.22.2-alpine@sha256:8a32c8cf649a49915a66e81e7a609223c708d0adabf288ee3f4077d765542f85 AS runtime
ENV NODE_ENV=production
ENV PORT=8080
ENV DATA_DIR=/data
WORKDIR /app
# Pull Alpine security fixes published after the base image was built.
RUN apk upgrade --no-cache && rm -rf /usr/local/lib/node_modules /opt/yarn-*
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/apps/database-standby apps/database-standby
# Fly mounts the volume owned by root, so this runs as root inside its own VM.
EXPOSE 8080
CMD ["node", "apps/database-standby/dist/index.js"]
