"""Fetch only the four Ba Ha FABDEM tiles using HTTP ranges, never the 1.7 GB ZIP.

FABDEM V1-2, University of Bristol, CC BY-NC-SA 4.0 (non-commercial).
The output is a 300 m terrain alternative for sensitivity testing, not field truth.
"""
import hashlib
import io
import json
from pathlib import Path
import sys
import tempfile
import urllib.request
import zipfile

import numpy as np
import rasterio
from rasterio.transform import from_origin
from rasterio.warp import reproject, Resampling

BACKEND = Path(__file__).resolve().parents[1]
URL = "https://data.bris.ac.uk/datasets/s5hqmjcdj8yo2ibzi9b4ew3sn/N10E100-N20E110_FABDEM_V1-2.zip"
TILES = [f"N{lat}E{lon}_FABDEM_V1-2.tif" for lat in (12, 13) for lon in (108, 109)]


class RangeReader(io.RawIOBase):
    def __init__(self, url):
        self.url, self.pos = url, 0
        _, total = self.fetch(0, 0)
        self.size = total

    def fetch(self, start, end):
        req = urllib.request.Request(self.url, headers={"Range": f"bytes={start}-{end}", "User-Agent": "BaHa-FloodGuard research"})
        with urllib.request.urlopen(req, timeout=45) as response:
            expected = f"bytes {start}-{end}/"
            if response.status != 206 or not response.headers.get("Content-Range", "").startswith(expected):
                raise ValueError("Server did not honor a bounded byte range; refusing full ZIP download")
            data = response.read(end - start + 2)
            total = int(response.headers["Content-Range"].split("/")[1])
        if len(data) != end - start + 1:
            raise ValueError("Truncated/oversized HTTP range")
        return data, total

    def seekable(self):
        return True

    def tell(self):
        return self.pos

    def seek(self, offset, whence=0):
        self.pos = offset + (self.pos if whence == 1 else self.size if whence == 2 else 0)
        return self.pos

    def read(self, count=-1):
        count = self.size - self.pos if count < 0 else min(count, self.size - self.pos)
        if count <= 0:
            return b""
        if count > 32 * 1024 * 1024:
            raise ValueError("Refusing a read over 32 MB")
        data, _ = self.fetch(self.pos, self.pos + count - 1)
        self.pos += count
        return data


def main():
    target = BACKEND / "data/research/fabdem_300m.tif"
    if target.exists():
        print(f"Using existing {target}")
        return
    with np.load(BACKEND / "data/spatial/webapp_coarse_300m_c4.npz", allow_pickle=False) as mesh:
        shape = mesh["dem_S0"].shape
        transform = from_origin(float(mesh["mesh_xmin"].flat[0]), float(mesh["mesh_ymax"].flat[0]), 300, 300)
    terrain = np.full(shape, np.nan, dtype=np.float32)
    provenance = {"dataset": "FABDEM V1-2", "source": URL, "license": "CC BY-NC-SA 4.0",
                  "independent_of_copernicus": False, "resampling": "average to existing EPSG:32649 300 m mesh", "tiles": []}
    with tempfile.TemporaryDirectory(prefix="baha_fabdem_") as temporary:
        with zipfile.ZipFile(RangeReader(URL)) as archive:
            for name in TILES:
                info = archive.getinfo(name)
                if info.file_size > 64 * 1024 * 1024:
                    raise ValueError(f"Unexpected tile size: {name}")
                path = Path(temporary) / name
                digest = hashlib.sha256()
                with archive.open(info) as src, path.open("wb") as dst:
                    while block := src.read(4 * 1024 * 1024):
                        dst.write(block)
                        digest.update(block)
                with rasterio.open(path) as src:
                    part = np.full(shape, np.nan, dtype=np.float32)
                    reproject(rasterio.band(src, 1), part, src_transform=src.transform, src_crs=src.crs,
                              src_nodata=src.nodata, dst_transform=transform, dst_crs="EPSG:32649",
                              dst_nodata=np.nan, resampling=Resampling.average)
                    terrain[np.isfinite(part)] = part[np.isfinite(part)]
                provenance["tiles"].append({"name": name, "bytes": info.file_size, "sha256": digest.hexdigest()})
                print(f"Fetched {name}: {info.file_size} bytes", flush=True)
    target.parent.mkdir(parents=True, exist_ok=True)
    with rasterio.open(target, "w", driver="GTiff", height=shape[0], width=shape[1], count=1,
                       dtype="float32", crs="EPSG:32649", transform=transform, nodata=np.nan, compress="deflate") as dst:
        dst.write(terrain, 1)
    provenance["covered_fraction"] = float(np.isfinite(terrain).mean())
    target.with_suffix(".json").write_text(json.dumps(provenance, indent=2), encoding="utf-8")
    print(f"Saved {target}; coverage {provenance['covered_fraction']:.1%}")


if __name__ == "__main__":
    main()
