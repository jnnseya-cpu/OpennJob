# The JNN-R candidate web UI (static) served by Caddy, which also proxies /jnn-api/* to the JNN-R
# API so the browser talks to one origin (no CORS). Build from the repository root:
#   docker build -f deploy/jnn-web.Dockerfile -t jnn-web .
FROM caddy:2-alpine
COPY apps/jnn-web/public /srv
COPY deploy/jnn.Caddyfile /etc/caddy/Caddyfile
# Where the browser finds the JNN-R API: same origin, under /jnn-api (Caddy proxies it).
ENV JNN_WEB_API_BASE=/jnn-api
CMD ["sh", "-c", "printf '{\"apiBase\":\"%s\"}' \"$JNN_WEB_API_BASE\" > /srv/jnn-config.json && exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile"]
