FROM node:20-alpine

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci --omit=dev 2>/dev/null || npm install --omit=dev

COPY src ./src
COPY scripts ./scripts
COPY api ./api

ENV NODE_ENV=production

EXPOSE 3000

CMD ["node", "src/index.js"]
