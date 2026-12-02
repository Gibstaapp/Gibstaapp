# The PC's daily job (see server/src/pc-daily.ts). Uses its own copy of the code (S:\Gibstaapp-pc, always the latest main), so
# whatever is open in other folders is never touched. Logs go to S:\Gibstaapp-pc\server\data\logs\pc-daily-<date>.log.
$ErrorActionPreference = 'Continue'
# Low priority (child processes inherit it) so the job never slows a game or anything else running on this PC.
(Get-Process -Id $PID).PriorityClass = 'BelowNormal'
$repo = 'S:\Gibstaapp-pc'
Set-Location $repo
$log = Join-Path $repo ("server\data\logs\pc-daily-" + (Get-Date -Format 'yyyy-MM-dd') + ".log")
New-Item -ItemType Directory -Force (Split-Path $log) | Out-Null
"[$(Get-Date -Format 'h:mm tt')] starting" | Out-File $log -Append -Encoding utf8
git fetch --quiet origin 2>&1 | Out-File $log -Append -Encoding utf8
$before = git rev-parse HEAD
git checkout --quiet --detach origin/main 2>&1 | Out-File $log -Append -Encoding utf8
if ((git rev-parse HEAD) -ne $before -or -not (Test-Path node_modules)) { npm ci --silent 2>&1 | Out-File $log -Append -Encoding utf8 }
npm run pc-daily -w server 2>&1 | Out-File $log -Append -Encoding utf8
"[$(Get-Date -Format 'h:mm tt')] finished (exit $LASTEXITCODE)" | Out-File $log -Append -Encoding utf8
