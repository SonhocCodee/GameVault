param(
    [Parameter(Mandatory = $true)]
    [string]$RuntimeDir
)

$ErrorActionPreference = 'Stop'

$helperPath = Join-Path $RuntimeDir 'fps-helper.ps1'
$launcherPath = Join-Path $RuntimeDir 'fps-launcher.vbs'
$configPath = Join-Path $RuntimeDir 'fps-task.json'

if (-not (Test-Path $helperPath)) {
    exit 1
}

if (Test-Path $launcherPath) {
    $execute = 'wscript.exe'
    $argument = "//nologo `"$launcherPath`" `"$helperPath`" `"$configPath`""
} else {
    $execute = 'powershell.exe'
    $argument = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$helperPath`" -ConfigFile `"$configPath`""
}

$action = New-ScheduledTaskAction -Execute $execute -Argument $argument
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 24)

Register-ScheduledTask -TaskName 'GameVaultFPS' -Action $action -Principal $principal -Settings $settings -Force | Out-Null
exit 0
