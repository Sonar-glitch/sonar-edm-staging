param(
  [string]$CommitMessage = 'feat: consolidated ui + freshness dedupe + non-music suppression'
)

$ErrorActionPreference = 'Stop'
$repo = 'c:/sonar/users/sonar-edm-user'
if (-not (Test-Path $repo/.git)) { Write-Error "Repo not found at $repo" }

Write-Host '🔄 Staging changes...'
& git -C $repo add .

$needCommit = git -C $repo status --porcelain
if ($needCommit) {
  Write-Host "📝 Committing: $CommitMessage"
  & git -C $repo commit -m $CommitMessage
} else {
  Write-Host '✅ Nothing new to commit.'
}

if (-not (git -C $repo remote get-url heroku-staging 2>$null)) {
  Write-Host '⚠️ heroku-staging remote missing. Add it like:'
  Write-Host 'git -C c:/sonar/users/sonar-edm-user remote add heroku-staging https://git.heroku.com/sonar-edm-staging.git'
  exit 2
}

Write-Host '🚀 Pushing to Heroku staging...'
& git -C $repo push heroku-staging HEAD:main
if ($LASTEXITCODE -ne 0) { Write-Error 'Push failed. Run `heroku login` then retry.' }

Write-Host '🎉 Deploy step finished.'
