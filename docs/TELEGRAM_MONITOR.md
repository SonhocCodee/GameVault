# Telegram alerts for GameVault

## Install from the project root

Use PowerShell 7, Node 22.14 or later, npm, RTK, the project dependencies and the ignored root .env.cloudflare file. CLOUDFLARE_API_TOKEN_DB needs access to the API account, D1 and Worker deployments. Use a dedicated private bot created with [BotFather](https://t.me/BotFather) using /newbot. Never paste credentials into chat or source files.

```powershell
rtk pwsh -NoProfile -File scripts/install-telegram.ps1
```

Enter the bot token at the masked prompt. Open the printed bot link, press Start, send the one-time pairing code privately and press Enter in PowerShell. Use a new bot without a webhook or competing poller. Pairing reads recent updates and may discard older ones.

The installer verifies the API account, applies only the idempotent 0051 schema if absent, deploys game-vault-telegram with a one-minute cron and an authenticated Telegram webhook, and uploads both Telegram secrets. On a fresh setup it enables all four alerts, starts after the current highest bug ID, and queues a connection test. The regular release can safely replay 0051.

Send /start in the paired private chat for a keyboard. Commands include /status, /bugs, /bug 12, /images, /scan, /users, /stats, /report, /settings and /help. The Worker verifies the webhook header and both private chat and sender IDs. The settings command is read-only. A scan request schedules a pass on the next tick or returns current progress. The webhook registers automatically on a scheduled tick. If changing the bot token manually, clear the webhook field in the monitor state to trigger registration again.

Use -DryRun to bundle without deployment or -Survey to read production counts without changing data. No running PC is required after installation.

## Admin and operations

Ship the API and admin changes in the normal production release. This enables the [Telegram tab](https://gametracking.id.vn/admin/?tab=telegram) and recording of handler 5xx responses. Until then, the standalone monitor already checks the public health endpoint, bug reports and artwork. Use the tab to send a test, change subscriptions or choose a daily hour in Vietnam time. The digest runs on the first tick at or after that hour, including a late first activation. The test status refreshes every ten seconds while pending.

If a test never arrives, check the scheduled Worker logs, trigger, D1 bindings and the two secrets TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID. New triggers may take time to propagate. Re-run setup to rotate the token or pair again. To pause, disable all subscriptions. To stop scheduled invocations entirely remove the monitor trigger in Cloudflare and keep the D1 tables for the admin UI. A future deploy restores the configured trigger.

## Workload and limits

- One invocation per minute. Idle ticks use one read and skip writes between checkpoints. Healthy API probes run every five minutes. A failed probe triggers minute-by-minute checks until recovery. Two consecutive failures trigger an alert, followed by one recovery message. Handler 5xx errors in two separate minutes within five minutes trigger a warning with a 30-minute cooldown. A shared D1, Cloudflare or Telegram outage can prevent delivery.
- Five new reports per minute, in ID order. The bot sends the display name, title, severity, timestamp, version and attachment indicator. Logs, descriptions, emails and screenshots stay out of the payload. Delivery retries may duplicate a message if Telegram accepts it before the checkpoint fails.
- Eight games every five minutes in key order, with metadata lookups grouped by D1 shard. Each pass starts six hours after the previous start or after completion if slower. Missing URLs need no retry. Broken links get three additional checks at one-minute intervals. The monitor checks internal metadata and external HTTP availability, without decoding images. Unchanged issues stay suppressed until recovery. Image messages are grouped at most once every 30 minutes with up to five examples. Counts reflect the latest scan and can include the same game in both categories.
- Run `rtk node --test tests/telegram-monitor.test.js` for the local SQLite simulation. At 428 games with three incomplete entries and one local image store, 1,440 ticks produced 288 probes, 2,479 SQL statements and 579 row changes. Statement counts differ from billable rows. Real usage depends on retries, traffic, image shards and indexes. Check account-wide D1 and Workers usage after the first day.
