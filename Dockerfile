# Node 24 (node:sqlite 내장) 기반 이미지
FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
# 의존성 먼저 복사 → 소스만 바뀌면 npm 설치 단계는 캐시 재사용
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY public ./public
COPY scripts ./scripts
# DB 파일은 컨테이너 밖 볼륨(/app/data)에 저장 → 컨테이너를 다시 만들어도 데이터 유지
ENV DB_PATH=/app/data/app.sqlite
RUN mkdir -p /app/data && chown node:node /app/data
VOLUME ["/app/data"]
EXPOSE 3000
USER node
CMD ["node", "src/server.js"]
