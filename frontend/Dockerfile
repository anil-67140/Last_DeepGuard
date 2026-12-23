# DeepGuard web app: built with Vite, served by nginx.
# VITE_* values are compiled into the bundle (they are public: URL + anon key). Pass them as build args,
# or keep them in frontend/.env (read by Vite during the build).
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_ANON_KEY
ARG VITE_API_URL
ARG VITE_SOCKET_URL
# empty build args must not override values from frontend/.env
RUN for v in VITE_SUPABASE_URL VITE_SUPABASE_ANON_KEY VITE_API_URL VITE_SOCKET_URL; do \
      eval "val=\$$v"; [ -z "$val" ] && unset $v; done; \
    npm run build

FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
