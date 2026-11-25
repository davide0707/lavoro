FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY public ./public
RUN addgroup -S app && adduser -S app -G app && mkdir -p /data && chown app:app /data
USER app
ENV NODE_ENV=production DB_PATH=/data/turni.sqlite HOST=0.0.0.0 PORT=3000
VOLUME ["/data"]
EXPOSE 3000
CMD ["node", "--no-warnings", "src/server.js"]
