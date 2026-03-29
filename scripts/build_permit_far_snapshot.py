from __future__ import annotations

import json
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen

import pandas as pd


ROOT = Path(__file__).resolve().parents[1]
PLUTO_CSV = ROOT / "nyc_pluto_25v4_csv" / "pluto_25v4.csv"
OUTPUT_JSON = ROOT / "data" / "permit_far_snapshot.json"
SOCRATA_ENDPOINT = "https://data.cityofnewyork.us/resource/rbx6-tga4.json"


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


def load_live_permit_keys() -> tuple[set[str], set[str]]:
    params = {
        "$select": ",".join([
            "job_filing_number",
            "borough",
            "block",
            "lot",
            "bbl",
            "work_type",
            "job_description",
            "latitude",
            "longitude",
        ]),
        "$where": "latitude is not null and longitude is not null and (upper(work_type) like '%DEMOL%' or upper(job_description) like '%DEMOLITION%')",
        "$order": ":created_at DESC",
        "$limit": "500",
    }
    url = f"{SOCRATA_ENDPOINT}?{urlencode(params)}"
    with urlopen(url) as response:
        payload = json.load(response)

    bbl_keys: set[str] = set()
    lot_keys: set[str] = set()
    borough_to_code = {
        "MANHATTAN": "1",
        "BRONX": "2",
        "BROOKLYN": "3",
        "QUEENS": "4",
        "STATEN ISLAND": "5",
    }
    for row in payload:
        bbl = normalize_int_string(row.get("bbl"))
        if bbl:
            bbl_keys.add(f"bbl:{bbl}")

        borocode = borough_to_code.get(str(row.get("borough", "")).upper(), "")
        block = normalize_int_string(row.get("block"))
        lot = normalize_int_string(row.get("lot"))
        if borocode and block and lot:
            lot_keys.add(f"lot:{borocode}:{block}:{lot}")

    return bbl_keys, lot_keys


def main() -> None:
    bbl_keys, lot_keys = load_live_permit_keys()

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

    records: dict[str, dict[str, object]] = {}
    for row in df.itertuples(index=False):
        bbl = normalize_int_string(row.bbl)
        block = normalize_int_string(row.block)
        lot = normalize_int_string(row.lot)
        borocode = normalize_int_string(row.borocode)

        bbl_key = f"bbl:{bbl}" if bbl else ""
        lot_key = f"lot:{borocode}:{block}:{lot}" if borocode and block and lot else ""
        if bbl_key not in bbl_keys and lot_key not in lot_keys:
            continue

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

        if bbl_key:
            records[bbl_key] = entry
        if lot_key:
            records[lot_key] = entry

    OUTPUT_JSON.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_JSON.write_text(json.dumps(records, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {len(records)} keys to {OUTPUT_JSON}")


if __name__ == "__main__":
    main()
