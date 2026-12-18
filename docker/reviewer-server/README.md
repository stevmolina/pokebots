# Reviewer server

Field Guide explains a fictional walking trail. Field Notes counts birds. Week Planner suggests
when to walk. Each has one sample conversation, workspace instructions and sample files.
New answers use a local model. No real workspace, account credentials or model keys go in the seed.

## Set up

Use a host with a recent Docker Engine and Compose that support isolated bridge gateways and
`gw_priority`. The external `openbot` bridge must already block access to the host, private
destinations and other instances as described in the instance setup. Check those rules before
starting. This stack does not install or change firewall rules.

1. Prepare a new named volume `reviewer-server_reviewer-data` and an external model volume
   `reviewer-model-1218`. Use a new empty directory for the seed. From the repository root run
   `python3 scripts/reviewer-server-seed.py --data /path/to/empty-dir`. Copy the directory contents
   including hidden files into the empty data volume with owner 1000 and group 1000.
   On first boot Pokebots migrates the sample database from the release baseline.
2. Place [Qwen2.5 1.5B Instruct Q4_K_M](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/91cad51170dc346986eccefdc2dd33a9da36ead9/qwen2.5-1.5b-instruct-q4_k_m.gguf)
   in the model volume as `demo.gguf`. Verify SHA-256
   `6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e` before starting.
3. From this folder run `docker compose config --quiet`, then `docker compose up -d`.
   Both images are pinned. The server downloads the Codex runtime into its own volume.
   Wait for inference to be healthy. Its private endpoint is `http://inference:8080/v1`.
4. Use a fresh demo account only. Pipe the single-use claim from the
   [account service](../../docs/self-hosted-server.md#sign-in-with-a-server-claim) directly to
   `./login.sh` over standard input. Keep the service admin token off this stack.
   The optional `identity.env` file sets only the server display name. Check the owner
   and online status privately with `docker compose exec openbot openbot status`.
5. Sign in normally on a clean phone. Check that the only server is Reviewer, then ask
   Field Notes how many birds it counted. The sample has 4 herons and 12 ducks.

The local Codex configuration sends requests to llama.cpp. It uses workspace-only access on Linux.
The app uses the normal account and signal services. Only the app can reach the internet.
The model sees the private bridge and its read-only weights. No service publishes a port.
Both containers have read-only root filesystems. The demo has no host tools or shared data.
Run `docker compose stop` to take it offline while preserving the dedicated volumes.
Mailbox access is managed separately.

## Check the seed

Run `python3 scripts/reviewer-server-e2e.py`. It checks the deployment definition, refusal of
live or nonempty data paths, the saved model configuration, and sample content. It does not
start Docker, sign in, or send messages.
