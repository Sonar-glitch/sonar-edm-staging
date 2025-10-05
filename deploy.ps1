param(
  [string]$CommitMessage = 'feat: consolidated ui + freshness dedupe + non-music suppression',
  [switch]$SkipTests,
  [switch]$NoVerify,
  [switch]$DryRun,
  [switch]$NoTag,
  [string]$TagPrefix = 'deploy',
  [string]$HerokuRemote = 'heroku-staging',
  [switch]$ForcePush,
  [switch]$NoBuildInfo,
  [switch]$SkipSmoke,
  [string]$SmokeUrl = 'https://sonar-edm-staging-ef96efd71e8e.herokuapp.com',
  [switch]$SkipSchemaAssert,
  [string]$SessionCookie = ''
)

$ErrorActionPreference = 'Stop'
$repo = 'c:/sonar/users/sonar-edm-user'
if (-not (Test-Path $repo/.git)) { Write-Error "Repo not found at $repo" }

function Write-Section { param([string]$Title) Write-Host "`n=== $Title ===" -ForegroundColor Cyan }
function Invoke-Step {
  param(
    [string]$Name,
    [scriptblock]$Action,
    [switch]$AllowFail
  )
  Write-Host "➡️  $Name" -ForegroundColor Yellow
  try {
    & $Action
    if ($LASTEXITCODE -and $LASTEXITCODE -ne 0) { throw "ExitCode $LASTEXITCODE" }
    Write-Host "✅ $Name succeeded" -ForegroundColor Green
  } catch {
    Write-Host "❌ $Name failed: $_" -ForegroundColor Red
    if (-not $AllowFail) { throw }
  }
}

Write-Section 'Preflight'
$branch = (git -C $repo rev-parse --abbrev-ref HEAD).Trim()
if (-not $branch) { Write-Error 'Unable to determine current branch.' }
if ($branch -eq 'HEAD') { Write-Error 'Detached HEAD state – aborting for safety.' }
Write-Host "Current branch: $branch"

# Fetch to ensure remote knowledge (best-effort)
Invoke-Step -Name 'git fetch --prune' -Action { git -C $repo fetch --prune } -AllowFail

# Ensure remote exists
$_remoteUrl = git -C $repo remote get-url $HerokuRemote 2>$null
if (-not $_remoteUrl) {
  Write-Host "⚠️ $HerokuRemote remote missing. Add it like:"
  Write-Host "git -C $repo remote add $HerokuRemote https://git.heroku.com/sonar-edm-staging.git"
  exit 2
}

Write-Section 'Stage & Commit'
& git -C $repo add .
$needCommit = git -C $repo status --porcelain
if ($needCommit) {
  Write-Host "📝 Committing: $CommitMessage"
  & git -C $repo commit -m $CommitMessage
} else {
  Write-Host '✅ Nothing new to commit.'
}

# Generate build-info BEFORE tagging so commit includes file (unless opted out)
if (-not $NoBuildInfo) {
  Write-Section 'Build Info'
  $short = (git -C $repo rev-parse --short HEAD).Trim()
  $now = Get-Date
  $buildInfo = [ordered]@{
    timestamp = $now.ToString('s')
    unixEpoch = [int][double]::Parse((Get-Date -Date $now.ToUniversalTime() -UFormat %s))
    branch = $branch
    commit = $short
    commitMessage = $CommitMessage
    user = $env:USERNAME
    machine = $env:COMPUTERNAME
    adaptiveScoringMode = $true
    dryRun = [bool]$DryRun
  } | ConvertTo-Json -Depth 5
  $buildInfoPath = Join-Path $repo 'build-info.json'
  $existing = if (Test-Path $buildInfoPath) { Get-Content $buildInfoPath -Raw } else { '' }
  if ($existing -ne $buildInfo) {
    $buildInfo | Set-Content -Path $buildInfoPath -Encoding UTF8
    & git -C $repo add build-info.json
    if (git -C $repo status --porcelain | Select-String 'build-info.json') {
      & git -C $repo commit -m 'chore: update build-info'
    }
    Write-Host "🧾 build-info.json updated." -ForegroundColor Green
  } else {
    Write-Host '🧾 build-info.json unchanged.'
  }
}

