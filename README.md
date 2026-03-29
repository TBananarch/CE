# CE Python Setup

This workspace now includes a minimal Python package setup.

## Layout

- `pyproject.toml`: dependency and package configuration
- `src/ce_tools/`: importable Python package
- `scripts/example_pluto.py`: example script that reads the local PLUTO CSV

## Quick start

```powershell
python -m venv .venv
.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -e .
python scripts/example_pluto.py
```

## PLUTO FAR service

Build the SQLite database once:

```powershell
python scripts/build_pluto_far_db.py
```

Start the local API used by the map:

```powershell
python scripts/pluto_api.py
```

The frontend expects the API at `http://127.0.0.1:8765`.
