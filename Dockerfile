# Etapa 1: Construcción del frontend
FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
# Solo valores públicos en el build: la API key de Gemini NUNCA se pasa aquí
# (todo lo que entra al build queda visible en el JS del navegador).
ARG GOOGLE_CLIENT_ID
ENV GOOGLE_CLIENT_ID=$GOOGLE_CLIENT_ID
RUN npm run build

# Etapa 2: Servidor Node (SPA + login verificado + proxy a Gemini)
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
# FFmpeg para el compresor de video (server/index.mjs)
RUN apk add --no-cache ffmpeg
COPY --from=build /app/dist /app/dist
COPY server /app/server
USER node
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${PORT:-80}/health || exit 1
CMD ["node", "/app/server/index.mjs"]
