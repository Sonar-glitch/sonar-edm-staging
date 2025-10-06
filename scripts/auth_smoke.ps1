param(
  [string]$BaseUrl = 'https://sonar-edm-staging-ef96efd71e8e.herokuapp.com',
  [string]$CookieFile = '',
  [string]$Cookie = ''
)

if ($CookieFile -and (Test-Path $CookieFile)) {
  try {
    $Cookie = Get-Content -Path $CookieFile -Raw
  } catch {
    Write-Error ("Failed to read cookie file {0}: {1}" -f $CookieFile, $PSItem)
    exit 2
  }
}
if (-not $Cookie) { Write-Error 'Provide -Cookie or -CookieFile'; exit 2 }

$script = Join-Path $PSScriptRoot 'smoke_staging.ps1'
if (-not (Test-Path $script)) { Write-Error "smoke_staging.ps1 not found at $script"; exit 3 }

Write-Host "Running authenticated smoke against $BaseUrl" -ForegroundColor Cyan
pwsh -NoProfile -ExecutionPolicy Bypass -File $script -BaseUrl $BaseUrl -SessionCookie $Cookie
$ec = $LASTEXITCODE
if ($ec -ne 0) { Write-Host "Smoke failed (exit $ec)" -ForegroundColor Red; exit $ec }
Write-Host 'Authenticated smoke succeeded.' -ForegroundColor Green
