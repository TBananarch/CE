from __future__ import annotations

import json
import sqlite3
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse


ROOT = Path(__file__).resolve().parents[1]
DB_PATH = ROOT / "data" / "pluto_far.db"
HOST = "127.0.0.1"
PORT = 8765


def compute_payload(row: sqlite3.Row) -> dict[str, object]:
    zoning = [row["zonedist1"], row["zonedist2"], row["zonedist3"], row["zonedist4"]]
    zoning = [z for z in zoning if isinstance(z, str) and z.strip()]
    built_far = row["builtfar"]
    resid_far = row["residfar"] or 0.0
    comm_far = row["commfar"] or 0.0
    facil_far = row["facilfar"] or 0.0
    allowed_far = max(resid_far, comm_far, facil_far, 0.0)
    ratio = None
    if built_far and built_far > 0:
        ratio = allowed_far / built_far

    return {
        "bbl": row["bbl"],
        "borocode": row["borocode"],
        "block": row["block"],
        "lot": row["lot"],
        "borough": row["borough"],
        "address": row["address"],
        "zoning": zoning,
        "built_far": built_far,
        "allowed_far": allowed_far,
        "ratio": ratio,
        "resid_far": resid_far,
        "comm_far": comm_far,
        "facil_far": facil_far,
        "num_floors": row["numfloors"],
        "year_built": row["yearbuilt"],
        "latitude": row["latitude"],
        "longitude": row["longitude"],
    }


def fetch_nearest_lot(conn: sqlite3.Connection, lot: dict[str, str]) -> dict[str, object] | None:
    try:
        latitude = float(lot.get("latitude") or "")
        longitude = float(lot.get("longitude") or "")
    except ValueError:
        return None

    # Roughly ~75m search window. Small enough to avoid unrelated parcels.
    lat_delta = 0.0007
    lng_delta = 0.0009
    row = conn.execute(
        """
        SELECT *,
               ((latitude - ?) * (latitude - ?) + (longitude - ?) * (longitude - ?)) AS d2
        FROM pluto_far
        WHERE latitude IS NOT NULL
          AND longitude IS NOT NULL
          AND latitude BETWEEN ? AND ?
          AND longitude BETWEEN ? AND ?
        ORDER BY d2 ASC
        LIMIT 1
        """,
        (
            latitude,
            latitude,
            longitude,
            longitude,
            latitude - lat_delta,
            latitude + lat_delta,
            longitude - lng_delta,
            longitude + lng_delta,
        ),
    ).fetchone()
    if not row:
        return None

    payload = compute_payload(row)
    payload["match_method"] = "nearest-centroid"
    return payload


def fetch_lot(conn: sqlite3.Connection, lot: dict[str, str]) -> dict[str, object] | None:
    bbl = (lot.get("bbl") or "").strip()
    if bbl:
        row = conn.execute("SELECT * FROM pluto_far WHERE bbl = ? LIMIT 1", (bbl,)).fetchone()
        if row:
            payload = compute_payload(row)
            payload["match_method"] = "bbl"
            return payload

    borocode = (lot.get("borocode") or "").strip()
    block = (lot.get("block") or "").strip()
    lot_no = (lot.get("lot") or "").strip()
    if borocode and block and lot_no:
        row = conn.execute(
            "SELECT * FROM pluto_far WHERE borocode = ? AND block = ? AND lot = ? LIMIT 1",
            (borocode, block, lot_no),
        ).fetchone()
        if row:
            payload = compute_payload(row)
            payload["match_method"] = "lot"
            return payload

    return fetch_nearest_lot(conn, lot)


class PlutoHandler(BaseHTTPRequestHandler):
    def _send_json(self, status: int, payload: object) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self) -> None:
        self._send_json(200, {"ok": True})

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path == "/health":
            self._send_json(200, {"ok": True, "db": str(DB_PATH)})
            return

        if parsed.path == "/api/pluto/lot":
            qs = parse_qs(parsed.query)
            lot = {
                "bbl": qs.get("bbl", [""])[0],
                "borocode": qs.get("borocode", [""])[0],
                "block": qs.get("block", [""])[0],
                "lot": qs.get("lot", [""])[0],
                "latitude": qs.get("latitude", [""])[0],
                "longitude": qs.get("longitude", [""])[0],
            }
            conn = sqlite3.connect(DB_PATH)
            conn.row_factory = sqlite3.Row
            try:
                payload = fetch_lot(conn, lot)
            finally:
                conn.close()
            self._send_json(200, payload or {})
            return

        if parsed.path == "/api/pluto/viewport":
            qs = parse_qs(parsed.query)
            try:
                south = float(qs.get("south", [""])[0])
                west = float(qs.get("west", [""])[0])
                north = float(qs.get("north", [""])[0])
                east = float(qs.get("east", [""])[0])
                ratio_min = float(qs.get("ratio_min", ["1.5"])[0])
            except ValueError:
                self._send_json(400, {"error": "Invalid bounds"})
                return

            conn = sqlite3.connect(DB_PATH)
            conn.row_factory = sqlite3.Row
            try:
                rows = conn.execute(
                    """
                    SELECT * FROM pluto_far
                    WHERE latitude IS NOT NULL
                      AND longitude IS NOT NULL
                      AND latitude BETWEEN ? AND ?
                      AND longitude BETWEEN ? AND ?
                    """,
                    (south, north, west, east),
                ).fetchall()
            finally:
                conn.close()

            items = []
            for row in rows:
                payload = compute_payload(row)
                ratio = payload.get("ratio")
                if ratio is not None and ratio > ratio_min:
                    items.append(payload)
            self._send_json(200, {"items": items})
            return

        self._send_json(404, {"error": "Not found"})

    def do_POST(self) -> None:
        if self.path != "/api/pluto/bulk":
            self._send_json(404, {"error": "Not found"})
            return

        length = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(length)
        payload = json.loads(body or b"{}")
        lots = payload.get("lots", [])

        conn = sqlite3.connect(DB_PATH)
        conn.row_factory = sqlite3.Row
        try:
            items = [fetch_lot(conn, lot) for lot in lots]
        finally:
            conn.close()
        self._send_json(200, {"items": items})


def main() -> None:
    if not DB_PATH.exists():
        raise SystemExit(f"Missing database: {DB_PATH}. Run build_pluto_far_db.py first.")
    server = ThreadingHTTPServer((HOST, PORT), PlutoHandler)
    print(f"Serving PLUTO API on http://{HOST}:{PORT}")
    server.serve_forever()


if __name__ == "__main__":
    main()