# Optional verification / tests
if (-not $SkipTests -and -not $NoVerify) {
  Write-Section 'Verification'
  $packageJson = Get-Content (Join-Path $repo 'package.json') -Raw
  if ($packageJson -match 'verify:events:auto') {
  Invoke-Step -Name 'npm run verify:events:auto' -Action { npm --prefix $repo run verify:events:auto }
  } else { Write-Host 'ℹ️  verify:events:auto script not found.' }
  if ($packageJson -match 'regression:report:ci') {
  Invoke-Step -Name 'npm run regression:report:ci' -Action { npm --prefix $repo run regression:report:ci } -AllowFail
  }
} else {
  Write-Host '⏭️  Verification & tests skipped.'
}

# Tagging (only if not disabled & not dry-run)
$tagName = $null
if (-not $NoTag) {
  $short = (git -C $repo rev-parse --short HEAD).Trim()
  $ts = Get-Date -Format 'yyyyMMdd-HHmmss'
  $tagName = "$TagPrefix/$ts-$short"
  if ($DryRun) {
    Write-Host "🏷️  (dry-run) Would create tag: $tagName"
  } else {
    if (git -C $repo tag --list | Select-String -SimpleMatch $tagName) {
      Write-Host "⚠️  Tag $tagName already exists; skipping." -ForegroundColor Yellow
    } else {
  Invoke-Step -Name "git tag $tagName" -Action { git -C $repo tag -a $tagName -m "Deploy $tagName" }
  Invoke-Step -Name "git push origin $tagName" -Action { git -C $repo push origin $tagName } -AllowFail
    }
  }
} else {
  Write-Host '🏷️  Tagging disabled.'
}

Write-Section 'Deploy Push'
if ($DryRun) {
  Write-Host "🚀 (dry-run) Would push $branch to $HerokuRemote main." -ForegroundColor Magenta
  Write-Host '🎉 Dry-run complete.'
  exit 0
}

$pushArgs = if ($ForcePush) { 'push', $HerokuRemote, 'HEAD:main', '--force-with-lease' } else { 'push', $HerokuRemote, 'HEAD:main' }
Write-Host "🚀 Pushing to $HerokuRemote (branch -> main)..."
& git -C $repo @pushArgs
if ($LASTEXITCODE -ne 0) { Write-Error 'Push failed. Run `heroku login` then retry.' }

Write-Host '🎉 Deploy step finished.'

if (-not $SkipSmoke -and -not $DryRun) {
  Write-Section 'Smoke Test'
  # Adjusted path: scripts now referenced directly under repo root
  $smoke = Join-Path $repo 'scripts/smoke_staging.ps1'
  if (-not (Test-Path $smoke)) {
    Write-Host 'ℹ️  Smoke script missing; skipping.' -ForegroundColor Yellow
  } else {
    try {
  pwsh -NoProfile -ExecutionPolicy Bypass -File $smoke -BaseUrl $SmokeUrl -SessionCookie $SessionCookie
    } catch {
      Write-Host '❌ Smoke test failed: ' $_ -ForegroundColor Red
      Write-Host '⚠️  Deployment pushed but smoke failed. Investigate above output.' -ForegroundColor Yellow
      exit 3
    }
  }
} else {
  Write-Host '⏭️  Smoke tests skipped.'
}

Write-Host '✅ All steps complete.'

if (-not $SkipSchemaAssert -and -not $DryRun) {
  Write-Section 'Schema Assertion'
  # Adjusted path: schema assertion script in scripts/
  $schemaScript = Join-Path $repo 'scripts/assert_recommendations_schema.js'
  if (Test-Path $schemaScript) {
    $env:RECS_URL = "$SmokeUrl/api/events/recommendations?adaptive=1"
    if ($SessionCookie) { $env:SCHEMA_COOKIE = $SessionCookie } else { Remove-Item env:SCHEMA_COOKIE -ErrorAction SilentlyContinue }
    Write-Host "ℹ️  Schema target: $env:RECS_URL" -ForegroundColor Cyan
    node $schemaScript || Write-Error 'Schema assertion failed.'
    Remove-Item env:RECS_URL -ErrorAction SilentlyContinue
    Remove-Item env:SCHEMA_COOKIE -ErrorAction SilentlyContinue
  } else { Write-Host 'ℹ️  Schema script missing; skipping.' }
}
