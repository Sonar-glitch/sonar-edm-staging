param(
  [string]$BaseUrl = 'https://sonar-edm-staging.herokuapp.com',
  [int]$TimeoutSec = 20,
  [string]$SessionCookie = ''
)
$ErrorActionPreference = 'Stop'

function Fail($msg, $code=2) {
  Write-Host "❌ SMOKE FAIL: $msg" -ForegroundColor Red
  exit $code
}

Write-Host "🌐 Smoke: GET $BaseUrl" -ForegroundColor Cyan
try {
  $headers = @{}
  if ($SessionCookie) { $headers['Cookie'] = $SessionCookie }
  $resp = Invoke-WebRequest -Uri $BaseUrl -TimeoutSec $TimeoutSec -UseBasicParsing -Headers $headers
} catch {
  Fail "Root unreachable: $_" 10
}
if ($resp.StatusCode -ne 200) { Fail "Unexpected status code $($resp.StatusCode)" 11 }
$body = $resp.Content

# Heuristic markers for the unauth landing (adjust if you have a deterministic id/class)
$markers = @('Spotify','login','orb','auth')
$found = $false
foreach ($m in $markers) { if ($body -match $m) { $found = $true; break } }
if (-not $found) {
  Write-Host "⚠️  None of the expected markers ($($markers -join ', ')) detected in root HTML. Continuing but flagging." -ForegroundColor Yellow
}

Write-Host "✅ Root reachable (200)." -ForegroundColor Green

# Optional adaptive recommendations probe (will usually 401/redirect without session — treat that as soft pass)
$adaptiveUrl = "$BaseUrl/api/events/recommendations?adaptive=1"
Write-Host "🔎 Probe: $adaptiveUrl" -ForegroundColor Cyan
try {
  $headers = @{}
  if ($SessionCookie) { $headers['Cookie'] = $SessionCookie }
  $adaptiveResp = Invoke-WebRequest -Uri $adaptiveUrl -TimeoutSec $TimeoutSec -UseBasicParsing -Method GET -Headers $headers -ErrorAction Stop
  if ($adaptiveResp.StatusCode -eq 200 -and $adaptiveResp.Content -match 'adaptiveScore') {
    Write-Host '✅ Adaptive recommendations endpoint returned JSON containing adaptiveScore.' -ForegroundColor Green
  } else {
    Write-Host "ℹ️  Adaptive endpoint status $($adaptiveResp.StatusCode)." -ForegroundColor Gray
  }
} catch {
  Write-Host "ℹ️  Adaptive probe not successful (likely auth required): $_" -ForegroundColor DarkGray
}

Write-Host '🎉 Smoke tests completed.' -ForegroundColor Green
