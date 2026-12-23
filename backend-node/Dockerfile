# DeepGuard API gateway (Node.js 22).
# Base: Microsoft's Playwright image (Ubuntu) — it already has every system library headless Chrome needs,
# so Puppeteer's own Chrome (downloaded by `npm ci`) can render the PDF forensic reports.
FROM mcr.microsoft.com/playwright:v1.49.1-noble

ENV NODE_ENV=production \
    PORT=4000 \
    PUPPETEER_CACHE_DIR=/home/pwuser/.cache/puppeteer

WORKDIR /home/pwuser/app
RUN chown pwuser:pwuser /home/pwuser/app
USER pwuser

COPY --chown=pwuser:pwuser package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --chown=pwuser:pwuser src ./src
COPY --chown=pwuser:pwuser scripts ./scripts
RUN mkdir -p uploads reports backups

EXPOSE 4000
HEALTHCHECK --interval=20s --timeout=5s --start-period=30s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:4000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--max-old-space-size=4096", "src/server.js"]
