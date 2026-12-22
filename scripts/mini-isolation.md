# Disposable Mini runtime

Use a dedicated Linux VM with Docker, cgroup v2, ext4 tools and loop device support. Run these commands as root. Pull the test image in the VM before the test. The E2E script uses BusyBox 1.37 and starts two instances. Keep at least 10 GB free for their data disks.

```sh
mkdir -p .openbot-build
docker pull busybox:1.37
scripts/mini-isolation-e2e >.openbot-build/mini-isolation.json
```

The test stops its instances when it exits and keeps their disks. If provisioning fails, inspect the partial directory before retrying with a new name. The runtime does not overwrite an existing tenant directory.

Use `mini-isolation provision NAME sha256:IMAGE_ID` with a local image that the operator trusts. Use `start`, `stop`, `suspend`, `resume`, or `status` with the name. Suspension stops the container and prevents a new start. Resume clears suspension and leaves the container stopped. The terminal output from `status` contains the suspension and run states in JSON.

The runtime gives each instance an ext4 data disk, a read-only root, one shared CPU, 2 GB of memory without swap, and a limit of 512 processes. The data disk reserves 5 GB on the VM. Filesystem metadata reduces the space available to the instance. Temporary files count toward memory and Docker logs have a separate size limit. The container network has loopback only.

For work submitted by a trusted controller, call `mini-lifecycle wake NAME SOURCE EVENT_ID` before dispatch. A request, message or routine holds the instance awake until the controller calls `mini-lifecycle complete NAME EVENT_ID`. The controller must keep the event payload and manage retries. When the scheduler calls `mini-lifecycle idle NAME SECONDS`, the script stops a Mini only after its active event list is empty and the idle interval has elapsed. An event left incomplete holds the Mini awake so the idle scheduler cannot interrupt the work.

Use this pilot to validate the runtime limits and lifecycle. Live provisioning requires network policy and stronger tenant isolation. Signal, provider access, and application readiness are outside this offline test. An operator controls suspension in this pilot.
