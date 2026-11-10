FROM node:22-bookworm-slim@sha256:5ec23b7c622b00547753bc6ffd78085dd868a68aeb41c8e0a1418f033e13d96d AS package
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
ARG SOURCE_REVISION
ENV SOURCE_REVISION=$SOURCE_REVISION
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build && node scripts/package-vm.mjs /artifacts

FROM scratch AS artifacts
COPY --from=package /artifacts/ /
