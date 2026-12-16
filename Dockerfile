FROM node:26-slim
WORKDIR /app
# NODE_ENV não é definido aqui de propósito: só o docker-compose.yml define development.
# Uma imagem implantada sem NODE_ENV recusa o JWT_SECRET de dev (falha fechada).

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json vitest.config.ts ./
COPY scripts ./scripts
COPY db ./db
COPY src ./src
COPY test ./test
# Só para os testes do servidor MCP de desenvolvimento rodarem no contêiner.
COPY tools/mcp-receitas ./tools/mcp-receitas

RUN chown -R node:node /app
USER node
EXPOSE 3000

# migrate e seed rodam como zeleno_admin; o servidor, como zeleno_app.
CMD ["sh", "-c", "npm run migrate && npm run seed && node src/server.ts"]
