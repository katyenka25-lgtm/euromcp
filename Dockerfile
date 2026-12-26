FROM node:20-alpine

WORKDIR /app

COPY apify/server.mjs ./apify/server.mjs

ENV PORT=8080
EXPOSE 8080

CMD ["node", "apify/server.mjs"]
