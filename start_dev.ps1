# Start Development Mode (Backend FastAPI 8000 + Vite HMR 5173)
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$py = Join-Path (Split-Path -Parent $root) ".venv\Scripts\python.exe"
if (-not (Test-Path $py)) { $py = "python" }

Write-Host "Starting BaHa-FloodGuard FastAPI Backend on http://127.0.0.1:8000 ..." -ForegroundColor Cyan
Start-Process -FilePath $py -ArgumentList "-m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload" -WorkingDirectory "$root\backend"

Write-Host "Starting BaHa-FloodGuard Vite Frontend on http://127.0.0.1:5173 ..." -ForegroundColor Green
Start-Process -FilePath "npm.cmd" -ArgumentList "run dev -- --host 127.0.0.1 --port 5173" -WorkingDirectory "$root\frontend"

Write-Host "Open browser at http://localhost:5173" -ForegroundColor Yellow
