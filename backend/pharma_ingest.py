"""
File:    backend/pharma_ingest.py
Project: Chimera Sovereign AI
Purpose: Zero-dependency local ingestion pipeline for Kaggle pharma / clinical
         trials CSV datasets placed in data/pharma/.
           1. Loads CSV rows into SQLite table `pharma_records` in data/sovereign.db
           2. Generates local vector embeddings via Ollama `nomic-embed-text`
              (`http://127.0.0.1:11434/api/embeddings`) into `pharma_embeddings`
           3. Prints a clean summary of rows, unique sponsors, phases, and embeddings
         Never inserts fake or mock records.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import os
import re
import sqlite3
import sys
import time
import urllib.error
import urllib.request
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_DATA_DIR = REPO_ROOT / "data" / "pharma"
DEFAULT_DB_PATH = REPO_ROOT / "data" / "sovereign.db"
DEFAULT_OLLAMA_HOST = os.environ.get("OLLAMA_HOST", "http://127.0.0.1:11434")
DEFAULT_EMBED_MODEL = "nomic-embed-text"

# Flexible header aliases covering common Kaggle Clinical Trials CSV exports.
FIELD_ALIASES: dict[str, tuple[str, ...]] = {
    "nct_id": ("nct", "nct_id", "nct_number", "nctnumber", "study_id", "id"),
    "sponsor": ("sponsor", "lead_sponsor", "sponsor_collaborators", "organization"),
    "title": ("title", "study_title", "brief_title", "official_title"),
    "summary": ("summary", "brief_summary", "description", "detailed_description"),
    "start_year": ("start_year", "year", "startyear"),
    "start_month": ("start_month", "month", "startmonth"),
    "phase": ("phase", "phases", "trial_phase"),
    "enrollment": ("enrollment", "enrollment_count", "sample_size", "participants"),
    "status": ("status", "study_status", "overall_status"),
    "condition": ("condition", "conditions", "disease", "indication"),
}


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def normalize_header(raw: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", raw.strip().lower()).strip("_")


def build_column_map(fieldnames: list[str]) -> dict[str, str]:
    normalized = {normalize_header(name): name for name in fieldnames if name}
    mapping: dict[str, str] = {}
    for canonical, aliases in FIELD_ALIASES.items():
        for alias in aliases:
            if alias in normalized:
                mapping[canonical] = normalized[alias]
                break
    return mapping


def parse_int(val: Any) -> int | None:
    if val is None:
        return None
    cleaned = re.sub(r"[^0-9-]", "", str(val).strip())
    if not cleaned or cleaned == "-":
        return None
    try:
        return int(cleaned)
    except ValueError:
        return None


def parse_start_date_fallback(row: dict[str, Any], col_map: dict[str, str]) -> tuple[int | None, int | None]:
    yr = parse_int(row.get(col_map["start_year"])) if "start_year" in col_map else None
    mo = parse_int(row.get(col_map["start_month"])) if "start_month" in col_map else None
    if yr is not None:
        return yr, mo
    for key, val in row.items():
        if key and "start" in normalize_header(key) and "date" in normalize_header(key) and val:
            m = re.match(r"(\d{4})(?:[-/](\d{1,2}))?", str(val).strip())
            if m:
                return int(m.group(1)), int(m.group(2)) if m.group(2) else None
    return yr, mo


def compose_record_text(rec: dict[str, Any]) -> str:
    parts = [
        f"NCT: {rec['nct_id']}" if rec["nct_id"] else "",
        f"Title: {rec['title']}" if rec["title"] else "",
        f"Sponsor: {rec['sponsor']}" if rec["sponsor"] else "",
        f"Phase: {rec['phase']}" if rec["phase"] else "",
        f"Status: {rec['status']}" if rec["status"] else "",
        f"Condition: {rec['condition']}" if rec["condition"] else "",
        f"Enrollment: {rec['enrollment']}" if rec["enrollment"] is not None else "",
        f"Start: {rec['start_year']}-{rec['start_month'] or '01'}" if rec["start_year"] else "",
        f"Summary: {rec['summary'][:1200]}" if rec["summary"] else "",
    ]
    return " | ".join(p for p in parts if p)


def init_schema(conn: sqlite3.Connection) -> None:
    conn.executescript(
        """
        PRAGMA journal_mode=WAL;
        PRAGMA foreign_keys=ON;

        CREATE TABLE IF NOT EXISTS pharma_records (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nct_id TEXT UNIQUE,
            sponsor TEXT NOT NULL DEFAULT '',
            title TEXT NOT NULL DEFAULT '',
            summary TEXT NOT NULL DEFAULT '',
            start_year INTEGER,
            start_month INTEGER,
            phase TEXT NOT NULL DEFAULT '',
            enrollment INTEGER,
            status TEXT NOT NULL DEFAULT '',
            condition TEXT NOT NULL DEFAULT '',
            source_file TEXT NOT NULL DEFAULT '',
            content_text TEXT NOT NULL DEFAULT '',
            content_hash TEXT NOT NULL DEFAULT '',
            ingested_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_pharma_sponsor ON pharma_records(sponsor);
        CREATE INDEX IF NOT EXISTS idx_pharma_phase ON pharma_records(phase);
        CREATE INDEX IF NOT EXISTS idx_pharma_status ON pharma_records(status);
        CREATE INDEX IF NOT EXISTS idx_pharma_year ON pharma_records(start_year);

        CREATE TABLE IF NOT EXISTS pharma_embeddings (
            record_id INTEGER PRIMARY KEY,
            model_name TEXT NOT NULL,
            embedding_dim INTEGER NOT NULL,
            embedding_json TEXT NOT NULL,
            embedded_at TEXT NOT NULL,
            FOREIGN KEY(record_id) REFERENCES pharma_records(id) ON DELETE CASCADE
        );
        """
    )
    conn.commit()


def normalize_ollama_host(raw: str) -> str:
    host = raw.strip() or "http://127.0.0.1:11434"
    if not host.startswith(("http://", "https://")):
        host = f"http://{host}"
    return host.replace("://0.0.0.0", "://127.0.0.1").rstrip("/")


def check_ollama_embed_available(base_host: str, model: str) -> tuple[bool, str]:
    url = f"{base_host}/api/tags"
    try:
        with urllib.request.urlopen(url, timeout=4.0) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            names = [str(m.get("name", "")) for m in data.get("models", [])]
            has_model = any(n == model or n == f"{model}:latest" or n.startswith(f"{model}:") for n in names)
            if not has_model:
                return False, f"Model '{model}' not found in Ollama ({base_host}). Run: ollama pull {model}"
            return True, ""
    except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError) as exc:
        return False, f"Ollama unreachable at {base_host}: {exc}"


def embed_batch(base_host: str, model: str, texts: list[str], timeout_sec: float = 90.0) -> list[list[float]]:
    """Use Ollama /api/embed batch endpoint first; fall back to /api/embeddings."""
    batch_url = f"{base_host}/api/embed"
    batch_payload = json.dumps({"model": model, "input": texts}).encode("utf-8")
    req = urllib.request.Request(batch_url, data=batch_payload, method="POST", headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            embs = data.get("embeddings")
            if isinstance(embs, list) and len(embs) == len(texts):
                return embs
    except urllib.error.HTTPError as exc:
        if exc.code not in (404, 405):
            raise
    except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError):
        pass

    # Fallback: single-item /api/embeddings endpoint
    single_url = f"{base_host}/api/embeddings"
    results: list[list[float]] = []
    for text in texts:
        payload = json.dumps({"model": model, "prompt": text}).encode("utf-8")
        sreq = urllib.request.Request(single_url, data=payload, method="POST", headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(sreq, timeout=timeout_sec) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            results.append(data.get("embedding") or [])
    return results


def load_csv_files(conn: sqlite3.Connection, csv_files: list[Path], max_rows: int | None = None) -> int:
    now = utc_now_iso()
    loaded = 0

    for csv_path in csv_files:
        with csv_path.open("r", encoding="utf-8-sig", errors="replace", newline="") as fh:
            reader = csv.DictReader(fh)
            if not reader.fieldnames:
                print(f"[skip] Empty or headerless CSV: {csv_path.name}")
                continue
            col_map = build_column_map(list(reader.fieldnames))
            batch: list[tuple[Any, ...]] = []

            for raw_row in reader:
                if max_rows is not None and loaded >= max_rows:
                    break
                nct_id = str(raw_row.get(col_map["nct_id"], "")).strip() if "nct_id" in col_map else ""
                sponsor = str(raw_row.get(col_map["sponsor"], "")).strip() if "sponsor" in col_map else ""
                title = str(raw_row.get(col_map["title"], "")).strip() if "title" in col_map else ""
                summary = str(raw_row.get(col_map["summary"], "")).strip() if "summary" in col_map else ""
                phase = str(raw_row.get(col_map["phase"], "")).strip() if "phase" in col_map else ""
                enrollment = parse_int(raw_row.get(col_map["enrollment"])) if "enrollment" in col_map else None
                status = str(raw_row.get(col_map["status"], "")).strip() if "status" in col_map else ""
                condition = str(raw_row.get(col_map["condition"], "")).strip() if "condition" in col_map else ""
                start_year, start_month = parse_start_date_fallback(raw_row, col_map)

                if not any((nct_id, sponsor, title, summary)):
                    continue

                rec = {
                    "nct_id": nct_id or None,
                    "sponsor": sponsor,
                    "title": title,
                    "summary": summary,
                    "start_year": start_year,
                    "start_month": start_month,
                    "phase": phase,
                    "enrollment": enrollment,
                    "status": status,
                    "condition": condition,
                }
                content_text = compose_record_text(rec)
                content_hash = hashlib.sha256(content_text.encode("utf-8")).hexdigest()[:16]

                batch.append((
                    rec["nct_id"], rec["sponsor"], rec["title"], rec["summary"],
                    rec["start_year"], rec["start_month"], rec["phase"], rec["enrollment"],
                    rec["status"], rec["condition"], csv_path.name, content_text,
                    content_hash, now,
                ))
                loaded += 1

                if len(batch) >= 500:
                    _upsert_batch(conn, batch)
                    batch.clear()

            if batch:
                _upsert_batch(conn, batch)
                batch.clear()

    return loaded


def _upsert_batch(conn: sqlite3.Connection, batch: list[tuple[Any, ...]]) -> None:
    conn.executemany(
        """
        INSERT INTO pharma_records (
            nct_id, sponsor, title, summary, start_year, start_month,
            phase, enrollment, status, condition, source_file,
            content_text, content_hash, ingested_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(nct_id) DO UPDATE SET
            sponsor=excluded.sponsor,
            title=excluded.title,
            summary=excluded.summary,
            start_year=excluded.start_year,
            start_month=excluded.start_month,
            phase=excluded.phase,
            enrollment=excluded.enrollment,
            status=excluded.status,
            condition=excluded.condition,
            source_file=excluded.source_file,
            content_text=excluded.content_text,
            content_hash=excluded.content_hash,
            ingested_at=excluded.ingested_at
        """,
        batch,
    )
    conn.commit()


def index_embeddings(conn: sqlite3.Connection, base_host: str, model: str, batch_size: int) -> int:
    rows = conn.execute(
        """
        SELECT r.id, r.content_text
        FROM pharma_records r
        LEFT JOIN pharma_embeddings e
          ON e.record_id = r.id AND e.model_name = ?
        WHERE e.record_id IS NULL AND r.content_text != ''
        ORDER BY r.id ASC
        """,
        (model,),
    ).fetchall()

    if not rows:
        return 0

    ok, reason = check_ollama_embed_available(base_host, model)
    if not ok:
        print(f"[warn] Skipping embeddings: {reason}")
        return 0

    now = utc_now_iso()
    indexed = 0
    total = len(rows)
    for start in range(0, total, max(1, batch_size)):
        chunk = rows[start:start + max(1, batch_size)]
        texts = [row[1] for row in chunk]
        vectors = embed_batch(base_host, model, texts)
        payload = [
            (chunk[i][0], model, len(vectors[i]), json.dumps(vectors[i]), now)
            for i in range(len(chunk))
            if vectors[i]
        ]
        if payload:
            conn.executemany(
                """
                INSERT OR REPLACE INTO pharma_embeddings (
                    record_id, model_name, embedding_dim, embedding_json, embedded_at
                ) VALUES (?, ?, ?, ?, ?)
                """,
                payload,
            )
            conn.commit()
            indexed += len(payload)
        print(f"  Embedded {min(start + len(chunk), total)}/{total} records…", flush=True)

    return indexed


def print_summary(conn: sqlite3.Connection, db_path: Path, elapsed_sec: float, newly_indexed: int) -> None:
    total_rows = int(conn.execute("SELECT COUNT(*) FROM pharma_records").fetchone()[0])
    unique_sponsors = int(conn.execute("SELECT COUNT(DISTINCT sponsor) FROM pharma_records WHERE sponsor != ''").fetchone()[0])
    total_embeddings = int(conn.execute("SELECT COUNT(*) FROM pharma_embeddings").fetchone()[0])
    phase_rows = conn.execute("SELECT phase, COUNT(*) FROM pharma_records GROUP BY phase ORDER BY COUNT(*) DESC").fetchall()

    phase_counter = Counter({(p if p else "Unspecified"): c for p, c in phase_rows})

    print("\n=== Pharma Ingestion Summary ===")
    print(f"Database:           {db_path}")
    print(f"Total rows:         {total_rows}")
    print(f"Unique sponsors:    {unique_sponsors}")
    print(f"Embeddings indexed: {total_embeddings} (+{newly_indexed} new)")
    if phase_counter:
        print("Phases:")
        for label, count in phase_counter.most_common(12):
            print(f"  - {label}: {count}")
    print(f"Elapsed:            {elapsed_sec:.2f}s")


def main() -> int:
    parser = argparse.ArgumentParser(description="Ingest local Kaggle pharma CSVs into data/sovereign.db with Ollama embeddings")
    parser.add_argument("--dir", type=Path, default=DEFAULT_DATA_DIR, help="Directory containing pharma CSV files (default: data/pharma)")
    parser.add_argument("--db", type=Path, default=DEFAULT_DB_PATH, help="SQLite DB path (default: data/sovereign.db)")
    parser.add_argument("--ollama-host", default=DEFAULT_OLLAMA_HOST, help="Local Ollama host (default: http://127.0.0.1:11434)")
    parser.add_argument("--model", default=DEFAULT_EMBED_MODEL, help="Ollama embedding model (default: nomic-embed-text)")
    parser.add_argument("--batch-size", type=int, default=32, help="Embedding batch size (default: 32)")
    parser.add_argument("--max-rows", type=int, default=None, help="Optional cap on rows to ingest per run")
    parser.add_argument("--skip-embeddings", action="store_true", help="Load CSV rows without generating vector embeddings")
    args = parser.parse_args()

    data_dir: Path = args.dir.resolve()
    data_dir.mkdir(parents=True, exist_ok=True)
    db_path: Path = args.db.resolve()
    db_path.parent.mkdir(parents=True, exist_ok=True)
    base_host = normalize_ollama_host(args.ollama_host)

    csv_files = sorted(data_dir.glob("*.csv"))
    conn = sqlite3.connect(str(db_path))
    init_schema(conn)

    if not csv_files:
        existing = int(conn.execute("SELECT COUNT(*) FROM pharma_records").fetchone()[0])
        print(f"No CSV files found in: {data_dir}")
        print("\nHow to load your local pharma dataset:")
        print(f"  1. Download your Kaggle Clinical Trials CSV and place it in: {data_dir}/")
        print("     (Supported columns: NCT, Sponsor, Title, Summary, Start Year, Start Month, Phase, Enrollment, Status, Condition)")
        print("  2. Re-run: python backend/pharma_ingest.py")
        if existing:
            print(f"\nNote: {existing} existing record(s) are already stored in {db_path}.")
        conn.close()
        return 0

    started = time.perf_counter()
    print(f"Found {len(csv_files)} CSV file(s) in {data_dir}:")
    for f in csv_files:
        print(f"  - {f.name} ({f.stat().st_size / (1024 * 1024):.2f} MB)")

    loaded = load_csv_files(conn, csv_files, max_rows=args.max_rows)
    print(f"Loaded/updated {loaded} record(s) into pharma_records.")

    newly_indexed = 0
    if not args.skip_embeddings:
        newly_indexed = index_embeddings(conn, base_host, args.model, args.batch_size)

    print_summary(conn, db_path, time.perf_counter() - started, newly_indexed)
    conn.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
