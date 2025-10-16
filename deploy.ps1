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
  [string]$SessionCookie = '',
  [string]$SessionCookieFile = '',
  [switch]$SkipAuthGate,
  # --- Optional Index Audit Controls ---
  [switch]$RunIndexAudit,
  [string]$MongoUri = '',
  [switch]$IndexAuditApply,
  [int]$IndexAuditMaxDrop = 0,
  [int]$IndexAuditFailThreshold = 0
)

$ErrorActionPreference = 'Stop'
$repo = 'c:/sonar/users/sonar-edm-user'
# Allow cookie file as safer alternative to inline long string
if ($SessionCookieFile -and (Test-Path $SessionCookieFile)) {
  try { $SessionCookie = Get-Content -Path $SessionCookieFile -Raw } catch { Write-Host "⚠️ Could not read SessionCookieFile $SessionCookieFile : $_" -ForegroundColor Yellow }
}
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

# Ensure required dynos are scaled (Heroku CLI must be installed and logged in)
Write-Section 'Scale Dynos'
try {
  $herokuCli = Get-Command heroku -ErrorAction SilentlyContinue
  if ($null -eq $herokuCli) {
    Write-Host 'ℹ️  Heroku CLI not found; skipping dyno scale step.' -ForegroundColor Yellow
  } else {
    # Derive app name from remote URL (https://git.heroku.com/<app>.git)
    $_remoteUrl = git -C $repo remote get-url $HerokuRemote 2>$null
    if ($_remoteUrl) {
      $appMatch = [regex]::Match($_remoteUrl, 'git\.heroku\.com/([^\.]+)\.git$')
      if ($appMatch.Success) {
        $appName = $appMatch.Groups[1].Value
        Write-Host ("🔧 Scaling dynos for app {0}" -f $appName) -ForegroundColor Cyan
        heroku ps:scale worker=1 -a $appName | Out-Null
        Write-Host '✅ Worker dyno scaled to 1' -ForegroundColor Green
      } else {
        Write-Host ("⚠️  Could not parse app name from remote URL: {0}; skipping scale." -f $_remoteUrl) -ForegroundColor Yellow
      }
    } else {
      Write-Host '⚠️  No Heroku remote URL found; skipping scale.' -ForegroundColor Yellow
    }
  }
} catch {
  Write-Host "⚠️  Dyno scale step encountered an error: $_" -ForegroundColor Yellow
}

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

Write-Host 'ℹ️ Core deploy steps finished; proceeding to gates.'

# Optional: Kick a Spotify refresh for the authenticated user (requires a valid session cookie)
try {
  if ($SessionCookie -and -not $DryRun) {
    Write-Section 'Post-deploy Refresh (Spotify)'
    $refreshUrl = "$SmokeUrl/api/user/refresh-provider"
    $body = '{"provider":"spotify"}'
    $headers = @{ 'Content-Type' = 'application/json'; 'Cookie' = $SessionCookie }
    Write-Host ("▶️  POST {0}" -f $refreshUrl) -ForegroundColor Cyan
    $resp = Invoke-WebRequest -Uri $refreshUrl -Method Post -Headers $headers -Body $body -UseBasicParsing -ErrorAction Stop
    Write-Host ("✅ Refresh queued: HTTP {0}" -f $resp.StatusCode) -ForegroundColor Green
  } else {
    Write-Host 'ℹ️  No session cookie provided; skipping post-deploy refresh trigger.' -ForegroundColor Yellow
  }
} catch {
  Write-Host "⚠️  Post-deploy refresh failed (non-fatal): $_" -ForegroundColor Yellow
}

# Authenticated Quality Gate (if cookie provided)
$ranAuthGate = $false
if ($SessionCookie -and -not $SkipAuthGate -and -not $DryRun) {
  Write-Section 'Authenticated Quality Gate'
  $authGate = Join-Path $repo 'scripts/auth_quality_gate.ps1'
  if (Test-Path $authGate) {
    try {
      # Pass skip switches through so we don't duplicate smoke/schema if already skipped intentionally
      $argsList = @()
      $argsList += '-BaseUrl'; $argsList += $SmokeUrl
      $argsList += '-Cookie'; $argsList += $SessionCookie
      if ($SkipSmoke) { $argsList += '-SkipSmoke' }
      if ($SkipSchemaAssert) { $argsList += '-SkipSchema' }
      pwsh -NoProfile -ExecutionPolicy Bypass -File $authGate @argsList
      if ($LASTEXITCODE -ne 0) { Write-Error "Authenticated quality gate failed (exit $LASTEXITCODE)" }
      else { $ranAuthGate = $true }
    } catch {
      Write-Host "❌ Auth quality gate error: $_" -ForegroundColor Red
      throw
    }
  } else {
    Write-Host 'ℹ️  auth_quality_gate.ps1 missing; skipping auth gate.' -ForegroundColor Yellow
  }
}

