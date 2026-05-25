FROM oven/bun:1-alpine

WORKDIR /app

# Install dependencies first (layer cache)
COPY package.json ./
RUN bun install

# Copy source
COPY . .

EXPOSE 3000

CMD ["bun", "run", "dev"]
