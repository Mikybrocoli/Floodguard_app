# Tự động tạo kho Private trên GitHub và đẩy mã nguồn BaHa-FloodGuard WebGIS v3.0
param(
    [string]$RepoSlug = "quyennguyn0549-beep/baha-floodguard-webgis",
    [switch]$Public
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path

foreach ($dir in @("C:\Program Files\Git\cmd", "C:\Program Files\GitHub CLI", "$env:LOCALAPPDATA\Programs\GitHub CLI")) {
    if ((Test-Path $dir) -and ($env:Path -notlike "*$dir*")) {
        $env:Path = "$dir;$env:Path"
    }
}

$git = Get-Command git -ErrorAction SilentlyContinue
if (-not $git) { throw "Khong tim thay git.exe. Vui long cai Git for Windows." }

$gh = Get-Command gh -ErrorAction SilentlyContinue
if (-not $gh) {
    Write-Host "Dang cai dat GitHub CLI (gh) qua winget..." -ForegroundColor Yellow
    winget install --id GitHub.cli -e --accept-source-agreements --accept-package-agreements
    foreach ($dir in @("C:\Program Files\GitHub CLI", "$env:LOCALAPPDATA\Programs\GitHub CLI")) {
        if ((Test-Path $dir) -and ($env:Path -notlike "*$dir*")) { $env:Path = "$dir;$env:Path" }
    }
    $gh = Get-Command gh -ErrorAction SilentlyContinue
    if (-not $gh) { throw "Chua tim thay gh.exe sau khi cai dat." }
}

Push-Location $root
try {
    & gh auth status 2>$null | Out-Null
    if ($LASTEXITCODE -ne 0) {
        Write-Host "Mo trinh duyet de dang nhap GitHub (OAuth an toan)..." -ForegroundColor Cyan
        & gh auth login --hostname github.com --git-protocol https --web
        if ($LASTEXITCODE -ne 0) { throw "Dang nhap GitHub that bai." }
    }

    & gh auth setup-git | Out-Null

    $visibilityFlag = if ($Public) { "--public" } else { "--private" }
    & gh repo view $RepoSlug 2>$null | Out-Null
    if ($LASTEXITCODE -ne 0) {
        Write-Host "Dang tao repository $RepoSlug ($visibilityFlag) va day nhanh main..." -ForegroundColor Green
        & gh repo create $RepoSlug $visibilityFlag --source=. --remote=origin --description "BaHa-FloodGuard WebGIS v3.0 — Production AI Surrogate & 2D Hybrid Flood Decision Support System" --push
        if ($LASTEXITCODE -ne 0) { throw "Tao va day repository that bai." }
    } else {
        Write-Host "Repository $RepoSlug da ton tai. Dang cap nhat remote origin va day code..." -ForegroundColor Cyan
        $remoteUrl = "https://github.com/$RepoSlug.git"
        $hasOrigin = (& git remote) -contains "origin"
        if ($hasOrigin) {
            & git remote set-url origin $remoteUrl
        } else {
            & git remote add origin $remoteUrl
        }
        & git push -u origin main
        if ($LASTEXITCODE -ne 0) { throw "Push len origin main that bai." }
    }

    Write-Host "SUCCESS! Repository URL: https://github.com/$RepoSlug" -ForegroundColor Green
} finally {
    Pop-Location
}
