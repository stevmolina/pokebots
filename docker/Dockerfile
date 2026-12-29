# syntax=docker/dockerfile:1
# The OpenBot Docker image: the Linux release, run as a self-hosted server (docs/docker.md). The
# release workflow builds it on a runner of each architecture, from the AppImage of that release,
# after it checks the AppImage against the release checksums:
#
#   docker build --file docker/Dockerfile --build-context repo-docker=docker \
#     <folder that has OpenBot.AppImage>
#
# The server scripts and the package list come from the unpacked release, so they always match the
# build that they run.
#
# A server must download only what changed (scripts/image-layers-e2e.ts). So the release is several
# layers, the most stable first: the packages of Ubuntu, Electron, the native runtimes, the
# dependencies, and the app. A layer has the same digest when its files are the same, so the `layers`
# stage gives all files and folders one fixed time. Keep all values that change with each build after
# the last layer.

# The stage with the packages. The server image workflow keeps it as an image and gives its name here,
# so the layer keeps its digest from one build to the next.
ARG RUNTIME_BASE=base
# The workflow hashes the lines between these marks, and packages.txt, to name the image of `base`.
# base-inputs-start
ARG BASE=ubuntu:24.04@sha256:a853f94d226358a79c740cfc7bce0c289748f3fe3488d921d038ccd752c61b60
# base-inputs-end

FROM ${BASE} AS release
# The static AppImage runtime unpacks itself with no system library. Unpacked, the release needs no FUSE.
COPY OpenBot.AppImage /tmp/OpenBot.AppImage
WORKDIR /tmp
RUN chmod 0700 OpenBot.AppImage \
  && ./OpenBot.AppImage --appimage-extract >/dev/null \
  && chmod -R u+rwX,go=rX squashfs-root \
  && test -x squashfs-root/resources/hosting/openbot-container

# One folder per layer, each with full paths. What no line names goes to the `app` layer. The version
# of the app is in the files at the root, so they are in that layer too.
FROM oven/bun:1.4.2-slim@sha256:cb3bbbb08e13a4a2ff400f24c7a2a1d5efa83f6ef8544d52d95a519631e2fc61 AS layers
COPY --from=release /tmp/squashfs-root /release
COPY --from=repo-docker split-app-asar.mjs /tmp/split-app-asar.mjs
RUN <<'EOF'
set -eu
umask 022
bun /tmp/split-app-asar.mjs /release/resources
app=opt/OpenBot/app
# move <layer> <path in the release>...: a path that this build does not have is not moved.
move() {
  layer=$1
  shift
  for path in "$@"; do
    [ -e "/release/$path" ] || continue
    mkdir -p "/layers/$layer/$app/$(dirname "$path")"
    mv "/release/$path" "/layers/$layer/$app/$path"
  done
}
cd /release
move modules resources/app.asar.unpacked/node_modules
move native resources/remote-desktop-runtime resources/cua-driver resources/voice resources/licenses resources/icons
move electron openbot chrome* *.pak *.bin *.so *.so.* *.dat vk_swiftshader_icd.json locales usr LICENSE*
mkdir -p /layers/app/opt/OpenBot/hosted /layers/app/usr/local/bin
cp -a /release/. "/layers/app/$app"
printf 'container\n' >/layers/app/opt/OpenBot/hosted/mode
ln -s "/$app/resources/hosting/openbot" /layers/app/usr/local/bin/openbot
find /layers -exec touch --no-dereference --date=@1577836800 {} +
EOF

# base-inputs-start
FROM ${BASE} AS base
ARG DEBIAN_FRONTEND=noninteractive
COPY --from=release /tmp/squashfs-root/resources/hosting/packages.txt /tmp/packages.txt
# The packages of a self-hosted server, without AppArmor, which only the host can load. tini is PID 1:
# it reaps the processes that agents leave, and gives the stop signal to OpenBot, which stops them.
# Agents run their commands in this image, so it also has the tools that they use most. The CJK fonts
# let the embedded browser render Chinese, Japanese and Korean text, which DejaVu alone cannot.
RUN apt-get update \
  && sed -e '/^#/d' -e '/^$/d' -e '/^apparmor$/d' /tmp/packages.txt \
    | xargs apt-get install --yes --no-install-recommends \
      fonts-noto-cjk git less openssh-client procps ripgrep tini unzip xz-utils \
  && rm -rf /var/lib/apt/lists/* /tmp/packages.txt
# Not root. The image of Ubuntu has the user ubuntu with the UID 1000, which OpenBot takes. The home
# folder is the data volume.
RUN userdel --remove ubuntu \
  && useradd --uid 1000 --user-group --home-dir /data --create-home --shell /bin/bash openbot \
  && install -d -o openbot -g openbot -m 0700 /run/openbot
# Mount points of the update folders that docker/instances/compose.yaml gives an instance. Its root
# file system is read-only. With no folders mounted, OpenBot offers no update.
RUN install -d -m 0755 /var/lib/openbot-update/requests /var/lib/openbot-update/status
# base-inputs-end

FROM ${RUNTIME_BASE} AS server
# Root owns the release, so the user and its agents cannot change it. chrome-sandbox has no SUID bit:
# the sandbox uses user namespaces, which the seccomp profile in docker/ permits.
COPY --from=layers /layers/electron/ /
COPY --from=layers /layers/native/ /
COPY --from=layers /layers/modules/ /
COPY --from=layers /layers/app/ /

ARG VERSION=unknown
ARG REVISION=unknown
# The time of the commit in UTC, such as 2026-11-26T17:00:00Z. All Pokebots images of one release have
# the same version, so the host of a VPS compares the commit and this time to find a newer build
# (docker/vps-update). It is the commit time, not the build time, so a build of an older commit that
# runs later is not newer.
ARG CREATED=
# The versions of the databases that this build writes, such as 69-1 (scripts/state-schema-version.ts).
# A host copies the data before an update only when this differs between the two images.
ARG STATE_SCHEMA=
# `standby`: this build takes the lock of the data folder and can wait as a standby of an update
# (scripts/hosting/openbot-container). A host uses a standby only when both images have it.
# `keeper`: this build has the entrypoint of the keeper container (scripts/hosting/openbot-keeper). A
# host starts a keeper only from an image with it.
# GitHub links the package to the repository through `source`.
LABEL org.opencontainers.image.title=OpenBot \
  org.opencontainers.image.source=https://github.com/stevmolina/pokebots \
  org.opencontainers.image.licenses=PolyForm-Noncommercial-1.0.0 \
  org.opencontainers.image.version=${VERSION} \
  org.opencontainers.image.revision=${REVISION} \
  org.opencontainers.image.created=${CREATED} \
  run.pokebots.state-schema=${STATE_SCHEMA} \
  run.pokebots.standby=1 \
  run.pokebots.keeper=1
# OpenBot reads its own build here, and offers only a newer staged image (src/main/hosted-update-adapter.ts).
ENV LANG=C.UTF-8 XDG_RUNTIME_DIR=/run/openbot OPENBOT_IMAGE_REVISION=${REVISION} OPENBOT_IMAGE_CREATED=${CREATED}
# Only /data stays when an update replaces the container, so the tools that the user and agents
# install go to ~/.local/bin, for example with uv or pipx. A login shell finds that folder only
# through ~/.profile, which an empty bind mount does not have.
ENV PATH=${PATH}:/data/.local/bin
USER openbot
WORKDIR /data
VOLUME /data
STOPSIGNAL SIGTERM
ENTRYPOINT ["/usr/bin/tini", "--", "/opt/OpenBot/app/resources/hosting/openbot-container"]
