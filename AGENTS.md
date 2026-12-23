# Cloudflare deployment targets

- Ask the user before deploying D1-related changes or applying production migrations. An explicit request to deploy counts as approval for that scope. Once approved, read the appropriate token from the ignored root `.env.cloudflare` as described below.

- Before a production API Worker deploy, fetch origin and verify the deployment commit includes the latest origin/dev and origin/main. Build both admin and community assets from that commit. Push deployment changes before publishing so the next tag-based release includes them. Verify the deployed asset hashes on gametracking.id.vn/admin/ after publishing.

- For Wrangler, first load the appropriate token from the ignored root file `.env.cloudflare` into the process-local `CLOUDFLARE_API_TOKEN`. Use `CLOUDFLARE_API_TOKEN_DB` for the production API Worker and D1. Use `CLOUDFLARE_API_TOKEN_WEB` for the landing Worker and zone. Verify the account with that token before remote work. Never print or commit token values.

- The production API Worker `game-vault-worker` and D1 database `game-vault-d1` use the account and database IDs pinned in the root `wrangler.toml`.
- The zone `gametracking.id.vn` and its landing Worker in `status-worker/` are managed in a separate Cloudflare account. The `CF_ACCOUNT_ID` variable inside that Worker's configuration identifies the API account for metrics.
- Before using Cloudflare MCP for a write, check the connection with `whoami`, confirm the target account through `GET /accounts` and verify the intended resource within that account. Pass the verified `account_id` on every account-scoped call. If the connection lacks access to the target, request authorization for that account instead of using another one.
- Before running remote Wrangler commands, verify that `wrangler whoami` lists the intended account. For domain work, verify the account that owns the zone before changing DNS or deploying the landing Worker.
