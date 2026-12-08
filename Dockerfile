FROM node:24-slim

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci --omit=dev || npm install --omit=dev

COPY server ./server
COPY public ./public
COPY scripts ./scripts
COPY widgets ./widgets

RUN mkdir -p /app/data/uploads

ENV NODE_ENV=production
ENV PORT=3080
ENV DATA_DIR=/app/data

VOLUME ["/app/data"]
EXPOSE 3080

CMD ["node", "--no-warnings", "server/index.mjs"]
