# Docker

The Pokebots image is the Linux release, run as a [self-hosted server](self-hosted-server.md) in a
container. It is a normal Remote host of your account. You use it from the desktop app, the iPhone
app or `openbot.run/app`. The image is `ghcr.io/stevmolina/pokebots`, for `linux/amd64` and
`linux/arm64`.

## Run

With Docker Compose:

```sh
curl -fsSLO https://raw.githubusercontent.com/stevmolina/pokebots/main/docker/compose.yaml
curl -fsSLO https://raw.githubusercontent.com/stevmolina/pokebots/main/docker/seccomp.json
docker compose up -d
docker compose exec openbot openbot login
```

With `docker run`:

```sh
curl -fsSLO https://raw.githubusercontent.com/stevmolina/pokebots/main/docker/seccomp.json
docker run -d --name openbot --restart unless-stopped \
  --security-opt seccomp=seccomp.json --security-opt no-new-privileges:true \
  --shm-size 1g --stop-timeout 60 \
  -v openbot-data:/data \
  -e OPENBOT_AUTH_API_URL=https://api.pokebots.xyz \
  -e OPENBOT_REMOTE_SIGNAL_URL=wss://signal.pokebots.xyz/v1/signal \
  ghcr.io/stevmolina/pokebots:latest
docker exec -it openbot openbot login
```

