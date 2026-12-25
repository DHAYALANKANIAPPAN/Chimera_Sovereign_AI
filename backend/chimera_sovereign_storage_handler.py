"""
File:    backend/chimera_sovereign_storage_handler.py
Project: Chimera Sovereign AI
Purpose: Thread-safe SQLite persistence handler with ZERO mock/fake seed data.
         Dependencies, alerts, registered models, audit logs, and continuity
         runs all start empty and reflect only real user actions and real events.
         Only standard policy templates (0 hits) and scenario definitions exist
         initially so the rules engine and simulator are immediately usable.
"""

from __future__ import annotations

import json
import sqlite3
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


def utc_now_iso() -> str:
    """Return an ISO-8601 UTC timestamp string."""
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


class ChimeraSovereignStorageHandler:
    """Manages SQLite tables for the Chimera Sovereign AI control plane."""

    def __init__(self, db_path: Path | None = None) -> None:
        self.db_path = db_path or (Path(__file__).resolve().parent / "chimera_sovereign_data.db")
        self._lock = threading.Lock()
        self._conn = sqlite3.connect(str(self.db_path), check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._initialize_schema()
        self._seed_config_templates_if_empty()

    def _initialize_schema(self) -> None:
        with self._lock:
            self._conn.executescript(
                """
                PRAGMA journal_mode=WAL;

                CREATE TABLE IF NOT EXISTS dependencies (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL,
                    layer TEXT NOT NULL,
                    foreign_reach TEXT NOT NULL DEFAULT 'None',
                    exit_time_days INTEGER NOT NULL DEFAULT 14,
                    risk TEXT NOT NULL DEFAULT 'Low',
                    used_by TEXT NOT NULL DEFAULT 'Internal',
                    replacement TEXT NOT NULL DEFAULT 'None',
                    owner TEXT NOT NULL DEFAULT 'Unassigned',
                    exit_plan_ready INTEGER NOT NULL DEFAULT 0,
                    exit_plan_note TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS policies (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    condition_type TEXT NOT NULL,
                    action_rule TEXT NOT NULL,
                    hits_count INTEGER NOT NULL DEFAULT 0,
                    enforcement TEXT NOT NULL DEFAULT 'Monitor',
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS dismissed_alerts (
                    alert_key TEXT PRIMARY KEY,
                    dismissed_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS registered_models (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL UNIQUE,
                    location TEXT NOT NULL,
                    weight_type TEXT NOT NULL,
                    sovereign INTEGER NOT NULL DEFAULT 1,
                    notes TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS audit_logs (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    timestamp TEXT NOT NULL,
                    model_name TEXT NOT NULL,
                    data_category TEXT NOT NULL,
                    protection_note TEXT NOT NULL,
                    policy_decision TEXT NOT NULL,
                    routing_label TEXT NOT NULL,
                    sovereign INTEGER NOT NULL DEFAULT 1,
                    latency_ms INTEGER NOT NULL DEFAULT 0,
                    prompt_tokens INTEGER NOT NULL DEFAULT 0,
                    completion_tokens INTEGER NOT NULL DEFAULT 0,
                    prompt_preview TEXT NOT NULL DEFAULT ''
                );

                CREATE TABLE IF NOT EXISTS continuity_scenarios (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    scenario_key TEXT NOT NULL,
                    name TEXT NOT NULL,
                    description TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS continuity_runs (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    scenario_id INTEGER,
                    scenario_name TEXT NOT NULL,
                    services_running_pct INTEGER NOT NULL,
                    recovery_days INTEGER NOT NULL,
                    risk_exposure TEXT NOT NULL,
                    run_log_json TEXT NOT NULL,
                    gaps_json TEXT NOT NULL,
                    run_by TEXT NOT NULL DEFAULT 'Local Lab',
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS pharma_graph_traces (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    trace_id TEXT NOT NULL,
                    use_case_id TEXT NOT NULL,
                    use_case_label TEXT NOT NULL,
                    input_preview TEXT NOT NULL,
                    break_stop_status TEXT NOT NULL,
                    models_chain TEXT NOT NULL,
                    langfuse_exported INTEGER NOT NULL DEFAULT 0,
                    total_latency_ms INTEGER NOT NULL DEFAULT 0,
                    golden_output_json TEXT NOT NULL,
                    spans_json TEXT NOT NULL,
                    citations_json TEXT NOT NULL,
                    rule_flags_json TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS agent_flows (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    graph_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                """
            )
            self._conn.commit()

    def _seed_config_templates_if_empty(self) -> None:
        """Seed only active rule configs and scenario definitions (zero fake data/events)."""
        now = utc_now_iso()
        with self._lock:
            pol_count = self._conn.execute("SELECT COUNT(*) FROM policies").fetchone()[0]
            if pol_count == 0:
                self._conn.executemany(
                    "INSERT INTO policies (condition_type, action_rule, hits_count, enforcement, created_at) VALUES (?, ?, 0, ?, ?)",
                    [
                        ("Personal data", "Keep on premises", "Enforce", now),
                        ("Account numbers", "Mask before sending", "Enforce", now),
                        ("Source code", "Keep on premises", "Enforce", now),
                        ("Customer prompts", "Never train external models", "Enforce", now),
                        ("Health records", "Keep on premises", "Enforce", now),
                        ("Public content", "Allow external models", "Monitor", now),
                    ],
                )

            scen_count = self._conn.execute("SELECT COUNT(*) FROM continuity_scenarios").fetchone()[0]
            legacy_keys = {
                r[0]
                for r in self._conn.execute("SELECT scenario_key FROM continuity_scenarios").fetchall()
            }
            runs_count = self._conn.execute("SELECT COUNT(*) FROM continuity_runs").fetchone()[0]
            real_templates = [
                ("ollama_runtime", "Model Runtime", "Live check of the model runtime and installed models.", now),
                ("ram_status", "RAM Slot & /api/ps", "Checks live loaded models against the 1-model RAM limit.", now),
                ("sqlite_wal", "Database Durability", "Verifies database integrity and storage health.", now),
                ("fallback_models", "Fallback Model Availability", "Checks that alternate local chat models exist for failover.", now),
            ]
            if scen_count == 0:
                self._conn.executemany(
                    "INSERT INTO continuity_scenarios (scenario_key, name, description, created_at) VALUES (?, ?, ?, ?)",
                    real_templates,
                )
            elif runs_count == 0 and legacy_keys.issubset({"model_revoked", "legal_order", "price_shock", "cloud_cutoff"}):
                self._conn.execute("DELETE FROM continuity_scenarios")
                self._conn.executemany(
                    "INSERT INTO continuity_scenarios (scenario_key, name, description, created_at) VALUES (?, ?, ?, ?)",
                    real_templates,
                )

            self._conn.commit()

    def get_sqlite_health(self) -> dict[str, Any]:
        """Run real SQLite durability & integrity checks against the local DB."""
        with self._lock:
            journal_mode = str(self._conn.execute("PRAGMA journal_mode;").fetchone()[0]).lower()
            integrity = str(self._conn.execute("PRAGMA integrity_check;").fetchone()[0])
            audit_count = int(self._conn.execute("SELECT COUNT(*) FROM audit_logs").fetchone()[0])
            dep_count = int(self._conn.execute("SELECT COUNT(*) FROM dependencies").fetchone()[0])
            pol_count = int(self._conn.execute("SELECT COUNT(*) FROM policies").fetchone()[0])
            runs_count = int(self._conn.execute("SELECT COUNT(*) FROM continuity_runs").fetchone()[0])
        size_kb = round(self.db_path.stat().st_size / 1024, 1) if self.db_path.exists() else 0.0
        return {
            "db_path": str(self.db_path),
            "journal_mode": journal_mode,
            "integrity": integrity,
            "size_kb": size_kb,
            "audit_count": audit_count,
            "dependency_count": dep_count,
            "policy_count": pol_count,
            "runs_count": runs_count,
        }

    def sync_local_stack_dependencies(self, ollama_models: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """Ensure real local runtime stack + installed Ollama models appear in dependencies."""
        chat_names = [m["name"] for m in ollama_models if m.get("name") and "embed" not in str(m["name"]).lower()]
        core_entries = [
            {
                "name": "Chimera Sovereign Server",
                "layer": "Platform",
                "foreign_reach": "None",
                "exit_time_days": 0,
                "risk": "Low",
                "used_by": "Web UI & API",
                "replacement": "Restart python backend/chimera_sovereign_service.py",
                "owner": "Local Host",
                "exit_plan_ready": 1,
                "exit_plan_note": "Self-contained web and API service.",
            },
            {
                "name": "Model Runtime Daemon",
                "layer": "Infrastructure",
                "foreign_reach": "None",
                "exit_time_days": 0,
                "risk": "Low",
                "used_by": "Model Gateway & AI Workspace",
                "replacement": "Restart model runtime",
                "owner": "System",
                "exit_plan_ready": 1,
                "exit_plan_note": "Managed model runtime service.",
            },
            {
                "name": "Audit Store",
                "layer": "Data",
                "foreign_reach": "None",
                "exit_time_days": 0,
                "risk": "Low",
                "used_by": "Policies, Audit Logs & Continuity Runs",
                "replacement": "DB backup / restore",
                "owner": "System",
                "exit_plan_ready": 1,
                "exit_plan_note": "Structured audit and configuration store.",
            },
        ]

        model_entries = []
        for m in ollama_models:
            name = str(m.get("name") or "").strip()
            if not name:
                continue
            is_embed = "embed" in name.lower()
            fallback = "None"
            if not is_embed:
                others = [c for c in chat_names if c != name]
                fallback = others[0] if others else "None"
            size_gb = m.get("size_gb", 0)
            model_entries.append({
                "name": name,
                "layer": "Model",
                "foreign_reach": "None",
                "exit_time_days": 0,
                "risk": "Low",
                "used_by": "Embeddings / Search" if is_embed else "Chat & Auto-Router",
                "replacement": "Re-index embeddings" if is_embed else fallback,
                "owner": "Ollama",
                "exit_plan_ready": 1 if (is_embed or fallback != "None") else 0,
                "exit_plan_note": (
                    f"Installed model ({size_gb} GB)."
                ),
            })

        now = utc_now_iso()
        with self._lock:
            existing_names = {
                str(r[0]) for r in self._conn.execute("SELECT name FROM dependencies").fetchall()
            }
            for item in core_entries + model_entries:
                if item["name"] in existing_names:
                    continue
                self._conn.execute(
                    """
                    INSERT INTO dependencies (
                        name, layer, foreign_reach, exit_time_days, risk,
                        used_by, replacement, owner, exit_plan_ready,
                        exit_plan_note, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        item["name"],
                        item["layer"],
                        item["foreign_reach"],
                        item["exit_time_days"],
                        item["risk"],
                        item["used_by"],
                        item["replacement"],
                        item["owner"],
                        item["exit_plan_ready"],
                        item["exit_plan_note"],
                        now,
                    ),
                )
            self._conn.commit()
            rows = self._conn.execute("SELECT * FROM dependencies ORDER BY id ASC").fetchall()
            return [dict(r) for r in rows]

    # ------------------------------------------------------------------
    # Dashboard & Summary (Strictly Real Data)
    # ------------------------------------------------------------------
    def get_dashboard_metrics(self) -> dict[str, Any]:
        with self._lock:
            deps = [dict(r) for r in self._conn.execute("SELECT * FROM dependencies ORDER BY id").fetchall()]
            policies = [dict(r) for r in self._conn.execute("SELECT * FROM policies ORDER BY id").fetchall()]
            logs = [dict(r) for r in self._conn.execute("SELECT * FROM audit_logs ORDER BY id DESC LIMIT 500").fetchall()]
            dismissed = {r[0] for r in self._conn.execute("SELECT alert_key FROM dismissed_alerts").fetchall()}

        total_deps = len(deps)
        exit_ready = sum(1 for d in deps if d["exit_plan_ready"])
        total_policies = len(policies)
        enforced_policies = sum(1 for p in policies if str(p["enforcement"]).lower() == "enforce")

        total_reqs = len(logs)
        sovereign_reqs = sum(1 for log in logs if log["sovereign"] and log["policy_decision"] != "Blocked")
        blocked_reqs = sum(1 for log in logs if log["policy_decision"] == "Blocked")
        masked_reqs = sum(1 for log in logs if log["policy_decision"] == "Masked")
        non_blocked_latencies = [int(log["latency_ms"]) for log in logs if log["latency_ms"] > 0 and log["policy_decision"] != "Blocked"]
        avg_latency_ms = round(sum(non_blocked_latencies) / len(non_blocked_latencies)) if non_blocked_latencies else None
        sovereign_pct = round((sovereign_reqs / total_reqs) * 100) if total_reqs else None

        # Only build real traffic buckets from actual logged requests.
        traffic_buckets = self._build_traffic_buckets(logs)
        recent_requests = logs[:8]
        activity_events = [
            {
                "timestamp": log["timestamp"],
                "blocked": str(log.get("policy_decision", "")) == "Blocked",
            }
            for log in logs
        ]

        # Real per-model latency summary computed strictly from audit_logs.
        model_stats: dict[str, dict[str, Any]] = {}
        for log in logs:
            name = log["model_name"]
            entry = model_stats.setdefault(name, {"count": 0, "blocked": 0, "latencies": []})
            entry["count"] += 1
            if log["policy_decision"] == "Blocked":
                entry["blocked"] += 1
            if log["latency_ms"] > 0 and log["policy_decision"] != "Blocked":
                entry["latencies"].append(int(log["latency_ms"]))

        model_activity = [
            {
                "model_name": name,
                "requests": stats["count"],
                "blocked": stats["blocked"],
                "avg_latency_ms": round(sum(stats["latencies"]) / len(stats["latencies"])) if stats["latencies"] else None,
            }
            for name, stats in model_stats.items()
        ]

        return {
            "dependencies": deps,
            "total_dependencies": total_deps,
            "exit_ready_count": exit_ready,
            "enforced_policies": enforced_policies,
            "total_policies": total_policies,
            "total_requests": total_reqs,
            "blocked_requests": blocked_reqs,
            "masked_requests": masked_reqs,
            "avg_latency_ms": avg_latency_ms,
            "recent_requests": recent_requests,
            "activity_events": activity_events,
            "sovereign_pct": sovereign_pct,
            "traffic_buckets": traffic_buckets,
            "model_activity": model_activity,
            "dismissed_alerts": dismissed,
        }

    @staticmethod
    def _build_traffic_buckets(logs: list[dict[str, Any]]) -> list[dict[str, Any]]:
        bucket_count = 6
        if not logs:
            return []
        ordered = list(reversed(logs))
        buckets = [{"label": f"#{i+1}", "sovereign": 0, "external": 0} for i in range(bucket_count)]
        for idx, item in enumerate(ordered):
            b_idx = min(bucket_count - 1, int(idx * bucket_count / max(len(ordered), 1)))
            if item["sovereign"] and item["policy_decision"] != "Blocked":
                buckets[b_idx]["sovereign"] += 1
            else:
                buckets[b_idx]["external"] += 1
        return buckets

    def dismiss_alert(self, alert_key: str) -> None:
        with self._lock:
            self._conn.execute(
                "INSERT OR REPLACE INTO dismissed_alerts (alert_key, dismissed_at) VALUES (?, ?)",
                (alert_key, utc_now_iso()),
            )
            self._conn.commit()

    # ------------------------------------------------------------------
    # Dependencies CRUD
    # ------------------------------------------------------------------
    def list_dependencies(self, layer: str | None = None) -> list[dict[str, Any]]:
        with self._lock:
            if layer and layer.lower() != "all":
                rows = self._conn.execute(
                    "SELECT * FROM dependencies WHERE LOWER(layer) = LOWER(?) ORDER BY id DESC",
                    (layer,),
                ).fetchall()
            else:
                rows = self._conn.execute("SELECT * FROM dependencies ORDER BY id DESC").fetchall()
            return [dict(r) for r in rows]

    def add_dependency(self, payload: dict[str, Any]) -> dict[str, Any]:
        values = (
            str(payload.get("name", "")).strip() or "Unnamed dependency",
            str(payload.get("layer", "Model")).strip(),
            str(payload.get("foreign_reach", "None")).strip() or "None",
            max(0, int(payload.get("exit_time_days") or 14)),
            str(payload.get("risk", "Low")).strip() or "Low",
            str(payload.get("used_by", "Internal")).strip() or "Internal",
            str(payload.get("replacement", "None")).strip() or "None",
            str(payload.get("owner", "Unassigned")).strip() or "Unassigned",
            1 if payload.get("exit_plan_ready") else 0,
            str(payload.get("exit_plan_note", "")).strip(),
            utc_now_iso(),
        )
        with self._lock:
            cur = self._conn.execute(
                """
                INSERT INTO dependencies (
                    name, layer, foreign_reach, exit_time_days, risk,
                    used_by, replacement, owner, exit_plan_ready,
                    exit_plan_note, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                values,
            )
            self._conn.commit()
            row = self._conn.execute("SELECT * FROM dependencies WHERE id = ?", (cur.lastrowid,)).fetchone()
            return dict(row)

    def mark_exit_plan_ready(self, dep_id: int, note: str = "") -> dict[str, Any] | None:
        with self._lock:
            existing = self._conn.execute("SELECT * FROM dependencies WHERE id = ?", (dep_id,)).fetchone()
            if not existing:
                return None
            clean_note = note.strip() or f"Exit plan marked ready ({existing['replacement']}) on {utc_now_iso()[:10]}."
            self._conn.execute(
                "UPDATE dependencies SET exit_plan_ready = 1, exit_plan_note = ? WHERE id = ?",
                (clean_note, dep_id),
            )
            self._conn.commit()
            row = self._conn.execute("SELECT * FROM dependencies WHERE id = ?", (dep_id,)).fetchone()
            return dict(row)

    def delete_dependency(self, dep_id: int) -> bool:
        with self._lock:
            cur = self._conn.execute("DELETE FROM dependencies WHERE id = ?", (dep_id,))
            self._conn.commit()
            return cur.rowcount > 0

    # ------------------------------------------------------------------
    # Policies CRUD & Hit Tracking
    # ------------------------------------------------------------------
    def list_policies(self) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute("SELECT * FROM policies ORDER BY id ASC").fetchall()
            return [dict(r) for r in rows]

    def add_policy(self, condition_type: str, action_rule: str) -> dict[str, Any]:
        with self._lock:
            cur = self._conn.execute(
                "INSERT INTO policies (condition_type, action_rule, hits_count, enforcement, created_at) VALUES (?, ?, 0, 'Monitor', ?)",
                (condition_type.strip(), action_rule.strip(), utc_now_iso()),
            )
            self._conn.commit()
            row = self._conn.execute("SELECT * FROM policies WHERE id = ?", (cur.lastrowid,)).fetchone()
            return dict(row)

    def toggle_policy_enforcement(self, policy_id: int) -> dict[str, Any] | None:
        with self._lock:
            existing = self._conn.execute("SELECT * FROM policies WHERE id = ?", (policy_id,)).fetchone()
            if not existing:
                return None
            next_mode = "Monitor" if str(existing["enforcement"]).lower() == "enforce" else "Enforce"
            self._conn.execute("UPDATE policies SET enforcement = ? WHERE id = ?", (next_mode, policy_id))
            self._conn.commit()
            row = self._conn.execute("SELECT * FROM policies WHERE id = ?", (policy_id,)).fetchone()
            return dict(row)

    def delete_policy(self, policy_id: int) -> bool:
        with self._lock:
            cur = self._conn.execute("DELETE FROM policies WHERE id = ?", (policy_id,))
            self._conn.commit()
            return cur.rowcount > 0

    def increment_policy_hits(self, policy_ids: list[int]) -> None:
        if not policy_ids:
            return
        with self._lock:
            self._conn.executemany(
                "UPDATE policies SET hits_count = hits_count + 1 WHERE id = ?",
                [(pid,) for pid in policy_ids],
            )
            self._conn.commit()

    # ------------------------------------------------------------------
    # Registered Models (User-added only — zero mock models)
    # ------------------------------------------------------------------
    def list_registered_models(self) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute("SELECT * FROM registered_models ORDER BY sovereign DESC, id ASC").fetchall()
            return [dict(r) for r in rows]

    def register_model(self, payload: dict[str, Any]) -> dict[str, Any]:
        name = str(payload.get("name", "")).strip()
        location = str(payload.get("location", "127.0.0.1:11434")).strip()
        weight_type = str(payload.get("weight_type", "Open weight")).strip()
        sovereign = 1 if payload.get("sovereign", True) else 0
        notes = str(payload.get("notes", "")).strip()
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO registered_models (name, location, weight_type, sovereign, notes, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(name) DO UPDATE SET
                    location=excluded.location,
                    weight_type=excluded.weight_type,
                    sovereign=excluded.sovereign,
                    notes=excluded.notes
                """,
                (name, location, weight_type, sovereign, notes, utc_now_iso()),
            )
            self._conn.commit()
            row = self._conn.execute("SELECT * FROM registered_models WHERE name = ?", (name,)).fetchone()
            return dict(row)

    # ------------------------------------------------------------------
    # Audit Logs
    # ------------------------------------------------------------------
    def record_audit_log(self, entry: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            cur = self._conn.execute(
                """
                INSERT INTO audit_logs (
                    timestamp, model_name, data_category, protection_note,
                    policy_decision, routing_label, sovereign, latency_ms,
                    prompt_tokens, completion_tokens, prompt_preview
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    utc_now_iso(),
                    str(entry.get("model_name", "")),
                    str(entry.get("data_category", "Public content")),
                    str(entry.get("protection_note", "")),
                    str(entry.get("policy_decision", "Allowed")),
                    str(entry.get("routing_label", "")),
                    1 if entry.get("sovereign", True) else 0,
                    int(entry.get("latency_ms") or 0),
                    int(entry.get("prompt_tokens") or 0),
                    int(entry.get("completion_tokens") or 0),
                    str(entry.get("prompt_preview", ""))[:120],
                ),
            )
            self._conn.commit()
            row = self._conn.execute("SELECT * FROM audit_logs WHERE id = ?", (cur.lastrowid,)).fetchone()
            return dict(row)

    def list_audit_logs(self, limit: int = 100) -> list[dict[str, Any]]:
        safe_limit = max(1, min(500, int(limit)))
        with self._lock:
            rows = self._conn.execute("SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?", (safe_limit,)).fetchall()
            return [dict(r) for r in rows]

    # ------------------------------------------------------------------
    # Continuity Scenarios & Runs
    # ------------------------------------------------------------------
    def list_scenarios(self) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute("SELECT * FROM continuity_scenarios ORDER BY id ASC").fetchall()
            return [dict(r) for r in rows]

    def add_scenario(self, name: str, description: str, scenario_key: str = "custom") -> dict[str, Any]:
        with self._lock:
            cur = self._conn.execute(
                "INSERT INTO continuity_scenarios (scenario_key, name, description, created_at) VALUES (?, ?, ?, ?)",
                (scenario_key.strip() or "custom", name.strip(), description.strip(), utc_now_iso()),
            )
            self._conn.commit()
            row = self._conn.execute("SELECT * FROM continuity_scenarios WHERE id = ?", (cur.lastrowid,)).fetchone()
            return dict(row)

    def record_continuity_run(self, result: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            cur = self._conn.execute(
                """
                INSERT INTO continuity_runs (
                    scenario_id, scenario_name, services_running_pct, recovery_days,
                    risk_exposure, run_log_json, gaps_json, run_by, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    result.get("scenario_id"),
                    str(result.get("scenario_name", "")),
                    int(result.get("services_running_pct") or 0),
                    int(result.get("recovery_days") or 0),
                    str(result.get("risk_exposure", "Medium")),
                    json.dumps(result.get("run_log") or []),
                    json.dumps(result.get("gaps") or []),
                    "Local Lab",
                    utc_now_iso(),
                ),
            )
            self._conn.commit()
            row = self._conn.execute("SELECT * FROM continuity_runs WHERE id = ?", (cur.lastrowid,)).fetchone()
            return self._hydrate_run_row(row)

    def list_continuity_runs(self, limit: int = 12) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute("SELECT * FROM continuity_runs ORDER BY id DESC LIMIT ?", (max(1, min(50, limit)),)).fetchall()
            return [self._hydrate_run_row(r) for r in rows]

    @staticmethod
    def _hydrate_run_row(row: sqlite3.Row) -> dict[str, Any]:
        data = dict(row)
        data["run_log"] = json.loads(data.pop("run_log_json", "[]"))
        data["gaps"] = json.loads(data.pop("gaps_json", "[]"))
        return data

    # ── Offline LangGraph / Langfuse-compatible Trace Store ──────────────────
    def record_pharma_trace(self, trace: dict[str, Any]) -> dict[str, Any]:
        """Persist a completed Pharma Graph run and all per-node spans in SQLite."""
        with self._lock:
            cur = self._conn.execute(
                """
                INSERT INTO pharma_graph_traces (
                    trace_id, use_case_id, use_case_label, input_preview,
                    break_stop_status, models_chain, langfuse_exported,
                    total_latency_ms, golden_output_json, spans_json,
                    citations_json, rule_flags_json, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    str(trace.get("trace_id") or ""),
                    str(trace.get("use_case_id") or ""),
                    str(trace.get("use_case_label") or ""),
                    str(trace.get("input_preview") or "")[:240],
                    str(trace.get("break_stop_status") or "PASS"),
                    str(trace.get("models_chain") or ""),
                    1 if trace.get("langfuse_exported") else 0,
                    int(trace.get("total_latency_ms") or 0),
                    json.dumps(trace.get("golden_output") or {}),
                    json.dumps(trace.get("spans") or []),
                    json.dumps(trace.get("citations") or []),
                    json.dumps(trace.get("rule_flags") or []),
                    utc_now_iso(),
                ),
            )
            self._conn.commit()
            row = self._conn.execute(
                "SELECT * FROM pharma_graph_traces WHERE id = ?",
                (cur.lastrowid,),
            ).fetchone()
            return self._hydrate_pharma_trace_row(row)

    def list_pharma_traces(self, limit: int = 20) -> list[dict[str, Any]]:
        """Return newest offline Pharma Graph traces including full node spans."""
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM pharma_graph_traces ORDER BY id DESC LIMIT ?",
                (max(1, min(50, limit)),),
            ).fetchall()
            return [self._hydrate_pharma_trace_row(r) for r in rows]

    @staticmethod
    def _hydrate_pharma_trace_row(row: sqlite3.Row) -> dict[str, Any]:
        data = dict(row)
        data["langfuse_exported"] = bool(data.get("langfuse_exported"))
        data["golden_output"] = json.loads(data.pop("golden_output_json", "{}"))
        data["spans"] = json.loads(data.pop("spans_json", "[]"))
        data["citations"] = json.loads(data.pop("citations_json", "[]"))
        data["rule_flags"] = json.loads(data.pop("rule_flags_json", "[]"))
        return data

    # ── Custom Drag-and-Drop Agent Flows ─────────────────────────────────────
    @staticmethod
    def default_domain_flows() -> list[dict[str, Any]]:
        """Return both domain-authentic starter DAG flows matching enterprise pharma standards."""
        return [
            {
                "id": "pv_icsr_triage",
                "name": "Pharmacovigilance — ICSR AE Triage",
                "description": "End-to-end ICSR intake, MedDRA PT/SOC coding, ICH-E2D seriousness assessment, and 7/15-day expedited vs PBRER routing.",
                "nodes": [
                    {
                        "id": "pv_intake",
                        "type": "input",
                        "label": "ICSR Case Intake",
                        "x": 40,
                        "y": 90,
                        "config": {"description": "Patient ID, suspect product, reporter narrative, and reaction onset."},
                    },
                    {
                        "id": "pv_safety_db",
                        "type": "rag",
                        "label": "Safety DB & Trial Lookup",
                        "x": 40,
                        "y": 270,
                        "config": {"dataset": "data/sovereign.db", "top_k": 4},
                    },
                    {
                        "id": "pv_meddra_agent",
                        "type": "agent",
                        "label": "MedDRA Coding & AE Extractor",
                        "x": 330,
                        "y": 175,
                        "config": {
                            "model": "llama3.2:3b",
                            "temperature": 0.1,
                            "max_tokens": 384,
                            "system_prompt": (
                                "You are a Senior Pharmacovigilance Case Processor. Extract ONLY factual ICSR data from the "
                                "reporter narrative: Suspect Product, Patient/Subject ID, Reporter Type, verbatim Adverse Event(s), "
                                "MedDRA Preferred Term (PT) & System Organ Class (SOC), Onset/Latency, Clinical Intervention, and "
                                "Outcome. Never diagnose beyond the provided narrative."
                            ),
                        },
                    },
                    {
                        "id": "pv_e2d_gate",
                        "type": "guardrail",
                        "label": "ICH-E2D Seriousness Gate",
                        "x": 620,
                        "y": 175,
                        "config": {"mode": "adverse_event_triage", "enforce": True},
                    },
                    {
                        "id": "pv_output",
                        "type": "output",
                        "label": "ICSR / PBRER Determination",
                        "x": 910,
                        "y": 175,
                        "config": {},
                    },
                ],
                "edges": [
                    {"id": "pv_e1", "source": "pv_intake", "target": "pv_meddra_agent"},
                    {"id": "pv_e2", "source": "pv_safety_db", "target": "pv_meddra_agent"},
                    {"id": "pv_e3", "source": "pv_meddra_agent", "target": "pv_e2d_gate"},
                    {"id": "pv_e4", "source": "pv_e2d_gate", "target": "pv_output"},
                ],
            },
            {
                "id": "ct_protocol_deviation",
                "name": "Protocol Deviation & CAPA",
                "description": "Clinical trial site variance intake, NCT/protocol lookup, ICH-GCP E6(R2) severity triage, and CAPA / TMF disposition.",
                "nodes": [
                    {
                        "id": "pd_intake",
                        "type": "input",
                        "label": "Site Deviation Intake",
                        "x": 40,
                        "y": 90,
                        "config": {"description": "Site ID, Subject ID, protocol event, and visit/PK window variance."},
                    },
                    {
                        "id": "pd_trial_db",
                        "type": "rag",
                        "label": "Trial Protocol DB Lookup",
                        "x": 40,
                        "y": 270,
                        "config": {"dataset": "data/sovereign.db", "top_k": 4},
                    },
                    {
                        "id": "pd_gcp_agent",
                        "type": "agent",
                        "label": "GCP Deviation Parser",
                        "x": 330,
                        "y": 175,
                        "config": {
                            "model": "llama3.2:3b",
                            "temperature": 0.1,
                            "max_tokens": 384,
                            "system_prompt": (
                                "You are a Clinical Quality Assurance (CQA) Manager under ICH-GCP E6(R2). Parse the site "
                                "deviation report concisely into: Site ID, Subject ID, Protocol Reference/NCT, Deviation Category "
                                "(PK Window / Dosing / Informed Consent / Eligibility / Visit Schedule), Time Variance, Affected "
                                "Endpoint, and Recommended Containment. Stick strictly to reported facts."
                            ),
                        },
                    },
                    {
                        "id": "pd_capa_gate",
                        "type": "guardrail",
                        "label": "ICH-GCP Severity & CAPA Gate",
                        "x": 620,
                        "y": 175,
                        "config": {"mode": "protocol_deviation", "enforce": True},
                    },
                    {
                        "id": "pd_output",
                        "type": "output",
                        "label": "CAPA & TMF Determination",
                        "x": 910,
                        "y": 175,
                        "config": {},
                    },
                ],
                "edges": [
                    {"id": "pd_e1", "source": "pd_intake", "target": "pd_gcp_agent"},
                    {"id": "pd_e2", "source": "pd_trial_db", "target": "pd_gcp_agent"},
                    {"id": "pd_e3", "source": "pd_gcp_agent", "target": "pd_capa_gate"},
                    {"id": "pd_e4", "source": "pd_capa_gate", "target": "pd_output"},
                ],
            },
            {
                "id": "pv_social_media_signal",
                "name": "Social Media Signal Detection",
                "description": "Monitors Reddit/X patient posts, maps everyday slang to MedDRA terms and body systems, and flags reportable drug safety signals.",
                "nodes": [
                    {
                        "id": "sm_intake",
                        "type": "input",
                        "label": "Social Post Intake",
                        "x": 40,
                        "y": 90,
                        "config": {"description": "Unstructured post from Reddit, X, or patient forum."},
                    },
                    {
                        "id": "sm_safety_db",
                        "type": "rag",
                        "label": "Safety DB & Trial Lookup",
                        "x": 40,
                        "y": 270,
                        "config": {"dataset": "data/sovereign.db", "top_k": 4},
                    },
                    {
                        "id": "sm_slang_agent",
                        "type": "agent",
                        "label": "Slang-to-MedDRA Extractor",
                        "x": 330,
                        "y": 175,
                        "config": {
                            "model": "llama3.2:3b",
                            "temperature": 0.1,
                            "max_tokens": 384,
                            "system_prompt": (
                                "You are a Social Media Pharmacovigilance Analyst. Read the informal patient post and extract ONLY factual "
                                "items: Source Platform, Patient Handle/ID, Suspect Product, everyday symptom phrases translated into "
                                "standard medical terms (e.g. 'heart racing' -> Palpitations, 'super dizzy' -> Dizziness), and affected body "
                                "systems. Ignore generic sentiment and never fabricate symptoms."
                            ),
                        },
                    },
                    {
                        "id": "sm_signal_gate",
                        "type": "guardrail",
                        "label": "Social PV Signal Gate",
                        "x": 620,
                        "y": 175,
                        "config": {"mode": "social_media_signal", "enforce": True},
                    },
                    {
                        "id": "sm_output",
                        "type": "output",
                        "label": "Signal Report Determination",
                        "x": 910,
                        "y": 175,
                        "config": {},
                    },
                ],
                "edges": [
                    {"id": "sm_e1", "source": "sm_intake", "target": "sm_slang_agent"},
                    {"id": "sm_e2", "source": "sm_safety_db", "target": "sm_slang_agent"},
                    {"id": "sm_e3", "source": "sm_slang_agent", "target": "sm_signal_gate"},
                    {"id": "sm_e4", "source": "sm_signal_gate", "target": "sm_output"},
                ],
            },
            {
                "id": "psp_adherence_triage",
                "name": "Patient Support & Adherence Triage",
                "description": "Detects overlapping clinical misconceptions and financial barriers in patient support messages and routes to the right care team.",
                "nodes": [
                    {
                        "id": "psp_intake",
                        "type": "input",
                        "label": "PSP Message Intake",
                        "x": 40,
                        "y": 90,
                        "config": {"description": "Patient portal message, refill gap, or support transcript."},
                    },
                    {
                        "id": "psp_trial_db",
                        "type": "rag",
                        "label": "Trial & Safety DB Lookup",
                        "x": 40,
                        "y": 270,
                        "config": {"dataset": "data/sovereign.db", "top_k": 4},
                    },
                    {
                        "id": "psp_barrier_agent",
                        "type": "agent",
                        "label": "Adherence Barrier Parser",
                        "x": 330,
                        "y": 175,
                        "config": {
                            "model": "llama3.2:3b",
                            "temperature": 0.1,
                            "max_tokens": 384,
                            "system_prompt": (
                                "You are a Patient Support Program (PSP) Care Coordinator. Read the patient message and extract ONLY factual "
                                "barriers: Suspect Product, Missed Doses/Refills, Clinical Misconceptions (e.g. stopping because pain went away), "
                                "Financial Barriers (deductible, co-pay, out-of-pocket cost), and any Side Effect mentions. Note clearly when "
                                "multiple barriers overlap."
                            ),
                        },
                    },
                    {
                        "id": "psp_gate",
                        "type": "guardrail",
                        "label": "PSP Intervention Gate",
                        "x": 620,
                        "y": 175,
                        "config": {"mode": "patient_adherence", "enforce": True},
                    },
                    {
                        "id": "psp_output",
                        "type": "output",
                        "label": "Intervention Routing Determination",
                        "x": 910,
                        "y": 175,
                        "config": {},
                    },
                ],
                "edges": [
                    {"id": "psp_e1", "source": "psp_intake", "target": "psp_barrier_agent"},
                    {"id": "psp_e2", "source": "psp_trial_db", "target": "psp_barrier_agent"},
                    {"id": "psp_e3", "source": "psp_barrier_agent", "target": "psp_gate"},
                    {"id": "psp_e4", "source": "psp_gate", "target": "psp_output"},
                ],
            },
        ]

    @classmethod
    def default_starter_flow(cls) -> dict[str, Any]:
        """Return primary Pharmacovigilance ICSR Adverse Event Triage DAG flow."""
        return cls.default_domain_flows()[0]

    def list_agent_flows(self) -> list[dict[str, Any]]:
        """Return saved custom flows, ensuring all domain templates exist."""
        with self._lock:
            existing_ids = {
                r[0]
                for r in self._conn.execute("SELECT id FROM agent_flows").fetchall()
            }
            now = utc_now_iso()
            for tpl in self.default_domain_flows():
                if tpl["id"] not in existing_ids:
                    self._conn.execute(
                        "INSERT INTO agent_flows (id, name, description, graph_json, updated_at) VALUES (?, ?, ?, ?, ?)",
                        (tpl["id"], tpl["name"], tpl["description"], json.dumps(tpl), now),
                    )
            self._conn.commit()

            rows = self._conn.execute("SELECT * FROM agent_flows ORDER BY updated_at DESC").fetchall()
            results: list[dict[str, Any]] = []
            for r in rows:
                graph = json.loads(r["graph_json"] or "{}")
                graph["id"] = r["id"]
                graph["name"] = r["name"]
                graph["description"] = r["description"]
                graph["updated_at"] = r["updated_at"]
                results.append(graph)

            # Present flagship flows in order: PV (UC-02), Social Signal (UC-15), PSP Adherence (UC-11), Protocol Deviation (UC-12).
            priority = {
                "pv_icsr_triage": 0,
                "pv_social_media_signal": 1,
                "psp_adherence_triage": 2,
                "ct_protocol_deviation": 3,
                "starter_pharma_rag": 9,
            }
            results.sort(key=lambda g: (priority.get(g["id"], 5), g.get("name", "")))
            return results

    def save_agent_flow(self, flow: dict[str, Any]) -> dict[str, Any]:
        """Insert or update a custom drag-and-drop flow graph in SQLite."""
        flow_id = str(flow.get("id") or "custom_flow").strip()[:64]
        name = str(flow.get("name") or "Untitled Flow").strip()[:80]
        desc = str(flow.get("description") or "").strip()[:240]
        clean_graph = {
            "id": flow_id,
            "name": name,
            "description": desc,
            "nodes": flow.get("nodes") if isinstance(flow.get("nodes"), list) else [],
            "edges": flow.get("edges") if isinstance(flow.get("edges"), list) else [],
        }
        now = utc_now_iso()
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO agent_flows (id, name, description, graph_json, updated_at)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    name=excluded.name,
                    description=excluded.description,
                    graph_json=excluded.graph_json,
                    updated_at=excluded.updated_at
                """,
                (flow_id, name, desc, json.dumps(clean_graph), now),
            )
            self._conn.commit()
        return {**clean_graph, "updated_at": now}

    def delete_agent_flow(self, flow_id: str) -> bool:
        with self._lock:
            cur = self._conn.execute("DELETE FROM agent_flows WHERE id = ?", (flow_id,))
            self._conn.commit()
            return cur.rowcount > 0


