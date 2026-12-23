#requires -Version 7.0
param([switch]$Survey, [switch]$DryRun)
$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '..')
$previous = $env:CLOUDFLARE_API_TOKEN
try {
    $rtk = (Get-Command rtk -ErrorAction SilentlyContinue).Source
    if (!$rtk) { $rtk = "$HOME/bin/rtk.exe" }
    $entry = Get-Content -LiteralPath .env.cloudflare | Where-Object { $_ -match '^\s*CLOUDFLARE_API_TOKEN_DB\s*=' } | Select-Object -First 1
    if (!$entry) { throw 'Missing CLOUDFLARE_API_TOKEN_DB in .env.cloudflare' }
    $env:CLOUDFLARE_API_TOKEN = ($entry -split '=',2)[1].Trim().Trim('"').Trim("'")
    if (!$env:CLOUDFLARE_API_TOKEN) { throw 'Empty Cloudflare token' }
    $cli = @('proxy','npx.cmd','--yes','wrangler@4.172.1')
    $config = @('--config','wrangler.telegram.toml')
    function Invoke-MonitorWrangler {
        & $rtk @cli @args @config
        if ($LASTEXITCODE) { throw 'Wrangler failed. Installation stopped.' }
    }
    if ($DryRun) { Invoke-MonitorWrangler deploy --dry-run; return }
    $account = (Select-String -Path wrangler.toml -Pattern '^account_id = "([a-f0-9]{32})"').Matches[0].Groups[1].Value
    $who = Invoke-MonitorWrangler whoami | Out-String
    if (!$account -or !$who.Contains($account) -or !(Get-Content wrangler.telegram.toml -Raw).Contains($account)) {
        throw 'Cannot verify production API account'
    }
    if ($Survey) {
        Invoke-MonitorWrangler d1 execute game-vault-d1 --remote --command 'SELECT COUNT(*) AS games, SUM(CASE WHEN IFNULL(cover_url,'''')='''' OR IFNULL(banner_url,'''')='''' THEN 1 ELSE 0 END) AS incomplete, (SELECT COUNT(*) FROM bug_reports) AS bugs FROM game_covers' --json
        return
    }
    $token = Read-Host 'Paste the private bot token from BotFather' -MaskInput
    if ($token -notmatch '^\d+:[\w-]+$') { throw 'Invalid bot token' }
    function Invoke-PairingRequest([string]$method) {
        try {
            $response = Invoke-RestMethod -Uri "https://api.telegram.org/bot$token/$method" -MaximumRedirection 0 -TimeoutSec 15 -Verbose:$false -Debug:$false
            if (!$response.ok) { throw 'Invalid response' }
            return $response.result
        } catch { throw 'Telegram failed. Check the token and use a dedicated bot without a webhook.' }
    }
    $bot = Invoke-PairingRequest 'getMe'
    $hook = Invoke-PairingRequest 'getWebhookInfo'
    if ($hook.url) { throw 'This bot already has a webhook. For the installed bot, open Telegram and send /start. To replace it use a fresh dedicated bot.' }
    $code = [guid]::NewGuid().ToString('N').Substring(0,12)
    Write-Host "Open https://t.me/$($bot.username) and press Start. Send this exact message to the bot in a private chat: $code"
    $null = Read-Host 'Press Enter after sending'
    $pair = @(Invoke-PairingRequest 'getUpdates?limit=100&offset=-100' | Where-Object {
        $_.message.chat.type -eq 'private' -and $_.message.text -ceq $code
    })
    if ($pair.Count -ne 1) { throw 'Pairing message not found or ambiguous. Run setup again.' }
    Write-Host 'Installing the monitor in the production API account. First install enables all alerts and the 08:00 Vietnam digest.'
    $existing = Invoke-MonitorWrangler d1 execute game-vault-d1 --remote --command "SELECT COUNT(*) AS installed FROM sqlite_master WHERE type='table' AND name='telegram_monitor'" --json | ConvertFrom-Json
    if ($null -eq $existing.results.installed) { throw 'Could not verify monitor schema.' }
    if (!$existing.results.installed) {
        Invoke-MonitorWrangler d1 execute game-vault-d1 --remote --file worker/migrations/0051_telegram.sql --yes
    }
    Invoke-MonitorWrangler deploy
    $secrets = @{ TELEGRAM_BOT_TOKEN=$token; TELEGRAM_CHAT_ID=[string]$pair[0].message.chat.id } | ConvertTo-Json -Compress
    $secrets | & $rtk @cli secret bulk @config
    if ($LASTEXITCODE) { throw 'Secret upload failed.' }
    $enable = @"
UPDATE telegram_monitor SET bugs=1, images=1, api=1, daily=1,
state=json_set(state,'$.bug',COALESCE((SELECT MAX(id) FROM bug_reports),0))
WHERE id=1 AND heartbeat=0 AND bugs=0 AND images=0 AND api=0 AND daily=0
"@
    Invoke-MonitorWrangler d1 execute game-vault-d1 --remote --command ($enable -replace '\r?\n',' ') --json | Out-Null
    Invoke-MonitorWrangler d1 execute game-vault-d1 --remote --command "UPDATE telegram_monitor SET state=json_remove(state,'$.webhook'),test=1,test_at=unixepoch()*1000,result='' WHERE id=1" --json | Out-Null
    Write-Host 'Test queued. Check Telegram in about one minute. Existing preferences were preserved.'
    Write-Host 'After the API release, manage alerts at https://gametracking.id.vn/admin/?tab=telegram'
} finally {
    $env:CLOUDFLARE_API_TOKEN = $previous
    Pop-Location
}
