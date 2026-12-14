# Tengvori Inspector browser worker. Runs as the unprivileged pwuser of the official Playwright image; started with a
# read-only root, no capabilities, memory/CPU/pid limits, on the dedicated tvinsp network (see install-remote.sh).
FROM mcr.microsoft.com/playwright:v1.65.1-noble
WORKDIR /app
COPY --chown=root:root app/ /app/
USER pwuser
ENV NODE_ENV=production
CMD ["node", "/app/node_modules/@tengvori/worker/dist/main.js"]
