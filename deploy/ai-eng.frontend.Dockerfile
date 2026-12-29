ARG CORE_TAG=latest

FROM quay.io/org-pulse/org-pulse-core-frontend-builder:${CORE_TAG} AS build

# Copy scripts early since postinstall hook needs it
COPY scripts/ ./scripts/

COPY package.json package-lock.json ./
RUN npm ci

# Install AI Eng-specific frontend dependencies (core deps already present)
RUN npm install --no-save mermaid @dagrejs/dagre @vue-flow/core @vue-flow/background @vue-flow/controls @vue-flow/minimap

# Consumer-owned index.html (stamp removed, must not come from core)
COPY index.html ./

COPY platform/ ./platform/

# Add all non-core modules (core builder already has team-tracker)
COPY modules/ ./modules/

COPY public/ ./public/

# Replace /src directory with @org-pulse/core/src for Vite resolution
RUN rm -rf ./src && cp -r ./node_modules/@org-pulse/core/src ./src

RUN npm run build && \
    VITE_FEDERATION_BUILD=true npm run build -- --outDir dist-federation

FROM quay.io/org-pulse/org-pulse-core-frontend-runtime:${CORE_TAG}

COPY --from=build /app/dist /usr/share/nginx/html
COPY --from=build /app/dist-federation /usr/share/nginx/federation
