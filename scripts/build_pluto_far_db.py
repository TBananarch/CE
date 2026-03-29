from __future__ import annotations

import sqlite3
from pathlib import Path

import pandas as pd


ROOT = Path(__file__).resolve().parents[1]
PLUTO_CSV = ROOT / "nyc_pluto_25v4_csv" / "pluto_25v4.csv"
DB_PATH = ROOT / "data" / "pluto_far.db"


def main() -> None:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    if DB_PATH.exists():
        DB_PATH.unlink()

    conn = sqlite3.connect(DB_PATH)
    conn.execute(
        """
        CREATE TABLE pluto_far (
            bbl TEXT,
            borocode TEXT,
            block TEXT,
            lot TEXT,
            borough TEXT,
            address TEXT,
            zonedist1 TEXT,
            zonedist2 TEXT,
            zonedist3 TEXT,
            zonedist4 TEXT,
            builtfar REAL,
            residfar REAL,
            commfar REAL,
            facilfar REAL,
            numfloors REAL,
            yearbuilt TEXT,
            latitude REAL,
            longitude REAL
        )
        """
    )

    columns = [
        "bbl",
        "borocode",
        "block",
        "lot",
        "borough",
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
        "latitude",
        "longitude",
    ]

    insert_sql = f"""
        INSERT INTO pluto_far ({",".join(columns)})
        VALUES ({",".join("?" for _ in columns)})
    """

    for chunk in pd.read_csv(PLUTO_CSV, usecols=columns, chunksize=100_000, low_memory=False):
        chunk = chunk[columns]
        chunk = chunk.where(pd.notna(chunk), None)
        rows = []
        for row in chunk.itertuples(index=False, name=None):
            row = list(row)
            for idx in [0, 1, 2, 3, 15]:
                value = row[idx]
                if value is None:
                    row[idx] = ""
                else:
                    text = str(value).strip()
                    row[idx] = text[:-2] if text.endswith(".0") else text
            rows.append(tuple(row))
        conn.executemany(insert_sql, rows)
        conn.commit()

    conn.execute("CREATE INDEX idx_pluto_bbl ON pluto_far (bbl)")
    conn.execute("CREATE INDEX idx_pluto_lot ON pluto_far (borocode, block, lot)")
    conn.execute("CREATE INDEX idx_pluto_latlng ON pluto_far (latitude, longitude)")
    conn.commit()
    conn.close()
    print(f"Wrote {DB_PATH}")


if __name__ == "__main__":
    main()
