from __future__ import annotations

import json
from pathlib import Path

import pandas as pd


ROOT = Path(__file__).resolve().parents[1]
PLUTO_CSV = ROOT / "nyc_pluto_25v4_csv" / "pluto_25v4.csv"
OUTPUT_JSON = ROOT / "data" / "pluto_far_lookup.json"


def normalize_int_string(value: object) -> str:
    if pd.isna(value):
        return ""
    try:
        return str(int(float(value)))
    except (TypeError, ValueError):
        text = str(value).strip()
        return text[:-2] if text.endswith(".0") else text


def normalize_float(value: object) -> float | None:
    if pd.isna(value):
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def main() -> None:
    df = pd.read_csv(
        PLUTO_CSV,
        usecols=[
            "borough",
            "block",
            "lot",
            "borocode",
            "bbl",
            "address",
            "zonedist1",
            "zonedist2",
            "zonedist3",
            "zonedist4",
            "builtfar",
            "residfar",
            "commfar",
            "facilfar",
            "numfloors",
            "yearbuilt",
            "bldgclass",
            "landuse",
        ],
        low_memory=False,
    )

    records = {}
    for row in df.itertuples(index=False):
        zones = [z for z in [row.zonedist1, row.zonedist2, row.zonedist3, row.zonedist4] if isinstance(z, str) and z.strip()]
        builtfar = normalize_float(row.builtfar)
        residfar = normalize_float(row.residfar) or 0.0
        commfar = normalize_float(row.commfar) or 0.0
        facilfar = normalize_float(row.facilfar) or 0.0
        allowed_far = max(residfar, commfar, facilfar, 0.0)
        ratio = None
        if builtfar and builtfar > 0:
            ratio = allowed_far / builtfar

        entry = {
            "borough": row.borough,
            "address": row.address,
            "zoning": zones,
            "built_far": builtfar,
            "allowed_far": allowed_far,
            "ratio": ratio,
            "resid_far": residfar,
            "comm_far": commfar,
            "facil_far": facilfar,
            "num_floors": normalize_float(row.numfloors),
            "year_built": normalize_int_string(row.yearbuilt),
            "building_class": normalize_int_string(row.bldgclass),
            "land_use": normalize_int_string(row.landuse),
        }

        bbl = normalize_int_string(row.bbl)
        if bbl:
            records[f"bbl:{bbl}"] = entry

        block = normalize_int_string(row.block)
        lot = normalize_int_string(row.lot)
        boro = normalize_int_string(row.borocode)
        if boro and block and lot:
            records[f"lot:{boro}:{block}:{lot}"] = entry

    OUTPUT_JSON.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_JSON.write_text(json.dumps(records, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {len(records)} lookup keys to {OUTPUT_JSON}")


if __name__ == "__main__":
    main()
