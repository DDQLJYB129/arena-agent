param(
  [Parameter(Mandatory = $true)][string]$Image,
  [string]$Context = $PSScriptRoot
)
$ErrorActionPreference = 'Stop'
Set-Location $Context
Write-Host "building $Image (linux/amd64)..." -ForegroundColor Cyan
docker buildx build --platform linux/amd64 -t $Image --push .
if ($LASTEXITCODE -ne 0) { throw "buildx failed" }
Write-Host "pushed: $Image" -ForegroundColor Green
Write-Host "Fill this image into 'New CTF cat' in the platform UI. Do NOT set ARENA_SOLVER_* env vars manually." -ForegroundColor Yellow
