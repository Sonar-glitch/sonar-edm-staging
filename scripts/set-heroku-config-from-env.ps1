param(
  [Parameter(Mandatory=$true)][string]$App,
  [Parameter(Mandatory=$true)][string]$EnvPath
)

$ErrorActionPreference = 'Stop'
if (-not (Test-Path $EnvPath)) { throw "Env file not found: $EnvPath" }

# Parse simple KEY=VALUE lines, ignore comments and blanks
$vars = @{}
Get-Content $EnvPath | ForEach-Object {
  $line = $_.Trim()
  if (!$line -or $line.StartsWith('#')) { return }
  $idx = $line.IndexOf('=')
  if ($idx -lt 1) { return }
  $k = $line.Substring(0,$idx).Trim()
  $v = $line.Substring($idx+1).Trim()
  $vars[$k] = $v
}

if ($vars.Count -eq 0) { throw "No variables found in $EnvPath" }

# Apply to Heroku app
$pairArgs = $vars.GetEnumerator() | ForEach-Object { "{0}={1}" -f $_.Key, $_.Value }
$cmd = "heroku config:set {0} -a {1}" -f ($pairArgs -join ' '), $App
Write-Host "Applying: $cmd" -ForegroundColor Cyan
$proc = Start-Process -FilePath "heroku" -ArgumentList $cmd.Split(' ') -NoNewWindow -PassThru -Wait
if ($proc.ExitCode -ne 0) { throw "heroku config:set failed with code $($proc.ExitCode)" }

Write-Host "Done. You may need to restart dynos or redeploy." -ForegroundColor Green
