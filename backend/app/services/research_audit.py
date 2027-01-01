"""Read the precomputed audit without running a simulation on public requests."""
import hashlib
import json
from pathlib import Path


def load_delta_h_audit(backend: Path) -> dict:
    path = backend / "data/research/delta_h_robustness.json"
    report = json.loads(path.read_text(encoding="utf-8"))
    scope = report["scope"]
    sources = {
        "mesh_sha256": backend / "data/spatial/webapp_coarse_300m_c4.npz",
        "grid_sha256": backend / "data/spatial/webapp_grid_150m.npz",
        "solver_sha256": backend / "app/models/physics_2d.py",
        "audit_sha256": backend / "scripts/audit_delta_h.py",
    }
    if scope.get("fabdem_sha256"):
        sources["fabdem_sha256"] = backend / "data/research/fabdem_300m.tif"
    report["artifacts_current"] = all(
        source.is_file() and hashlib.sha256(source.read_bytes()).hexdigest() == scope.get(key)
        for key, source in sources.items()
    )
    for relative, expected in scope.get("source_files", {}).items():
        source = (backend / relative).resolve()
        if not source.is_relative_to(backend.resolve()):
            raise ValueError("Audit source outside backend")
        report["artifacts_current"] &= source.is_file() and hashlib.sha256(source.read_bytes()).hexdigest() == expected
    return report
