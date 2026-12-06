FROM node:24-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

# P5 — runtime não-root: nginxinc/nginx-unprivileged roda como usuário nginx (uid 101)
# e escuta na porta 8080 (portas < 1024 exigiriam privilégios).
FROM nginxinc/nginx-unprivileged
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 8080
