FROM node:22-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY --chown=node:node . .
RUN mkdir /app/data && chown node:node /app/data
USER node
ENV RELAY_HOST=0.0.0.0
EXPOSE 4173
VOLUME ["/app/data"]
HEALTHCHECK --interval=30s CMD node -e "fetch('http://127.0.0.1:4173/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["npm","start"]
