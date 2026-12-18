FROM node:22-alpine

RUN apk add --no-cache ffmpeg python3 py3-pip py3-pillow libmediainfo && \
    pip3 install --no-cache-dir --break-system-packages edge-tts pycapcut

WORKDIR /app

COPY package*.json ./
RUN npm install --omit=dev

COPY client/package*.json ./client/
RUN npm --prefix client install

COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV PORT=3456
ENV DATA_DIR=/app/data

EXPOSE 3456

VOLUME ["/app/data"]

CMD ["node", "server/index.js"]
