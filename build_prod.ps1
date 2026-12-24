# Build Production Bundle: Data Assets + Frontend SPA + Integration Test Suite
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path

$py = Join-Path (Split-Path -Parent $root) ".venv\Scripts\python.exe"
if (-not (Test-Path $py)) { $py = "python" }

Write-Host "[1/3] Upgrading backend data & model bundle..." -ForegroundColor Cyan
& $py "$root\backend\scripts\prepare_webapp_bundle.py" upgrade
if ($LASTEXITCODE -ne 0) { throw "Backend data bundle failed" }

Write-Host "[2/3] Building React TypeScript Production SPA (frontend/dist)..." -ForegroundColor Cyan
Push-Location "$root\frontend"
try {
    & npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw "Frontend build failed" }
} finally {
    Pop-Location
}

Write-Host "[3/3] Running Production API & Physics Integration Tests..." -ForegroundColor Cyan
& $py -X utf8 -B "$root\backend\tests\test_security_regressions.py"
if ($LASTEXITCODE -ne 0) { throw "Security regression suite failed" }
& $py -X utf8 -B "$root\backend\tests\test_api.py"
if ($LASTEXITCODE -ne 0) { throw "Backend test suite failed" }

Write-Host "BUILD_PRODUCTION_SUCCESS" -ForegroundColor Green
