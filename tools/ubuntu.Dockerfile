FROM rust:1.99-bookworm AS rust
FROM node:24-bookworm AS node
FROM ubuntu:24.04 AS build
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential ca-certificates cmake file git pkg-config libwebkit2gtk-4.1-dev \
    libssl-dev libayatana-appindicator3-dev librsvg2-dev && rm -rf /var/lib/apt/lists/*
# Ubuntu's own Node is too old for the UI build, so take the official one.
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm && \
    npm install --global @tauri-apps/cli@2.12.1
# GCC can fault in cc1 when compiling aws-lc-sys under x86 emulation.
RUN apt-get update && apt-get install -y --no-install-recommends clang && rm -rf /var/lib/apt/lists/*
ENV CC=clang CXX=clang++
ENV RUSTUP_HOME=/usr/local/rustup CARGO_HOME=/usr/local/cargo PATH=/usr/local/cargo/bin:$PATH
COPY --from=rust /usr/local/rustup /usr/local/rustup
COPY --from=rust /usr/local/cargo/bin /usr/local/cargo/bin
WORKDIR /src
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY Cargo.toml Cargo.lock LICENSE THIRD_PARTY_NOTICES.md ./
COPY crates crates
COPY src-tauri src-tauri
COPY tools tools
COPY ui ui
COPY Resources Resources
COPY vite.config.js ./
# tauri.conf.json already carries the release version (tools/desktop-installers.sh).
ARG VERSION
ARG TARGETARCH
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/usr/local/cargo/git \
    --mount=type=cache,id=moomux-target-${TARGETARCH},target=/src/target,sharing=locked \
    tauri build --bundles deb -- --locked && \
    arch=$(dpkg --print-architecture) && \
    pkg=target/release/bundle/deb/Moomux_${VERSION}_${arch}.deb && \
    test "$(dpkg-deb -f "$pkg" Architecture)" = "$arch" && \
    test "$(dpkg-deb -f "$pkg" Version)" = "$VERSION" && \
    apt-get update && apt-get install -y "./$pkg" && test -x /usr/bin/moomux-tauri && \
    mkdir /out && cp "$pkg" "/out/Moomux-${VERSION}-ubuntu-$arch.deb"

FROM scratch
COPY --from=build /out/ /
