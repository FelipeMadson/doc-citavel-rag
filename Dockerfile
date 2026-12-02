# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=7860 \
    HOSTNAME=0.0.0.0 \
    EMBEDDING_MODEL=Xenova/paraphrase-multilingual-MiniLM-L12-v2

WORKDIR /app
RUN chown node:node /app

COPY --chown=node:node package.json package-lock.json ./
USER node
RUN npm ci

COPY --chown=node:node . .

# Compila o Next.js e pré-baixa o modelo quantizado (q8) de embeddings para evitar cold start
RUN npm run build \
    && mkdir -p /app/.cache/models \
    && node -e "import('@huggingface/transformers').then(async ({ pipeline, env }) => { env.cacheDir = '/app/.cache/models'; await pipeline('feature-extraction', process.env.EMBEDDING_MODEL, { dtype: 'q8' }); })"

EXPOSE 7860

CMD ["sh", "-c", "npx next start -H 0.0.0.0 -p ${PORT:-7860}"]
