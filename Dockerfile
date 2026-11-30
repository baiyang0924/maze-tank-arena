FROM node:24.21.0-alpine
WORKDIR /arena
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts && mkdir data && chown node:node data
COPY --chown=node:node engine ./engine
COPY --chown=node:node server ./server
COPY --chown=node:node web ./web
ENV PORT=8787 HOST=0.0.0.0 ARENA_DATA=/arena/data ARENA_PUBLIC=1
USER node
EXPOSE 8787
CMD ["node","server/main.mjs"]
