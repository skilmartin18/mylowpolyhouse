FROM node:22-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY viewer ./viewer
COPY shared ./shared
COPY examples ./examples
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
COPY --from=builder /app/package.json ./
COPY server ./server
COPY --from=builder /app/shared ./shared
COPY --from=builder /app/viewer/dist ./viewer/dist
COPY homeassistant/house-model-bridge-card.js ./homeassistant/house-model-bridge-card.js
VOLUME ["/app/data"]
EXPOSE 3000
CMD ["node", "server/index.js"]
