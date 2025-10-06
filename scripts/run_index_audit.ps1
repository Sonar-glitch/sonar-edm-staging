param(
  [string]$MongoUri = '',
  [switch]$Apply,
  [int]$MaxDrop = 0,
  [int]$FailThreshold = 0
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $MyInvocation.MyCommand.Path | Split-Path -Parent
$script = Join-Path $repo 'scripts/mongo_index_audit.js'
if (-not (Test-Path $script)) { Write-Error "mongo_index_audit.js not found at $script" }

# Auto-discover URI if not passed
if (-not $MongoUri) {
  if ($env:MONGO_URI) { $MongoUri = $env:MONGO_URI }
  elseif ($env:MONGODB_URI) { $MongoUri = $env:MONGODB_URI }
  elseif (Test-Path (Join-Path $repo '.secrets/mongo-uri.txt')) { $MongoUri = Get-Content (Join-Path $repo '.secrets/mongo-uri.txt') -Raw }
  elseif (Test-Path (Join-Path $repo 'mongo-uri.txt')) { $MongoUri = Get-Content (Join-Path $repo 'mongo-uri.txt') -Raw }
  elseif (Test-Path (Join-Path (Split-Path $repo -Parent) 'sonar-meta/mongo-uri.txt')) { $MongoUri = Get-Content (Join-Path (Split-Path $repo -Parent) 'sonar-meta/mongo-uri.txt') -Raw }
  else {
    $root = Split-Path $repo -Parent
    $rootEnv = Join-Path $root '.env'
    if (Test-Path $rootEnv) {
      $rootEnvContent = Get-Content $rootEnv -Raw
      # Remove backtick continuations & wrap-induced newlines (if any)
      $normalized = ($rootEnvContent -replace "`r","" )
      $match = [regex]::Match($normalized, '(?m)^MONGODB_URI=([^\n]+)')
      if ($match.Success) {
        # Capture group 2 contains value in updated regex; fallback to full match if needed
        $MongoUri = ($match.Groups[2].Value.Trim().Trim('"')) -replace '\s',''
      }
    }
    if (-not $MongoUri) {
      # Grandparent root fallback (c:/sonar) for sonar-meta/mongo-uri.txt
      $grandRoot = (Split-Path $root -Parent)
      $grandMetaFile = Join-Path $grandRoot 'sonar-meta/mongo-uri.txt'
      if (Test-Path $grandMetaFile) { $MongoUri = Get-Content $grandMetaFile -Raw }
      elseif (Test-Path (Join-Path $grandRoot '.env')) {
        $rootEnv2 = Get-Content (Join-Path $grandRoot '.env') -Raw
        $normalized2 = ($rootEnv2 -replace "`r","")
        $match2 = [regex]::Match($normalized2, '(?m)^MONGODB_URI=([^\n]+)')
        if ($match2.Success) { $MongoUri = ($match2.Groups[1].Value.Trim().Trim('"') -replace '\s','') }
      }
    }
  }
}
if (-not $MongoUri) { Write-Error 'No Mongo URI provided or discovered.' }

# If URI ends with a trailing slash and no db specified, append default db
if ($MongoUri -and $MongoUri.Trim().EndsWith('/')) { $MongoUri = "$MongoUri" + 'sonaredm' }

Write-Host "🔍 Running index audit..." -ForegroundColor Cyan
$argsList = @($script,'--uri',$MongoUri,'--json')
if ($Apply) { $argsList += '--apply' }
if ($Apply -and $MaxDrop -gt 0) { $argsList += @('--maxDrop',$MaxDrop) }

$raw = node @argsList 2>&1
if ($LASTEXITCODE -ne 0) { Write-Error "Index audit failed`n$raw" }

# The script outputs a single JSON object (pretty or compact). Attempt direct parse first.
try { $auditObj = $raw | ConvertFrom-Json } catch {
  # Fallback: extract first brace to end in case prefix noise appears
  $firstBrace = $raw.IndexOf('{')
  if ($firstBrace -ge 0) {
    $jsonCandidate = $raw.Substring($firstBrace)
    try { $auditObj = $jsonCandidate | ConvertFrom-Json } catch { Write-Host $raw; Write-Error "JSON parse failed: $_" }
  } else {
    Write-Host $raw; Write-Error 'No JSON object found in output.'
  }
}

$total = [int]$auditObj.summary.totalRedundantIndexes
$collections = [int]$auditObj.summary.collectionsWithRedundancy
$potential = [int]$auditObj.summary.potentialReclaimBytes
Write-Host ("📊 Redundant={0} Collections={1} PotentialBytes={2}" -f $total,$collections,$potential) -ForegroundColor Green

if ($FailThreshold -gt 0 -and -not $Apply -and $total -gt $FailThreshold) { Write-Error ("Redundant index count {0} exceeds threshold {1}" -f $total,$FailThreshold) }

if ($Apply) {
  $dropped = [int]$auditObj.summary.droppedIndexes
  $reclaimed = [int]$auditObj.summary.reclaimedBytes
  Write-Host ("🛠️  Dropped={0} ReclaimedBytes={1}" -f $dropped,$reclaimed) -ForegroundColor Yellow
  if ($MaxDrop -gt 0) { Write-Host ("(Cap enforced: MaxDrop={0})" -f $MaxDrop) -ForegroundColor DarkYellow }
}

Write-Host '✅ Index audit complete.' -ForegroundColor Green