# Standalone schema assertion only if not run via auth gate
if (-not $SkipSchemaAssert -and -not $DryRun -and -not $ranAuthGate) {
  Write-Section 'Schema Assertion'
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

# ------------------------------------------------------------
# Optional Mongo Index Audit (post deploy, after gates)
# ------------------------------------------------------------
if ($RunIndexAudit -and -not $DryRun) {
  Write-Section 'Mongo Index Audit'
  # Auto-discover Mongo URI if not explicitly provided: env var MONGO_URI, then secret files
  if (-not $MongoUri) {
    if ($env:MONGO_URI) { $MongoUri = $env:MONGO_URI }
    elseif ($env:MONGODB_URI) { $MongoUri = $env:MONGODB_URI }
    elseif (Test-Path (Join-Path $repo '.secrets/mongo-uri.txt')) { $MongoUri = Get-Content (Join-Path $repo '.secrets/mongo-uri.txt') -Raw }
    elseif (Test-Path (Join-Path $repo 'mongo-uri.txt')) { $MongoUri = Get-Content (Join-Path $repo 'mongo-uri.txt') -Raw }
  elseif (Test-Path (Join-Path (Split-Path $repo -Parent) 'sonar-meta/mongo-uri.txt')) { $MongoUri = Get-Content (Join-Path (Split-Path $repo -Parent) 'sonar-meta/mongo-uri.txt') -Raw }
    elseif (Test-Path (Join-Path (Split-Path $repo -Parent) '.env')) {
      # Fallback: parse root .env file one level up from user directory (c:/sonar/.env)
      $rootEnv = Get-Content (Join-Path (Split-Path $repo -Parent) '.env') -Raw
      $normalized = ($rootEnv -replace "`r","")
      $match = [regex]::Match($normalized, '(?m)^MONGODB_URI=([^\n]+)')
      if ($match.Success) { $MongoUri = ($match.Groups[1].Value.Trim().Trim('"') -replace '\s','') }
    }
    # Additional fallback: repository root (two levels up)
    if (-not $MongoUri) {
      $repoRoot = (Split-Path (Split-Path $repo -Parent) -Parent)
      if (Test-Path (Join-Path $repoRoot 'sonar-meta/mongo-uri.txt')) { $MongoUri = Get-Content (Join-Path $repoRoot 'sonar-meta/mongo-uri.txt') -Raw }
      elseif (Test-Path (Join-Path $repoRoot '.env')) {
        $rootEnv2 = Get-Content (Join-Path $repoRoot '.env') -Raw
        $normalized2 = ($rootEnv2 -replace "`r","")
        $match2 = [regex]::Match($normalized2, '(?m)^MONGODB_URI=([^\n]+)')
        if ($match2.Success) { $MongoUri = ($match2.Groups[1].Value.Trim().Trim('"') -replace '\s','') }
      }
    }
    # Append default database if URI ends with '/'
    if ($MongoUri -and $MongoUri.Trim().EndsWith('/')) { $MongoUri += 'sonaredm' }
  }
  if (-not $MongoUri) {
    Write-Host '⚠️  --RunIndexAudit specified but no -MongoUri, $MONGO_URI, or secret file found; skipping audit.' -ForegroundColor Yellow
  } else {
    $auditScript = Join-Path $repo 'scripts/mongo_index_audit.js'
    if (-not (Test-Path $auditScript)) {
      Write-Host '⚠️  mongo_index_audit.js not found; skipping.' -ForegroundColor Yellow
    } else {
      $argsList = @('scripts/mongo_index_audit.js','--uri', $MongoUri, '--json')
      if ($IndexAuditApply) { $argsList += '--apply' }
      if ($IndexAuditApply -and $IndexAuditMaxDrop -gt 0) { $argsList += @('--maxDrop', $IndexAuditMaxDrop) }
      Write-Host ("▶️  Running: node {0}" -f ($argsList -join ' ')) -ForegroundColor Cyan
      $raw = node @argsList 2>&1
      if ($LASTEXITCODE -ne 0) {
        Write-Host '❌ Index audit execution failed.' -ForegroundColor Red
        Write-Host $raw
        throw 'Index audit failed'
      }
      # Attempt to parse JSON (script prints JSON object when --json)
      $jsonStart = ($raw | Select-String -Pattern '{"summary"' -SimpleMatch | Select-Object -First 1)
      if ($jsonStart) {
        # If multiple lines, consolidate
        $jsonCombined = $raw.Substring($raw.IndexOf('{"summary"'))
        try { $auditObj = $jsonCombined | ConvertFrom-Json } catch { $auditObj = $null }
        if ($auditObj -and $auditObj.summary) {
          $total = [int]$auditObj.summary.totalRedundantIndexes
          $collections = [int]$auditObj.summary.collectionsWithRedundancy
          $potential = [int]$auditObj.summary.potentialReclaimBytes
          Write-Host ("📊 Index Audit: redundantIndexes={0} collections={1} potentialReclaimBytes={2}" -f $total,$collections,$potential) -ForegroundColor Green
          if ($IndexAuditFailThreshold -gt 0 -and $total -gt $IndexAuditFailThreshold -and -not $IndexAuditApply) {
            Write-Host ("❌ Redundant index count {0} exceeds fail threshold {1}" -f $total,$IndexAuditFailThreshold) -ForegroundColor Red
            throw 'Index audit threshold exceeded'
          }
          if ($IndexAuditApply) {
            Write-Host '🛠️  Apply mode was enabled; verify performance & consider a follow-up run without maxDrop when stable.' -ForegroundColor Yellow
          } else {
            Write-Host 'ℹ️  Dry audit complete (no changes applied). Use -IndexAuditApply to drop redundant indexes.' -ForegroundColor Yellow
          }
        } else {
          Write-Host '⚠️  Could not parse structured JSON summary; raw output follows:' -ForegroundColor Yellow
          Write-Host $raw
        }
      } else {
        Write-Host '⚠️  JSON summary marker not found; raw output:' -ForegroundColor Yellow
        Write-Host $raw
      }
    }
  }
}

Write-Host '✅ Deploy pipeline complete.' -ForegroundColor Green