`openbot login` asks for your email and the code that Pokebots sends to it. An operator who sets up
the container for somebody else can use `openbot login --claim` instead (see
[server claims](self-hosted-server.md#sign-in-with-a-server-claim)). After the sign-in, the
server shows in the server list of that account. Then connect a provider from the app, as on a
[hosted server](hosted-servers.md#providers).

To connect the phone app, show a Mobile Connect code in the terminal and scan it with the app:

```sh
docker exec -it openbot openbot mobile-connect
```

See [Phone app](self-hosted-server.md#phone-app).

The options in both examples are necessary:

| Option | Why |
| --- | --- |
| `seccomp=seccomp.json` | The Electron sandbox makes user namespaces. The default seccomp profile of Docker refuses them, and the container stops with a message. See [Security](#security). |
| `--shm-size 1g` | Chromium uses shared memory. The Docker default of 64 MB is too small. When `/dev/shm` is smaller than 1 GiB, Chromium uses `/tmp`, which is slower. |
| `--stop-timeout 60` | Pokebots stops its agents and closes its database before it exits. |
| `-v openbot-data:/data` | All data is in `/data`. Without a volume, it goes away with the container. |

For Amazon ECS, see [AWS ECS](aws-ecs.md).

The container publishes no port. Pokebots only connects out: to the account server, to the providers,
and to Signal and TURN for remote use. The Team API listens on `127.0.0.1` in the container.
The container does not serve a web interface, except the setup page of
`OPENBOT_SETUP_PAGE_PORT` (see [Umbrel](umbrel.md#the-setup-page)). After `openbot login`, use
[`openbot.run/app`](https://openbot.run/app) with the same account to select the server. A web
client at your own origin is not included in this image. The
[self-hosted account service](self-hosting.md#what-changes) is a separate deployment with its own
client limits.

## Network

The container uses the Docker bridge network. In the container, Pokebots sees only its bridge
address. Devices connect to it through the public address of the host or through TURN. On a public
server, this is sufficient: a test on a VPS gave the same connection time with the bridge network
and with host networking.

When the devices are on the same local network or Tailscale tailnet as the host, the bridge network
can make the connection slow: the container does not see the local or `tailscale0` addresses of the
host, so devices often use TURN. With host networking, Pokebots sees all addresses of the host, and
devices can connect directly. Add `network_mode: host` to the service in `compose.yaml`, or
`--network host` to `docker run`. Host networking is available on Linux with Docker Engine.

Host networking removes the network isolation of the container:

- Other programs on the host can connect to the listeners of Pokebots on `127.0.0.1`. These
  listeners take tokens and team requests.
- Agents can connect to the services of the host that listen only on `127.0.0.1`.
- The virtual displays `:0` and `:1` of the container use abstract X sockets, which are in the
  network namespace. When the host has its own display `:0` or `:1`, the container does not start.
  Other programs on the host can connect to the displays, see the agent display and send input to it.

Use it only on a host where you trust the other programs and users. Do not use it with
[several instances on one host](#several-instances-on-one-host): their firewall works only on the
`openbot` bridge network.

### Direct team UDP ports

The container publishes no UDP port. Team connections use STUN and TURN. You can opt in to a
direct UDP path for the hidden team window. Keep STUN and TURN. A phone that cannot use the
direct path still uses the relay.

Set `POKEBOTS_TEAM_UDP_PORT_RANGE` to a decimal range of 16 to 128 ports. Each end is from
1024 to 65535. `20000-20031` is 32 ports. The text in the setting, the host port text and the
container port text are the same range. Bind the publish to the public IPv4 of the host. Do not
publish on all addresses.

Give each server on that host its own range. The ranges must not overlap. They must not use a
port from the ephemeral range of the host (`/proc/sys/net/ipv4/ip_local_port_range`, often
32768 to 60999). The kernel gives those ports to other programs. `20000-20031` and
`20032-20063` sit below that range.

Use an override for the existing services after review. Replace the documentation address with
the public IPv4 of the host. Keep each service's own data volume, sandbox, shutdown timeout and
isolated network. Check the combined configuration with `docker compose config` before use.

```yaml
services:
  tenant-a:
    environment:
      POKEBOTS_TEAM_UDP_PORT_RANGE: "20000-20031"
    ports:
      - "203.0.113.10:20000-20031:20000-20031/udp"
  tenant-b:
    environment:
      POKEBOTS_TEAM_UDP_PORT_RANGE: "20032-20063"
    ports:
      - "203.0.113.10:20032-20063:20032-20063/udp"
```

Check for reserved ports, listeners and other Docker mappings before allocating each block.
The app ignores an invalid range. Docker still publishes the ports. A full range can prevent
new connections even with TURN. Check capacity under load. To undo the change, remove both
the mapping and the setting at the next approved maintenance window and close the firewall rule.

Docker can forward packets before the host's input firewall checks them. Restrict inbound
access at the provider and in the Docker forwarding policy (for example, `DOCKER-USER`).
Allow only the approved destination and UDP block. Keep access to the host, private networks
and other tenants blocked. Do not publish TCP, the setup page or the Team API. Keep the
[bridge isolation rules](#several-instances-on-one-host). Do not use host networking here.

Any program in that container, including an agent, could listen on a published port. Do not
enable this on a shared server without a review of that exposure. See the
[network test and deployment limits](performance/direct-ice.md).

## Tags

| Tag | Image |
| --- | --- |
| `latest` | The newest release. |
| `<version>`, for example `0.30.0` | One release. Use it to choose when to upgrade. |
| `v<version>` | Alias for `<version>` in releases published after 0.31.0. Earlier releases use the tag without `v`. |
| `sha-<commit>` | The release of that commit. |
| `<version>-amd64`, `<version>-arm64` | One release for one architecture. |
| `base-<key>` | Only the Ubuntu packages, for the build (see [Layers](#layers-and-download-size)). Do not run it. |

Public images need no GHCR sign-in. If `latest` or a version without `v` returns `denied`,
`unauthorized` or `not found`, a maintainer must check the package visibility. See
[Docker package access](RELEASING.md#docker-package-access).

## Data

`/data` is the home folder of the user `openbot` (UID 1000, GID 1000). Pokebots and its agents run as
that user and keep everything there:

| Path | Contents |
| --- | --- |
| `/data/.config/OpenBot` | The database `openbot.db`, logs, the downloaded provider runtimes and the browser data. |
| `/data/OpenBot` | The agent workspaces (`Agents`), `Shared` and `Downloads`. |
| `/data/.local/share/keyrings`, `/data/.config/openbot-container` | The keyring and its password. The keyring has the key of the encrypted data in `/data`. |
| `/data/.local/bin` | Programs that you or agents install, for example with `uv` or `pipx`. The image puts this folder on `PATH`. |
| Other files in `/data` | Provider sign-ins and the files of agent tools, for example `~/.codex` and `~/.claude`. |

An update makes a new container from the new image, so a package that you install outside `/data`,
for example with `apt-get`, goes away. Install tools as the user `openbot` into `~/.local`. For
example, `curl -LsSf https://astral.sh/uv/install.sh | sh`, then `~/.local/bin/uv python install`,
gives agents a Python that stays after updates.

Do not let another program open `openbot.db` while Pokebots is stopped or starts, also not to read
it only. The open leaves a write-ahead log (`openbot.db-wal`), and the next start then checks the
whole file, which is slow on a large one. A script that reads the database while Pokebots runs must
open it only when `openbot.db-wal` exists.

Keep `/data` as one unit. The encrypted data cannot open without the keyring, and the keyring cannot
open without its password file. Use one volume for one container at a time. A container takes a lock on
`/data/.config/openbot-container/owner.lock` before it opens the data. A second container on the same
volume waits 90 s (`POKEBOTS_OWNER_LOCK_SECONDS`), then ends with a message. The kernel frees the lock
when the first container stops. On a file system with no locks, such as some network disks, the server
writes a warning and starts without the lock.

For a bind mount, give the folder to the user of the image first:

```sh
mkdir openbot-data && sudo chown 1000:1000 openbot-data
```

The data has your account session, your provider sign-ins and your conversations. Protect it as you
protect a home folder. To back it up, stop the container and copy the volume. An instance of
`docker/instances` has commands for this, see [Backups](#backups).

## Commands

In the container, `openbot status`, `login`, `mobile-connect`, `logout`, `name` and `version` work as on a
[self-hosted server](self-hosted-server.md#commands). Do the other tasks with Docker on the host:

| Task | Command |
| --- | --- |
| Read the log | `docker logs openbot` |
| Stop, start, restart | `docker stop openbot`, `docker start openbot`, `docker restart openbot` |
| Upgrade | `docker compose pull && docker compose up -d`, or pull the image and make the container again with the same volume |
| Remove | `docker exec openbot openbot logout`, then `docker stop openbot && docker rm openbot`. The data stays in the volume. `docker volume rm openbot-data` deletes it. |

## Several instances on one host

`docker/instances/` runs more than one Pokebots container on one Linux host with systemd. Each
instance has its own CPU, memory and disk limit, its own data and its own account. Copy the `docker`
folder of the repository to the host, for example to `/opt/openbot-docker`, and run as root:

```sh
/opt/openbot-docker/instances/openbot-instance setup
/opt/openbot-docker/instances/openbot-instance create main --cpus 8 --mem 32g --disk 200G
/opt/openbot-docker/instances/openbot-instance run main login
```

| Path | Contents |
| --- | --- |
| `instances/<name>.env` | The name and the limits of the instance. Change `OPENBOT_CPUS` or `OPENBOT_MEM`, then run `openbot-instance up <name>`. `OPENBOT_DISK` is for information only: a change to it does nothing. |
| `/srv/openbot/<name>/data.img` | An ext4 image. Its size is the disk limit. `create` reserves all of it on the disk of the host, so the images can never need more space than the host has. |
| `/srv/openbot/<name>/data` | The mount of the image, which is `/data` in the container. `/etc/fstab` mounts it before Docker starts. `X-fstrim.notrim` stops `fstrim.timer` from freeing the reserved space. |
| `/srv/openbot/<name>/update-requests` | The update requests of the app. The container writes empty files here. It is a tmpfs of 64 KiB and 16 files, which `/etc/fstab` mounts. |
| `/srv/openbot/<name>/update-status` | The state of an update, which root writes. The container can only read it. |

The container is `openbot-<name>`. Its root file system is read-only: the container layer is on the
disk of the host, where Docker on ext4 cannot limit its size. Outside `/data`, the container writes
only to `tmpfs` folders that count toward the memory limit: `/tmp` (8 GiB), `/var/tmp` (1 GiB),
`/run/lock` and `/run/openbot`, and to the small tmpfs of its update requests. Before the image is mounted, root owns the folder, so the container cannot write to
`/data` and stops. It never starts with an empty home folder.

### CPU and memory of the instances

`--cpus` is a CPU time limit. The container still sees every CPU of the host in `/proc/cpuinfo` and
`/proc/stat`, so a program that sizes itself from the CPU count starts too many workers: `next build`
started 63 on a 64-CPU host that gives the instance 8, and two builds filled 32 GiB. `setup`
installs LXCFS with `--enable-cfs` (`lxcfs-openbot.conf`) as its last step; when that fails, it
prints a warning and the rest of the setup stays done. When LXCFS runs, `openbot-instance` adds
`lxcfs.yaml`: the container then reads its own CPU limit in `/proc/cpuinfo`, and its memory limit in
`/proc/meminfo` and `/proc/swaps`. On cgroup v2, LXCFS 5.0 does not limit the CPU lines of
`/proc/stat`, which Node's `os.cpus()` counts, so Pokebots limits the Node programs of agents itself
(see [agent processes](hosted-servers.md#memory)). `nproc`, Python's `os.cpu_count()` and other
programs that read the CPU affinity or `/sys/devices/system/cpu/online` still see the CPUs of the
host. That file is not mounted: LXCFS lists CPUs 0 to limit-1 in it, but a process still runs on any
CPU of the host, and the Gemini CLI then exits with SIGILL. Without LXCFS, an instance still starts
(an update from the app must not fail), and `ready` prints a warning.

An instance gets the LXCFS files when its container is made again: run `openbot-instance up <name>`
after `setup`. A restart of LXCFS breaks its files in the containers that run, so `setup` does not
restart it while a container uses it; each `setup` prints a warning until LXCFS runs with
`--enable-cfs`. Docker starts after LXCFS (`docker-openbot.conf`).

The containers cannot swap. A container that swaps stops for seconds at a time when its memory is
full, and its clients lose the connection. Docker writes the swap limit of a container to its
systemd scope, but each `systemctl daemon-reload` sets that limit back to none, and `create` and
package upgrades run one. So `setup` installs `openbot.slice` with `MemorySwapMax=0`, and each
container is in that slice (`cgroup_parent`). `start` checks that the container is in the slice and
that the slice cannot swap, and prints a warning if not, or if it cannot read the value. An instance
made before this release moves to the slice after `setup` and `openbot-instance up <name>`.

### Logs

The container log goes through the `syslog` log driver to a socket of rsyslog,
`/var/lib/openbot-docker/dev/log`, and not to the journal or `/var/log/syslog`, whose size limits
other services share. rsyslog writes `/var/log/openbot/openbot-<name>.log`. logrotate rotates it each
day, or sooner when it is larger than 200 MB. `openbot-logrotate.timer` checks every 5 minutes. It keeps
the 30 newest rotated files and none older than 30 days, so one instance keeps at most 31 files of
about 200 MB. An instance that writes very much keeps less than 30 days. `docker logs` reads the local
cache of Docker, which keeps
only the recent lines. rsyslog cuts a line longer than 8 KB. `setup` installs the rsyslog and logrotate
files and the timer. Its drop-in `docker.service.d/openbot.conf` makes Docker start after rsyslog, because
a container does not start without the socket, and require `openbot-firewall.service`: when the
firewall fails, Docker does not start.

### Host settings

`setup` also installs `/etc/sysctl.d/90-openbot-docker.conf`. With userns-remap, all containers run as
one host user and share its inotify limits, so the file raises them. Each container may open 65536
files (Docker gives 1024 by default). Add `"live-restore": true` to `/etc/docker/daemon.json`, then run
`systemctl reload docker`: a restart or upgrade of Docker then does not stop the instances.

### Isolation

Agents have full access in their container, so the host limits what a container can reach.

- **Network.** `setup` makes the Docker network `openbot` (`172.30.0.0/16`, bridge `br-openbot`)
  with inter-container traffic off, so instances cannot reach each other. It installs
  `openbot-firewall.service`, which runs `instances/openbot-firewall` before Docker starts. The
  chain `OPENBOT-EGRESS` in `DOCKER-USER` drops traffic to private, local and multicast ranges and to
  the addresses in `/etc/openbot-docker/deny`. A rule at the start of `INPUT` drops traffic from the
  bridge to the host. The containers reach only the internet. `create`, `up` and `upgrade` refuse
  to start a container when the firewall is off.
- **Other servers.** Traffic from a container leaves with the address of the host. Put servers that
  trust that address in `/etc/openbot-docker/deny`, one per line, then run `setup` again.
- **Users.** With `"userns-remap": "default"` in `/etc/docker/daemon.json`, UID 1000 in the
  container is the start of the `dockremap` range in `/etc/subuid` plus 1000 on the host, a user with
  no rights there. `create` gives the data to that user. This setting is for the whole Docker
  daemon: Docker then uses another data folder, so containers, images and networks made before are
  not visible until it is removed. To turn it on for existing instances: `down` each instance, add
  the setting, restart Docker, run `setup`, `chown -R <uid>:<gid>` each `/srv/openbot/<name>/data`,
  then `up` each instance. `setup` shows a warning when it is off.
- **DNS.** Docker sends the DNS queries of a container from the network of the container, so the
  firewall also applies to them. When the host uses a resolver on a private or link-local address,
  for example on AWS or GCP, the containers have no DNS. Then set `dns:` in `compose.yaml` to
  resolvers on the internet.
- **Kernel.** The containers share the kernel of the host. For owners that you do not trust, use a
  host with no other services, or a virtual machine for each instance.

| Task | Command |
| --- | --- |
| Show the instances | `openbot-instance list` |
| Stop, start, restart | `openbot-instance down <name>`, `up <name>`, `restart <name>` |
| Read the log | `openbot-instance logs <name> -f` (recent lines), or `/var/log/openbot/openbot-<name>.log*` (30 days) |
| Upgrade | In the app (see [Updates from the app](#updates-from-the-app)), or `openbot-instance upgrade <name>` or `upgrade --all` |
| `openbot` commands | `openbot-instance run <name> status`, `login`, `mobile-connect`, `name <name>` |
| Make the disk larger | `down <name>`, `umount /srv/openbot/<name>/data`, `fallocate --length <new size> data.img`, `e2fsck -f data.img`, `resize2fs data.img`, `mount /srv/openbot/<name>/data`, `up <name>` |

There is no command to remove an instance. To remove one and delete its data: `run <name> logout`,
`down <name>`, `systemctl disable --now openbot-instance-update@<name>.path`,
`umount /srv/openbot/<name>/data /srv/openbot/<name>/update-requests`, delete its two lines in
`/etc/fstab`, then delete `/srv/openbot/<name>` and `instances/<name>.env`.

### Updates from the app

The owner or an admin updates an instance in Server settings › Updates, or in the update dialog, as on a
hosted server. The container never gets the Docker socket. Pokebots writes an empty request file to
`/srv/openbot/<name>/update-requests`. `openbot-instance-update@<name>.path`, or
`openbot-instance-install@<name>.path` for an install, sees it and runs
`openbot-instance update-request <name>` as root. Root only tests and removes the request; it never
reads or follows it. It pulls the image of the instance and writes its build (version, commit and commit
time) to `update-status` only when it is newer than the container. All Pokebots images of one release
have the same version, so the commit time tells the builds apart. For an install, it takes that image
without a new download, and makes the container again, see [Copy before an update](#copy-before-an-update).
When the new build does not come back, it starts the old image again and does not offer that build
again. An instance without `OPENBOT_BACKUP_DIR` updates without a copy and without a rollback. It writes the state of the request to `update-status`, which the container mounts
read-only.

### Progress of an update

The host scripts write the step of a request to `update-status/state` (a container VPS: `status/state`):
`preparing`, `downloading <percent>`, or `installing backup`, `installing restart` and `installing check`.
The percent is the share of the image bytes that arrived, from the Engine API (`/var/run/docker.sock`).
Without the socket, `curl` or the layer sizes, there is no percent and the pull runs as before. After
three installs, `update-status/estimate` has the median of the seconds that the last nine installs kept
the server away. An older app reads only the first word, and the percent after `downloading`. An app
with an older script shows the step without a time. The app gives both to clients as
`host-update-progress-v1`. A hosted server with `openbot-hosted-update` writes no estimate.

Before an install, the app asks for a prepare while it still serves. The host checks that a newer build
is staged and that a copy that it needs has room, and writes `ready <time>` or `failed <time>` to
`update-status/prepare`. For 10 minutes after `ready`, a later pull does not replace the staged build.

The app has stopped its work when it asks for an install, so the server must not stay down:

- An install never downloads. When no newer build is staged, the container starts again at once.
- An install does not wait for a download. A download holds its own lock (`openbot-instance-pull.lock`),
  and an install has its own path unit, so a stage request that still pulls cannot delay it. The staged
  image has the tag `openbot-instance-staged:<name>`, so a later pull cannot move or delete it.
- When the install fails or is killed, the container starts again: the new build when it answers, else
  the old build, with the copy put back when there is one. `ExecStopPost` of the units runs
  `openbot-instance resume <name>` for this, and each later run of the script does it too.
- The daily copy holds the lock of the instance while it pauses the container, for 30 seconds at most.
  An install can wait that long. A full backup by hand (`openbot-instance backup <name>`) can take
  minutes.

`setup` installs the units, and restarts the path units of the instances that offer updates, so they
watch the new request files. No container restarts. After a `git pull` of this repository on the host,
run it once, as root:

```sh
sudo /opt/openbot-docker/instances/openbot-instance setup
```

Use the folder of your `openbot-instance` when it is not `/opt/openbot-docker/instances`. Until then the
new script runs with the old units: an install can wait for the download of a stage request, and no
prepare is offered.

`create`, `up` and `upgrade` make the folders, add the tmpfs of the
requests to `/etc/fstab` and enable the path unit of the instance. An instance with `OPENBOT_TAG` in
its env file keeps that tag and offers no update in the app. An instance made before this release gets them with `setup`, then
`openbot-instance upgrade <name>` once. A container started with `docker/compose.yaml` or
`docker run` has no request folders, so it offers no update in the app.

### Automatic updates (Pokebots)

`openbot-instance-auto-update.timer` runs `openbot-instance auto-update --all` every 10 minutes, so
but an instance updates by itself only at night, one time each night at most. An update disconnects the
clients, so the images of a day go in together. The window is two hours from `OPENBOT_NIGHT_UPDATE_HOUR`
in the env file of the instance (UTC, default 4: 04:00 to 06:00). When agents work through the whole
window, the update waits for the next night. `OPENBOT_AUTO_UPDATE_HOURS` replaces the window with a
number of hours between two updates, at any time of day; `0` installs each image. Before 2026-12-29 the
default was 20 hours at any time of day.

For an urgent fix, do not wait for the night: install it in Server Settings > Updates, or run
`sudo openbot-instance upgrade <name>`. A push to `main` publishes
`ghcr.io/stevmolina/pokebots:latest`, the default image of the instances. For each instance it:

1. pulls the image, without the lock of the instance, and stops when the container already runs it, or when it is older than the
   container (an older Pokebots cannot open a database that a newer one migrated);
2. waits while agents work (`restart_ready` of `/v1/status`, or agent processes on older images);
3. copies the app state when the new image has another database format, see below. When the copy
   fails, the old container starts again and nothing changes;
4. makes the container again from the new image, so the clients lose the connection once, and waits until it answers with the new version, and is online again
   when it was online before;
5. when it does not come back, puts the copy back when there is one, starts the old image again
   (`openbot-instance-rollback:<name>`), and skips that image until a newer one is published.

`create` writes `OPENBOT_BACKUP_DIR=/srv/openbot-backups` (3 kept). It skips an instance without `OPENBOT_BACKUP_DIR`, with `OPENBOT_TAG`, or with
`OPENBOT_AUTO_UPDATE=off`. `journalctl -u openbot-instance-auto-update` shows what it did.
Each such install, and each install from the app of an instance with `OPENBOT_BACKUP_DIR`, writes one
line to `/srv/openbot/<name>/installs.log` with the versions, the result, the downtime and the boot
marks of the app (`boot`, `previousBoot`).

#### Copy before an update

Most updates do not change the databases. The image says which database format it writes, in the label
`run.pokebots.state-schema` (`<openbot.db>-<shared tables>`, such as `69-1`, from
`scripts/state-schema-version.ts`). When the running and the new image have the same value, an update is
only a restart: it makes no copy, and when the new image does not work, the old one starts on the same
data. When the values differ, or an image has no label, the update stops the container and first copies
the app state: the databases, the settings, the attachments, the browser cookies, the keyring and the
shared tables (`STATE_FILTER`, the same list as on a [VPS](#updates-from-the-app-on-a-vps-pokebots)). A
rollback then puts that copy back. It leaves the agent folders and the provider sign-ins as they are.

### Backups

The daily copy is small: `openbot-instance backup <name> --state` pauses the container for a moment and
copies the app state to `OPENBOT_BACKUP_DIR/<name>/<UTC time>/data`. No agent stops. It does not have the
agent folders, so it does not bring back a file that an agent deleted. A full backup, by hand, does.

`openbot-instance backup <name>` copies `/data` of an instance into one archive: the
conversations, attachments, agents, routines, memories, skills, workspaces, `Shared` with the shared
tables, both databases, the provider sign-ins and the keyring with its password. It leaves out what
comes back by itself: the provider CLIs that Pokebots downloads (about 2.4 GB, nearly all of the data of
most instances) and the caches (`DOWNLOADS` and `BACKUP_EXCLUDES` in the script). A restore keeps the
provider CLIs that the instance has. On a new host, download them again in Settings. A restore of this
archive gives back the same instance, with the same agent, conversation and memory IDs. It is not a
[transfer](architecture/agents.md#instance-transfer), which adds agents with new IDs to another server.

Set the folder of the backups in `instances/<name>.env`, then run the first backup as root:

```sh
echo OPENBOT_BACKUP_DIR=/var/backups/openbot >>/opt/openbot-docker/instances/main.env
/opt/openbot-docker/instances/openbot-instance backup main --verify
```

| Setting | Use |
| --- | --- |
| `OPENBOT_BACKUP_DIR` | The folder of the backups. Each instance has the folder `<name>` in it. It must not be in the data of an instance, because a backup has the keys of the instance. Use another disk, or copy the folder to another computer. |
| `OPENBOT_BACKUP_KEEP` | The number of full backups to keep, and of copies of the app state. The default is 7. An older backup is deleted only after a new one is complete, and with `--verify` only after the new one is verified. |
| `OPENBOT_BACKUP_MAX_AGE` | Hours. When the newest complete backup is older, `backups` shows it as overdue and exits with 1. |
| `OPENBOT_BACKUP_WORK` | The folder where `verify` unpacks a backup. The default is `/var/tmp`. It needs free space for the data, and the user of the data must be able to reach it. |

A full backup stops the container, waits until Pokebots closes its databases, writes the archive and starts
the container again. The instance is offline while the archive is written. The output and the status
show how long. A running turn stops, as on a restart. Each backup is a folder `<UTC time>` with:

| File | Contents |
| --- | --- |
| `data.tar.zst` | `/data` without `lost+found`, the provider CLIs and the caches. With `gzip` (`data.tar.gz`) when the host has no `zstd`. |
| `manifest.json` | The Pokebots version and image, the size, the checksum of the archive, the folders in `/data`, what was left out, the stop and the time offline. |
| `required.sha256` | The checksums of `openbot.db`, the keyring, its password and `agent-data.db`. |
| `instance.env` | A copy of the env file of the instance. |
| `SHA256SUMS` | The checksums of the other files. |
| `verified.json` | The result of the last verification, when there is one. |

The backup writes to `<UTC time>.partial` and renames the folder only when all files are written. A
backup fails, and keeps the earlier backups, when a file cannot be read, the folder has less free space
than the data uses, the copy stops, or the database or the keyring is missing.

`openbot-instance verify <name> [<backup>]` checks the newest backup or the one given. It needs
`sqlite3` 3.37 or later on the host. It compares the checksums, unpacks the archive into a temporary
folder in `OPENBOT_BACKUP_WORK`, and checks that the database, the keyring and its password are there and
are the files that were copied. It runs `PRAGMA integrity_check` on both databases, reads the schema
version, counts agents, threads, messages, memories and shared tables, and finds shared tables whose
owner is not an agent of the backup. Nothing in the folder runs: no routine starts and no message goes
out. Root does not unpack the archive or open a database, because agents can change every file in
`/data`. The user of the data does that, and `sqlite3` runs in `-safe` mode. Thus that user (UID 1000
without user namespace remapping) can read the temporary folder until verification deletes it.
Verification does not check each attachment file.

`openbot-instance backups <name>` shows the backups and the last backup and verification, with the
error when one failed. `--json` gives the same for a monitor, with `lastBackup` and `lastVerify` set to
`ok`, `failed`, `running`, `stopped` or `none`. `stopped` means that the run ended without a result, for
example when it was killed or the host restarted. It exits with 1 when the last backup or verification
failed or stopped, or the newest backup is overdue. Root keeps the state in
`/srv/openbot/<name>/backup-status`.

A daily copy of the app state. `create` turns it on. For an instance made before
2026-12-22, turn it on once:

```sh
systemctl enable --now openbot-instance-backup@main.timer
```

The timer runs `backup main --state --if-due` each hour. That does nothing while the newest copy is
under 20 hours old. A pause lasts 30 s at most (`PAUSE_LIMIT_SECONDS`); a copy that needs more fails,
the container runs again, and the timer tries again after 5 hours. The host needs `rsync`. The timer made full backups before 2026-12-23. They stay until you delete them.

The timer runs outside the container, so it also backs up an instance that does not work. `setup`
installs the units. Backups, verifications, restores, updates, `up`, `down`, `restart` and `upgrade` of
one instance take the same lock. One waits until the other ends, so none starts or stops the container
while another runs.

To restore, the instance must exist. For a new host, `create` it with the same name first.

```sh
openbot-instance restore main 20261014T040000Z --replace
openbot-instance up main
```

With a copy of the app state, `restore` stops the container and puts back only what the copy has. The
rest of this section is about a full backup. `restore` checks the checksums and verifies the backup in a temporary folder before it stops the
container. It uses the same checks and temporary space as `verify`, even if the backup was verified
before. Thus `restore` also needs `sqlite3` 3.37 or later on the host. A failed verification keeps
the target in its current state and its data unchanged. The verification status records the failure
and keeps the last successful result. After verification, `restore` stops the container and unpacks
the backup next to the data. Only when the archive is unpacked does it replace `/data`. When the
instance has data, `restore` needs `--replace`, which deletes that data, so back it up first.
Because the old data stays until the end, the disk of the instance needs free space for the data of
the backup. When it has less, copy the old data to another disk, delete it from
`/srv/openbot/<name>/data`, and restore into the empty folder.
`restore` does not start the instance:

- Start it only when the instance of the backup does not run anywhere else. Two copies would use the
  same server identity and the same account session.
- `restore` refuses a backup from a newer Pokebots than the image of the instance. Pull a newer image
  first. An older Pokebots cannot open a database that a newer one migrated. Do not use a backup to go
  back to an older version.
- A newer Pokebots migrates the database on its first start. Back up the restored data again before you
  upgrade when you want to keep the version that the backup had.
- The provider sign-ins are in the backup. A provider can still ask for a new sign-in when its session
  expired. The account session is in the backup too.

## Upgrades

When Pokebots cannot start, for example after a failed start of a new image, it stops its start loop
and runs its safe mode: each member's app shows why the server does not start and which version it
runs. The safe mode opens no database. After one hour it exits, and the restart policy starts the
container again. A newer image is the fix. See [hosted servers](hosted-servers.md#start-loop).

Pokebots does not update itself in a container. A new image replaces it. An instance of
`docker/instances` can ask the host for that from the app, see
[Updates from the app](#updates-from-the-app). Do not go back to an older tag: an older Pokebots cannot
open a database that a newer one migrated, so it does not start.

### Updates from the app on a VPS (Pokebots)

A VPS that runs one Pokebots container from a Compose stack, such as `/srv/stacks/openbot`, downloads
new images by itself. The owner or an admin installs one at any time in Server Settings > Updates, on
the desktop, the web client or the phone. By itself, the server installs one time each night at most, in
the two hours from `OPENBOT_NIGHT_UPDATE_HOUR` (default 4), when no work runs. When work runs through the
whole window, the install waits for the next night. The automatic install switch in Server Settings >
Updates turns this off. An install restarts the server, and each restart drops every client.

For an urgent fix, do not wait for the night: select Install in Server Settings > Updates. From a shell on the VPS, run
`sudo openbot-vps-update stage`, then `sudo openbot-vps-update install`. The shell install exits with 75
and changes nothing when agents work.

**Update all** on the desktop also asks
this server. It does not wait for running agents, and their work continues after the restart.

Set it up once, as root, from a checkout of this repository on the VPS:

```sh
sudo BACKUP_NAME=resorsi docker/vps-update/openbot-vps-update setup --recreate
```

`setup` writes `/etc/openbot-vps-update.env` (`STACK_DIR`, `CONTAINER_NAME`, `IMAGE_REF`,
`BACKUP_DIR=/home/ubuntu/backups`, `BACKUP_NAME`, `BACKUP_KEEP=3`), installs
`/usr/local/sbin/openbot-vps-update` and the units of `docker/vps-update`, and copies the files that
it changes to `/var/lib/openbot-vps-update/setup-backups/<time>/`. It removes the old automatic swap
(`openbot-vps-auto-update`). It adds `compose.update.yaml` to the stack through `COMPOSE_FILE` in its
`.env`. `--recreate` makes the container again once, with the update folders; clients reconnect.
`setup` needs `rsync`.

| Part | What it does |
| --- | --- |
| `openbot-vps-update-stage.timer` | Every 15 minutes, pulls `IMAGE_REF` and writes `<version> <commit> <commit time>` to `/var/lib/openbot-vps-update/status/staged.ready` when it is a newer build. It never replaces the container. It also makes the daily copy of the app state (see below). Before and after each pull it deletes the Pokebots images that lost their tag, and it downloads nothing when `/var/lib` has less than 6 GiB free (`PULL_MIN_FREE_BYTES`). |
| `openbot-vps-update.path` | Runs `openbot-vps-update request` as root when the app writes `update-stage` or `update-prepare` to `/var/lib/openbot-vps-update/requests`, a tmpfs of 64 KiB that the container can write. |
| `openbot-vps-update-install.path` | The same for `update-install`. It has its own service, because systemd does not start a service that already runs: a stage request that still pulls would delay the install. |
| `compose.update.yaml` | Runs the local tag `openbot-vps:current`, so a pull or a `docker compose up -d` never changes the image. Mounts the request folder, and the status folder read-only. Gives the server more processor and disk weight than other containers (see below). |
| `status/enabled` | Pokebots offers updates from the app only when this file is there. |
| `status/capabilities` | `setup` writes `update-prepare-v1` here, after it restarts the path unit so that it watches `update-prepare`. The app asks for a prepare only when it reads that word. |

The weights of `compose.update.yaml` count only between containers and services of one cgroup parent,
which is `system.slice` with the systemd cgroup driver. Programs that a person starts over SSH run in
`user.slice` and have their own share. The disk weight needs the BFQ scheduler or `io.cost` on the
disk. Check the result with `cat /sys/fs/cgroup/cpu.weight` in the container.

All Pokebots images of one release have the same version, such as `0.73.0-custom`. So the host and
the app compare builds: a newer version is newer; with the same version, the commit must differ and
its time (`org.opencontainers.image.created`, the commit time) must be later. An older build is never
offered: an older Pokebots cannot open a database that a newer one migrated. The app shows the build
as `0.73.0+<commit>`, and "Update ready: build <commit>".

The backup is a small copy of the app state: the databases (chats, agents, routines, memories), the
settings, the attachments, the cookies of the browser, the keyring and the shared tables. It is a plain
folder, `BACKUP_DIR/openbot-<BACKUP_NAME>-state/<time>/` (root only), on the same disk, and the newest
`BACKUP_KEEP` stay. It is a few hundred MB, so it takes seconds. `STATE_FILTER` in the script has the
list. A copy does **not** have:

- agent folders, `Shared` files and the home folder of the agents. An update does not change them, and a
  rollback leaves them as they are;
- the sign-ins and sessions of the provider CLIs. A rollback leaves them too: an old sign-in token can
  sign a provider out;
- downloaded CLIs and caches.

So a copy undoes an update. It does not bring back a file that an agent deleted, and it does not
protect against the loss of the disk.

An install copies only when the staged image has another database format than the running one, or when one
of them does not say its format (the label `run.pokebots.state-schema`, see
[Copy before an update](#copy-before-an-update)). That was 2 of 190 updates in December 2026. Every other
install is only a restart, and a rollback starts the old image on the same data. When the newest copy is older than
`BACKUP_MAX_AGE_SECONDS` (72000, 20 hours), a stage tick makes one too, which gives one copy a day. It
copies while the server runs, then pauses the container (`docker pause`) and copies the changes since,
so that the databases are consistent, also with their `-wal` and `-shm` files. A pause lasts
`PAUSE_LIMIT_SECONDS` (30) at most; a copy that needs more fails and the server runs again.
`sudo openbot-vps-update backup` makes a copy now.

When a person selects Install, the server keeps serving until the host can install. The app:

1. writes `update-prepare` while it still serves. The host checks that a staged image is there and that
   the disk has room for a copy that it needs, and reports in the status folder: `state` says `preparing` while it
   runs, and `prepare` says `ready <time>` or `failed <time>` after. If preparation fails or times out,
   the server stays online, reports an install failure and waits for a new request.
2. checks again that no work runs, as it did before it asked. When work started, the restart waits for idle again and never interrupts a turn. For an
   admin who chose "restart now", it does not wait;
3. tells the clients that the server restarts, stops its work and writes `update-install`. The server
   is offline from this step only.

The app does not exit while it waits for the host (`CONTAINER_INSTALL_TIMEOUT_MS`, 45 minutes, the
time that the host allows a request). The host stops the container itself (`docker stop --time 60`).

A host without `status/capabilities` (an older script) does not get `update-prepare`. The app then
installs in the old order: shut down, then `update-install`. An older app writes only
`update-install`, and the new host handles it as before.

The host then:

1. takes the staged image without a new download, so it installs the build that the app showed
   (the app reads `staged.ready` again when the install starts). When nothing is staged, it only starts
   the container again, and the next stage tick downloads;
2. tags the running image `openbot-vps:previous` and stops the container;
3. copies the app state when the database format changes. A failed copy starts the old container again and changes nothing;
4. moves `openbot-vps:current` to the new image, makes the container again and waits until that
   container runs the staged image (it compares the image ID, not only the status) and answers, and
   is online when it was online before;
5. when it does not come back, starts the old image, with the copy put back when there is one, and skips that
   image until a newer one is published. Everything that a copy does not have stays on the volume.

On the Personal VPS (39 GB, 1.1 million files), the copy is 448 MB and took 5 s on 2026-12-22. The
mirror of the whole volume that this replaced took 20 minutes to make, and then 178 s with the server
stopped. The script checks a starting container every 0.25 s (`POLL_SECONDS`).

#### An install never leaves the server down

The script has two locks. The stage lock (`/run/openbot-vps-update-stage.lock`) covers a pull and the
copy of a live backup. The install lock (`/run/openbot-vps-update.lock`) covers each change of the tags,
the container, `staged.ready` and `status/state`, and each pause. A run never takes the stage lock while
it holds the install lock. So an install does not wait for a pull. It waits for a live backup only while
the container is paused, and that backup then discards its copy. An install of the app never downloads:
with nothing staged, the container starts again at once.

The staged image has the tag `openbot-vps:staged`, so no prune deletes it when a later pull moves the
tag of `IMAGE_REF`. For 10 minutes after a prepare says `ready`, a stage keeps that image.

An install writes `host/open-install` before the stop and removes it when a container runs. When the
script fails or gets a signal, it starts the container again at once. When systemd or the host kills it,
`openbot-vps-update resume` (`ExecStopPost` of each unit) or the next stage tick does. The new build stays
when it answers. Else the old build starts, with the copy of the app state put back when there is one.

Before each install, while the old server still serves, the script reads the database into the memory of
the host. The new server then finds it there, and the agent list comes back sooner.

#### Standby install (experimental, off)

With `STANDBY=1` in `/etc/openbot-vps-update.env`, the new container starts while the old one still
serves. It loads the app, opens no file in `/data` and waits. The install then stops the old container,
proves that it stopped, and grants the data to the new one. The new container takes the name of the old
one. `installs.log` records `"path":"standby"` with the phases `warm`, `stop`, `grant` and `online`.
The host uses it only when both images have the label `run.pokebots.standby=1` and the same database
format, the running server holds the lock, no port is published, the network mode is not `host`, and
the machine has 1.5 GiB of available memory and 1 GiB of free disk. In each other case, and when the
standby does not get warm in 60 s, the install goes as above.

Compose keeps the replica number of the new container. When a later `docker compose up -d` by hand makes
that container again, its name ends in that number, for example `-openbot-2`. The next run of the script
(at most one timer tick later) gives it `CONTAINER_NAME` again.

#### Agents that run through an update

Off by default. With `KEEPER=1`, a turn of Codex, Claude or OpenCode goes on while an install replaces
the app container. A turn of each other agent, such as Muse or Grok, runs in the app container, so an
automatic install and a shell install wait for it (`RUNNER_PROVIDERS` in
`src/backend/runner-client/runner-connection.ts` has the list). A second container, the keeper, stays. It owns the network and PID namespaces that the app
container joins, and it holds the processes of those agents.

To turn it on, first install a build that has the keeper (label `run.pokebots.keeper=1`). Then, as root,
from an updated checkout:

```sh
echo KEEPER=1 | sudo tee -a /etc/openbot-vps-update.env
sudo BACKUP_NAME="<existing backup name>" docker/vps-update/openbot-vps-update setup --recreate
```

To turn it off, set `KEEPER=0` and run the same `setup --recreate`.

`setup` adds `compose.keeper.yaml` to the stack, makes the tag `openbot-vps:keeper` and enables
`openbot-vps-update-keeper.timer`. The first recreate reconnects the clients and ends running turns.
The app uses the keeper from the first start at which it has its copy of Bun. A new server downloads
it at that start, so the keeper works from the next start.

An install then goes like this:

1. A turn that the keeper holds does not stop an install (`update_ready` in the status of the server).
2. The script writes `status/keep-agents`. The app leaves its running turns in the keeper and exits.
3. The script replaces the app container only. The new app takes the turns over.
4. A rollback does the same in the other direction. When the rollback restores a copy of the data, the
   keeper restarts first, so those turns resume as after any restart.

A `docker stop` or `docker compose down` by a person writes no marker, so it ends the agents. The
keeper has its own image tag. An install moves it, and so makes the keeper again, only when nothing
works in it: no agent, and no command that an agent detached and that goes on after its turn. Until then,
the agents and their new processes run on the files of the earlier image. A command that never ends, such
as a dev server, keeps the earlier keeper.

Limits:

- When the keeper dies, its agents and the app die with it. Docker restarts the keeper. It can fail the
  restart of the app and then does not try again. The keeper timer starts the app within 30 seconds.
  The same applies after a restart of the host.
- Memory limits apply to each container alone. The agents count in the keeper, the app and the browser
  in the app container. The memory that the app shows, and its memory guard, do not see the limit of
  the keeper.
- A volume or a setting that agents need, such as an extra mount or a memory limit in
  `compose.override.yaml`, must be on both services.
- A detached command of Codex, Claude or OpenCode goes on through an install. It ends with a rollback that
  restores a copy of the data, because that restarts the keeper. A detached command of another agent is in
  the app container, so it ends with each install.
- The browser, agent screens and computer use are in the app container. An action in progress during an
  install fails, and the agent can do it again.
- There is no standby with a keeper. A standby refuses a shared network. Two apps in the namespaces of
  one keeper would also use the same display, D-Bus socket and loopback ports.
- Only the Compose setup of `openbot-vps-update` has a keeper. `openbot-instance` and servers with
  systemd do not.

`scripts/keeper-e2e.ts` checks it with real Docker and fake CLIs of Codex, Claude, OpenCode and Grok.
`.github/workflows/server-image.yml` runs it on each new image before it publishes the image, so a build
that stops agents during an update does not reach a server. The official release workflow does not run it.
`scripts/vps-standby-e2e.ts` checks the script part.

`openbot-vps-update` and `openbot-instance` share the lock `/run/lock/openbot-image-prune.lock`, because
Docker refuses two prunes at once. A run that finds another prune skips its own.

`sudo openbot-vps-update status` shows the running and the staged build, the copies, and the last
install. `sudo openbot-vps-update install` checks `restart_ready` first
and again just before the stop. A busy or unreachable server leaves the build staged and returns
exit code 75. Run the command again when the server is idle. A shell install with no newer build
leaves the server running. An app request still completes the shutdown that the app started. Each
install writes one line to `/var/lib/openbot-vps-update/host/installs.log`, with the seconds from the
stop to online (`downtimeSeconds`), from the request (`fromRequestSeconds`), from the time of the
install request file to online (`unavailableSeconds`) and of each phase. The app stops its work just
before it writes that file, so `unavailableSeconds` leaves out those few seconds of shutdown. Each
prepare writes one line to `host/prepares.log`. `boot` has the boot marks of the app: the
milliseconds from the start of its process to each part of the start. `previousBoot` has the marks
of the start before it, also the time of the first agent list. Both are `null` with an image that
writes none. A rolled back install has `"result":"rolled-back"`;
the app then runs the old build again, and nothing reports a success.
`journalctl -u openbot-vps-update -u openbot-vps-update-install -u openbot-vps-update-stage` shows what the host did. To restore a
copy by hand, stop the container and put the files of the copy back with
`rsync --archive --numeric-ids <copy>/ <volume folder>/`. `scripts/vps-update-e2e.ts` checks the request
flow, the prepare step, the build rule, the copies and the rollback.

Roll out a new script to each VPS, as root, from an updated checkout of this repository, without
`--recreate` (the container keeps running):

```sh
cd /path/to/pokebots && git pull
sudo BACKUP_NAME="<existing backup name>" docker/vps-update/openbot-vps-update setup
sudo openbot-vps-update status
```

This installs the new script and units, restarts `openbot-vps-update.path` and
`openbot-vps-update-install.path`, and writes `status/capabilities`. The `git pull` alone changes
nothing, because the units run the installed copy in `/usr/local/sbin`. The app and the host roll out in any order: a new app with an old host installs
in the old order, and an old app with a new host sends only `update-install`. The slow, double
disconnect is gone only when both are new. Before reverting to a script without prepare support,
remove `status/capabilities` so the app uses the old install order. A script before 2026-12-22 kept a
mirror of the whole volume (`BACKUP_DIR/openbot-<BACKUP_NAME>-mirror`) and archives of it
(`openbot-<BACKUP_NAME>-<time>.tar.zst`). Nothing uses them now, and `setup` does not delete them.

To undo it: `systemctl disable --now openbot-vps-update.path openbot-vps-update-install.path openbot-vps-update-stage.timer`, remove
`COMPOSE_FILE` from the `.env` of the stack and the requests line from `/etc/fstab`, then
`docker compose up -d`.

### Update automation

`latest` follows the newest published release. The release workflow does not publish a floating
minor tag such as `0.39`, or a separate `stable` tag. For a controlled upgrade, keep an exact
version in your Compose file or `OPENBOT_TAG` in the instance env file.

The [GitHub latest-release API](https://docs.github.com/en/rest/releases/releases#get-the-latest-release)
is the machine-readable source for the newest full release. For example, this read-only command
prints its tag:

```sh
gh api repos/stevmolina/pokebots/releases/latest --jq '.tag_name'
```

Automation can poll that metadata and download an image. Installation needs these checks:

1. Read the release notes and check that the candidate is newer than the running version. Stop on
   an API error or an unexpected tag. Do not substitute `latest` for a failed version lookup.
2. Compare your deployment files with the files at the candidate release tag. Check
   `docker/compose.yaml` and `docker/seccomp.json`. For an instance of `docker/instances`, check
   the `docker/instances/` files too. These files can change between releases; there is no promise
   that an old copy remains sufficient. Stop for operator review when they change. Keep local
   settings.
3. Pull the exact image tag and check its release version and architecture before replacing the
   container. The release workflow publishes the GitHub release before the image tags, so a new
   release can appear while its image is not available yet. A failed pull leaves installation pending.
4. Back up the complete `/data` recovery unit, including the keyring and password file. For an
   instance of `docker/instances`, run `openbot-instance backup <name> --verify`, see
   [Backups](#backups). For a container from `docker/compose.yaml` or `docker run`, stop the
   container, confirm that it stopped, and copy the volume, see [Data](#data). Keep the previous
   complete backup.
5. Replace the container with the chosen image and the same volume and runtime options. For an
   instance of `docker/instances`, set `OPENBOT_TAG` in its env file and run
   `openbot-instance upgrade <name>`. This command takes the lock of the instance, so no backup,
   restore or update from the app runs at the same time. A manual replacement does not take the
   lock. Check `openbot status` and the container log before the upgrade is reported as complete.

An unattended image watcher does not perform these checks or make a consistent backup. Keep the
installation step under operator control unless your own job implements them. A failed upgrade
must not start an older image against the upgraded data. Recovery uses the complete backup with
a compatible release, not an image-tag rollback of the live volume.

## Memory

The container uses the memory guards of a hosted server (see [Memory](hosted-servers.md#memory)).
When free memory is low, new turns wait in the queue and start again when memory is available. A
message from a person starts first. The browser opens no new tab and unloads idle pages sooner.

The memory ceiling is the smaller of the memory of the host and the memory limit of the container
(`--memory`, or `mem_limit` in Compose). Without a limit, the ceiling is the memory of the host. A
fixed number of turns run at the same time: 2 up to 5 GiB of ceiling, 8 up to 10 GiB, and 16 above.
`/dev/shm` and the `tmpfs` folders count toward the limit too. `docker exec openbot openbot status`
shows the ceiling, the free memory, the level (`ok`, `low` or `critical`) and the turn limit.

The guard reads cgroup v2, which current Docker hosts use. On a host with cgroup v1, the container
sees only the memory of the host, so the guard uses it, and the log has one warning.

Main has an OOM score adjustment of 0 in the container, and each process that it starts gets 500.
So when the container is out of memory, the kernel is more likely to stop a provider CLI, an MCP
server or an agent tool than Pokebots. Agent processes also run at nice 10, and at the `critical` level
main stops leftover agent processes, such as the workers of a build whose parent was stopped. See
[agent processes](hosted-servers.md#memory).

## Environment

Pass these with `-e` or the `environment` of the Compose file, never in an image. Agents inherit the
environment of Pokebots, so they can read these values.

| Variable | Use |
| --- | --- |
| `XAI_API_KEY`, `CURSOR_API_KEY`, `CLINE_API_KEY` | A provider API key. |
| `OPENBOT_CODEX_PATH`, `OPENBOT_CLAUDE_PATH`, `OPENBOT_GROK_PATH`, `OPENBOT_OPENCODE_PATH`, `OPENBOT_CURSOR_PATH`, `OPENBOT_CLINE_PATH`, `OPENBOT_KIMI_PATH`, `OPENBOT_DEVIN_PATH`, `OPENBOT_COPILOT_PATH`, `OPENBOT_MISTRAL_PATH`, `OPENBOT_ANTIGRAVITY_PATH`, `OPENBOT_PI_PATH`, `OPENBOT_MUSE_PATH` | Another provider executable. Mount it read-only in the container. |
| `OPENBOT_NIGHT_UPDATE_HOUR` | The hour, 0 to 23 in the time zone of the container, when the automatic install switch installs an update. The window is two hours. The default is 4. A container uses UTC when `TZ` is not set. |
| `OPENBOT_AUTH_API_URL`, `OPENBOT_REMOTE_SIGNAL_URL` | The account server and its connection server. `docker/compose.yaml` and the `docker run` command above set the Pokebots ones. The image alone uses the original OpenBot account server, so always set both. Use other values for a [self-hosted account service](self-hosting.md). |
| `OPENBOT_DISPLAY_SIZE` | The size of the virtual display that computer use reads, as `WIDTHxHEIGHT` from 640x480 to 2576x2576. The default is 1280x800. A value that is not valid writes a warning in `docker logs`, and the container starts with 1280x800. See [Display size](self-hosted-server.md#display-size) for when to use 1920x1080. `docker/instances/compose.yaml` does not pass it, so an instance uses 1280x800. |
| `OPENBOT_SETUP_PAGE_PORT` | A port from 1024 to 65535 for the [setup page](umbrel.md#the-setup-page), which signs the server in from a browser. The Umbrel app sets it. Publish the port only behind a proxy that asks for a password: any client that reaches it can sign in a server that is signed out. |
| `POKEBOTS_TEAM_UDP_PORT_RANGE` | Optional. A range of 16 to 128 UDP ports for the hidden team window, for example `20000-20031`. See [Direct team UDP ports](#direct-team-udp-ports). When it is unset or not valid, the server uses the same ports as before and still uses TURN. |

## Security

- **The Electron sandbox stays on.** `seccomp.json` is the default profile of Docker
  ([moby/profiles](https://github.com/moby/profiles/blob/6fe7deb1b9fb7c0397a4593480d7d22b9ee8caef/seccomp/default.json))
  with one more rule: `clone` and `unshare` without limits on their flags. This lets the container
  make user namespaces, which gives processes in the container more of the kernel to call. The kernel
  still refuses other namespaces to a process that is not in its own user namespace. Do not use
  `seccomp=unconfined`, `--privileged` or `--no-sandbox` instead.
- **Not root.** The image runs as UID 1000. Root owns the release, so agents cannot change it. The
  release has no SUID file. `no-new-privileges` keeps it that way.
- **Agents have full access in the container.** They run commands, change all of `/data` and use the
  network. The container is the boundary. All agents run as UID 1000, so an agent can read the files
  and processes of the other agents, also the API key files of a Vault key that is for other agents.
  Put agents that must not share keys in different containers. Do not mount the Docker socket, your home folder or another
  host folder that agents must not change.
- **Check the image.** Each release image has a build provenance attestation:

  ```sh
  gh attestation verify oci://ghcr.io/stevmolina/pokebots:<version> --repo stevmolina/pokebots
  ```

## How it works

The release workflow (`.github/workflows/release.yml`) builds the image on a runner of each
architecture from the AppImage of that release, after it checks the AppImage against the release
checksums. `docker/Dockerfile` unpacks the AppImage to `/opt/OpenBot/app` and installs the packages
of a self-hosted server from that release. The build needs the named context
`--build-context repo-docker=docker`. The workflow starts and stops each image once, and pushes
the images to GHCR only after the GitHub Release is published.

`tini` is process 1. It starts `resources/hosting/openbot-container` from the release, which checks
that it can make a user namespace, starts D-Bus, two virtual displays and the keyring, and then
becomes Pokebots with `OPENBOT_SERVER=1`. Pokebots shows its windows on `:0`, at 1280x800. The agents
work on `:1`, at the size of `OPENBOT_DISPLAY_SIZE`, which the script names in
`OPENBOT_AGENT_DISPLAY`. Computer Use and remote desktop use `:1`, so they do not show the Pokebots
window. `:1` has a window manager (Openbox, from `openbot-desktop`), which tini adopts as it adopts
Xvfb. On a stop, tini gives the signal to Pokebots and waits for it.
`/opt/OpenBot/hosted/mode` is `container`, so the `openbot` command talks to the control socket and
does not use systemd.

### Layers and download size

A server downloads only the layers that changed. `docker/Dockerfile` puts the image in these layers,
the most stable first. The sizes are approximate compressed sizes of `linux/amd64`.

| Layer | Size | Changes |
| --- | --- | --- |
| Ubuntu | 31 MB | When the pinned base digest changes. |
| Ubuntu packages and the user | 296 MB | Each week, and when `packages.txt` or the package list changes. |
| Electron | 120 MB | When the Electron version changes. |
| Remote desktop, Computer Use driver, voice runtime | 100 MB | When one of these runtimes changes. |
| Dependencies (`app.asar.unpacked/node_modules`) | 30 MB | When a dependency changes. |
| App (`app.asar`, `runner.js`, other resources) | 30 MB | Each commit. |

- Only the server image moves the dependencies out of `app.asar` (`docker/split-app-asar.mjs`). Electron
  checks the integrity of `app.asar` on macOS and Windows, not on Linux.
- A layer keeps its digest when its files are the same. So the build gives all files one fixed time.
  A proof run of the server image workflow builds the image twice and compares the layers.
- The server image workflow keeps the packages layer as `base-<key>` in GHCR. The key has the ISO week,
  so the security updates of Ubuntu come in once a week. Only a build of `main` pushes it.
- The classic image store of Docker downloads all layers from the first changed one. So the weekly
  package update downloads about 600 MB. The containerd image store downloads only the changed layers.
- A release image (`release.yml`) builds its own packages layer. A server that moves to or from it
  downloads that layer again.
- `bun scripts/image-layers-e2e.ts <old> <new>` reports the download between two images from their
  manifests. The server image workflow shows it in the job summary and warns over 80 MB.

## Limits

- Remote desktop and Computer Use need a display. The container has a virtual display for the
  agents, but remote desktop and Computer Use were not tested in it. The arm64 release has no remote desktop runtime.
- Voice prompts are not available: the container has no microphone, and the web app has no voice prompts.
- Gemini signs in on a Google page in the browser of the container. An owner or admin opens it
  with Connect in the app, and signs in through the live view of that page. This needs a release
  with `provider-host-sign-in-v1` on both sides. It was not tested in a container.
- Bitwarden and Vaultwarden connect with an API key and the master password (`bitwarden-connector-v1`).
  The container must reach the vault server over HTTPS. On a host with several instances, the
  firewall blocks private addresses, so a Vaultwarden server on the local network cannot be used.

## Not confirmed

- Tested on Docker Desktop 4.45 (Docker Engine 28.3, `linux/arm64`) with the 0.29.0 AppImage and the
  scripts of this image: the start with the sandbox on, `openbot status`, a restart, a new container
  on the same volume after a kill, a stop that exits with 0, and the messages for a missing seccomp
  profile and for a volume that the user cannot write. The release workflow also starts each image.
- Not tested: a sign-in with `openbot login` in a container, remote use of a container from the app,
  Podman, Kubernetes, rootless Docker, and hosts that restrict user namespaces with AppArmor, such as
  Ubuntu 23.10 or newer. On such a host, the container can need an AppArmor profile that permits
  `userns`.
- Host networking: users report that it makes the connection fast on a local network and on a
  Tailscale tailnet. This was not tested here. On a public Ubuntu 24.04 VPS with Docker 29, the
  bridge network connected in 2.0 to 2.6 s and host networking in 2.0 to 2.4 s.
- The two displays of the entrypoint were tested with a stand-in for Pokebots: `:0` is 1280x800 and
  `:1` has the display size. Computer Use and remote desktop on `:1` were not tested.
- The Openbox desktop on `:1` was tested in Ubuntu 24.04 and 26.04 containers (arm64) with the
  steps of `openbot-container` and a stand-in for Pokebots: the background, the menu, the terminal
  and the file manager, focus, Alt+Tab, Alt+F4, title bar drag, maximize, the close button, and a
  restart after a kill. The image itself was not built with it.
- Not tested: a Codex agent with Workspace only access in a container. Codex runs its commands in
  bubblewrap, which mounts its root in a user namespace. The seccomp profile allows `mount` only with
  `CAP_SYS_ADMIN` and always refuses `pivot_root`, and the `docker-default` AppArmor profile refuses
  `mount`, so these commands can fail. A user report confirms the failure
  (`bwrap: Failed to make / slave: Operation not permitted`, #9694). The chat then shows a warning
  that tells the user to choose Ask first or Full access. Agents with these two options do not use
  bubblewrap.
