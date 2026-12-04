ARG NODE_VERSION=26.14.0
FROM node:${NODE_VERSION}-bookworm AS develop

WORKDIR /usr/src/app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

EXPOSE 3020

CMD ["npm", "run", "start:dev"]

FROM node:${NODE_VERSION}-alpine AS production

WORKDIR /usr/src/app

COPY package*.json ./
RUN npm ci --omit=dev

COPY --from=develop /usr/src/app/dist ./dist
ENV NODE_ENV=production

EXPOSE 3020

CMD ["node", "dist/main"]
