param(
  [Parameter(Mandatory=$true)][string]$Tag,
  [string]$HerokuRemote = 'heroku-staging',
  [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
$repo = 'c:/sonar/users/sonar-edm-user'
if (-not (Test-Path $repo/.git)) { Write-Error "Repo not found at $repo" }
Write-Host "🔍 Verifying tag $Tag" -ForegroundColor Cyan
$_tag = git -C $repo tag --list $Tag
if (-not $_tag) { Write-Error "Tag $Tag not found" }
$sha = (git -C $repo rev-list -n 1 $Tag).Trim()
Write-Host "↩️  Preparing rollback to $Tag ($sha)" -ForegroundColor Yellow
if ($DryRun) { Write-Host "(dry-run) Would push $sha to main on $HerokuRemote"; exit 0 }
git -C $repo push $HerokuRemote $sha:main --force-with-lease
if ($LASTEXITCODE -ne 0) { Write-Error 'Rollback push failed.' }
Write-Host '✅ Rollback complete.' -ForegroundColor Green
