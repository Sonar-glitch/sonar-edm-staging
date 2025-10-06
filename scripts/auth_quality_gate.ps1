param(
  [string]$BaseUrl = 'https://sonar-edm-staging-ef96efd71e8e.herokuapp.com',
  [string]$CookieFile = '',
  [string]$Cookie = '',
  [switch]$SkipSmoke,
  [switch]$SkipSchema
)

$ErrorActionPreference = 'Stop'

# Load cookie
if ($CookieFile -and (Test-Path $CookieFile)) {
  try { $Cookie = Get-Content -Path $CookieFile -Raw } catch { Write-Error ("Failed to read cookie file {0}: {1}" -f $CookieFile, $PSItem); exit 2 }
}
if (-not $Cookie) { Write-Error 'Provide -Cookie or -CookieFile'; exit 2 }

$smokeScript = Join-Path $PSScriptRoot 'smoke_staging.ps1'
$schemaScript = Join-Path $PSScriptRoot 'assert_recommendations_schema.js'

if (-not $SkipSmoke) {
  if (-not (Test-Path $smokeScript)) { Write-Error "Missing smoke script at $smokeScript"; exit 3 }
  Write-Host "[AUTH-GATE] Running smoke test (auth) against $BaseUrl" -ForegroundColor Cyan
  pwsh -NoProfile -ExecutionPolicy Bypass -File $smokeScript -BaseUrl $BaseUrl -SessionCookie $Cookie
  if ($LASTEXITCODE -ne 0) { Write-Error "Smoke test failed (exit $LASTEXITCODE)"; exit 10 }
  Write-Host '[AUTH-GATE] Smoke passed.' -ForegroundColor Green
} else {
  Write-Host '[AUTH-GATE] Smoke skipped.' -ForegroundColor Yellow
}

if (-not $SkipSchema) {
  if (-not (Test-Path $schemaScript)) { Write-Error "Missing schema script at $schemaScript"; exit 4 }
  Write-Host '[AUTH-GATE] Running adaptive schema assertion (auth).' -ForegroundColor Cyan
  $env:RECS_URL = "$BaseUrl/api/events/recommendations?adaptive=1"
  $env:SCHEMA_COOKIE = $Cookie
  node $schemaScript
  $schemaCode = $LASTEXITCODE
  Remove-Item env:RECS_URL -ErrorAction SilentlyContinue
  Remove-Item env:SCHEMA_COOKIE -ErrorAction SilentlyContinue
  if ($schemaCode -ne 0) { Write-Error "Schema assertion failed (exit $schemaCode)"; exit 11 }
  Write-Host '[AUTH-GATE] Schema assertion passed.' -ForegroundColor Green
} else {
  Write-Host '[AUTH-GATE] Schema skipped.' -ForegroundColor Yellow
}

Write-Host '[AUTH-GATE] All selected checks passed.' -ForegroundColor Green
exit 0
