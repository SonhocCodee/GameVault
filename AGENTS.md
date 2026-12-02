# Cloudflare deployment targets

- The production API Worker `game-vault-worker` and D1 database `game-vault-d1` use the account and database IDs pinned in the root `wrangler.toml`.
- The zone `gametracking.id.vn` and its landing Worker in `status-worker/` are managed in a separate Cloudflare account. The `CF_ACCOUNT_ID` variable inside that Worker's configuration identifies the API account for metrics.
- Before using Cloudflare MCP for a write, check the connection with `whoami`, confirm the target account through `GET /accounts` and verify the intended resource within that account. Pass the verified `account_id` on every account-scoped call. If the connection lacks access to the target, request authorization for that account instead of using another one.
- Before running remote Wrangler commands, verify that `wrangler whoami` lists the intended account. For domain work, verify the account that owns the zone before changing DNS or deploying the landing Worker.
