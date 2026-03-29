from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import pandas as pd


DEFAULT_PLUTO_PATH = Path("nyc_pluto_25v4_csv") / "pluto_25v4.csv"


@dataclass(frozen=True)
class PlutoConfig:
    csv_path: Path = DEFAULT_PLUTO_PATH


@dataclass(frozen=True)
class PlutoSummary:
    row_count: int
    csv_path: Path


def count_rows(config: PlutoConfig = PlutoConfig()) -> PlutoSummary:
    csv_path = Path(config.csv_path)
    with csv_path.open("r", encoding="utf-8", errors="ignore") as handle:
        row_count = sum(1 for _ in handle) - 1
    return PlutoSummary(row_count=max(row_count, 0), csv_path=csv_path)


def load_pluto_sample(
    limit: int = 25,
    config: PlutoConfig = PlutoConfig(),
) -> pd.DataFrame:
    csv_path = Path(config.csv_path)
    return pd.read_csv(csv_path, nrows=limit)

