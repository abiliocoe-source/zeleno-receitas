FROM node:26-slim
WORKDIR /app
ENV NODE_ENV=development

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json ./
COPY scripts ./scripts
COPY db ./db
COPY src ./src
COPY test ./test

RUN chown -R node:node /app
USER node
EXPOSE 3000

# migrate e seed rodam como zeleno_admin; o servidor, como zeleno_app.
CMD ["sh", "-c", "npm run migrate && npm run seed && node src/server.ts"]
