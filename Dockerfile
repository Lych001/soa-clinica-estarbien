# Imagen única del prototipo: cada Deployment de Kubernetes la arranca con la lista de componentes que le toca.
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production SOA_DNS=si SOA_ESCUCHAR=0.0.0.0 SOA_DEMO=no
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY lib ./lib
COPY plataforma ./plataforma
COPY servicios ./servicios
COPY legados ./legados
COPY procesos ./procesos
COPY semillas ./semillas
COPY web ./web
COPY scripts/grupo.js scripts/carga.js ./scripts/
# Sin privilegios: el usuario "node" (uid 1000) solo escribe en /app/datos, que es un volumen
RUN mkdir -p /app/datos && chown node:node /app/datos
USER node
ENTRYPOINT ["node", "scripts/grupo.js"]
