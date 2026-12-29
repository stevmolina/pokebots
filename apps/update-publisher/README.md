# Pokebots update publisher

This Worker at `https://publish.pokebots.xyz` writes the update files to the R2 bucket
`pokebots-updates`. Phones and computers read them from `https://updates.pokebots.xyz`. GitHub Actions
needs no storage key: each job sends its short-lived OIDC token.

The Worker does not have the signing key of the update channel. It checks the shape and the sequence
of the channel file, not the signature. Clients must check the signature.

## Routes

Each request has `Authorization: Bearer <GitHub OIDC token>` with the audience `pokebots-updates`.

| Route | Answer |
| --- | --- |
| `POST /missing` | Body `{"keys":["files/<sha256>.zst"]}`, 1000 keys maximum. Answers `{"missing":[...]}`. |
| `PUT /files/<sha256>.zst` | `201`. `200` when the file exists; it does not change. 90 MB maximum. |
| `PUT /commits/<commit>.json` | `201`. `200` when the same body exists, `409` when a different one exists. |
| `PUT /channels/main.json` | Body `{"keyId","payload","signature"}`; `payload` is base64 JSON with `sequence` and `commit`. `200` when the sequence is higher than the stored one, or the body is equal. Else `409`. |

All other paths answer `404`, and all other methods `405`. JSON bodies are 2 MB maximum. A request
with a body needs `Content-Length`.

## Token

The token must be a RS256 token from GitHub for the repository `stevmolina/pokebots` (by ID), the ref
`refs/heads/main`, the environment `pokebots-updates`, a `push` or `workflow_dispatch` event and the
workflow `.github/workflows/update-manifest.yml`. A refused request gets `401` or `403` with no
detail. The log has the name of the claim that failed, never the token.

## Checks

```bash
bun run typecheck:publisher
bun run test:update-publisher
```

The test runs the Worker in `wrangler dev` with a local bucket and a local key server, and writes
`.openbot-build/update-publisher-e2e/report.json`.

## Deployment

A person deploys with `bun run --cwd apps/update-publisher deploy`. The bucket `pokebots-updates` must
exist. The first deploy makes the DNS record of the custom domain.
