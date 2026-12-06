# JARVIS in the cloud: the bridge serves the dashboard, the HUD and the agent
# from one process. Deploy anywhere that runs a container (Render, Railway,
# Fly.io, a VPS). See "Run it in the cloud" in the README.
FROM node:22-slim

# git: the vault syncs with GitHub. ca-certificates: outbound HTTPS.
RUN apt-get update \
  && apt-get install -y --no-install-recommends git ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci --no-audit --no-fund

COPY . .
RUN npx vite build && npm prune --omit=dev

# Persistent state lives under /data — mount a disk there so the vault clone
# and the agent's workspace survive a redeploy.
RUN mkdir -p /data && chown -R node:node /data /app
USER node
ENV HOME=/data \
    NODE_ENV=production \
    JARVIS_BRIDGE_HOST=0.0.0.0 \
    JARVIS_WORKSPACE=/data/workspace \
    JARVIS_VAULT=/data/vault \
    JARVIS_DISABLE=browser,camera

EXPOSE 8787
CMD ["node", "bridge/server.mjs"]
