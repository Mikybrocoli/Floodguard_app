# Start Unified Single-Origin Production Server (FastAPI + Built React SPA)
param(
    [string]$BindHost = "127.0.0.1",
    [int]$Port = 8000
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$py = Join-Path (Split-Path -Parent $root) ".venv\Scripts\python.exe"
if (-not (Test-Path $py)) { $py = "python" }

$distIndex = Join-Path $root "frontend\dist\index.html"
if (-not (Test-Path $distIndex)) {
    Write-Host "frontend/dist not found. Building production frontend first..." -ForegroundColor Yellow
    Push-Location "$root\frontend"
    try {
        & npm.cmd run build
        if ($LASTEXITCODE -ne 0) { throw "Frontend build failed" }
    } finally {
        Pop-Location
    }
}

$env:BAHA_ENV = "production"
Write-Host "Starting BaHa-FloodGuard Production Server at http://${BindHost}:${Port} ..." -ForegroundColor Green
Push-Location "$root\backend"
try {
    & $py -m uvicorn app.main:app --host $BindHost --port $Port --log-level info
} finally {
    Pop-Location
}
