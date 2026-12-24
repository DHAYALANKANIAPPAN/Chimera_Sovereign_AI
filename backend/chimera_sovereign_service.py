"""
File:    backend/chimera_sovereign_service.py
Project: Chimera Sovereign AI
Purpose: Zero-dependency Python HTTP service serving real host telemetry, real
         Ollama model discovery, real models.txt sync status, real SQLite
         governance/audit logs, and the light Chimera UI (ui/) on 127.0.0.1:8080.
         Contains zero mock or fabricated dashboard metrics.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
import mimetypes
import re
import subprocess
import sys
import threading
import time
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, unquote, urlparse

BACKEND_DIR = Path(__file__).resolve().parent
REPO_ROOT = BACKEND_DIR.parent
UI_DIR = REPO_ROOT / "ui"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from chimera_continuity_reckoner import ChimeraContinuityReckoner
from chimera_gateway_adapter import ChimeraGatewayAdapter
from chimera_pharma_graph_service import ChimeraPharmaGraphCoordinator
from chimera_policy_validator import ChimeraPolicyValidator
from chimera_sovereign_storage_handler import ChimeraSovereignStorageHandler

MAX_BODY_BYTES = 1 * 1024 * 1024


class ChimeraSovereignApp:
    """Connects real SQLite persistence, policy engine, telemetry, and local Ollama."""

    def __init__(self) -> None:
        self.storage = ChimeraSovereignStorageHandler()
        self.validator = ChimeraPolicyValidator()
        self.reckoner = ChimeraContinuityReckoner()
        self.gateway = ChimeraGatewayAdapter()
        self.pharma_graph = ChimeraPharmaGraphCoordinator(ollama_host=self.gateway.base_host)
        self.sync_local_dependencies()

    def sync_local_dependencies(self) -> None:
        """Ensure real local stack and installed Ollama models appear in SQLite dependencies."""
        try:
            ollama = self.gateway.list_local_models(timeout_sec=2.0)
            self.storage.sync_local_stack_dependencies(ollama.get("models", []))
        except Exception:
            pass

    AUTO_ROUTER_RULES: tuple[dict[str, Any], ...] = (
        {
            "order": 1,
            "keywords": ("code", "sql", "debug", "refactor", "script", "python", "bash", "api", "schema", "query", "bug", "html", "css"),
            "keywords_label": "code, sql, debug, refactor, script, python, bash, api, schema, query, bug, html, css",
            "model": "qwen3.5:4b",
            "role": "Code & Technical",
            "tone": "brand",
        },
        {
            "order": 2,
            "keywords": ("math", "logic", "calculate", "proof", "verify", "equation", "ratio", "percentage", "variance", "reason"),
            "keywords_label": "math, logic, calculate, proof, verify, equation, ratio, percentage, variance, reason",
            "model": "deepseek-r1:1.5b",
            "role": "Reasoning",
            "tone": "info",
        },
        {
            "order": 3,
            "keywords": (),
            "keywords_label": "General chat, summaries, drafts, and everything else",
            "model": "llama3.2:3b",
            "role": "Fast General",
            "tone": "sov",
        },
    )

    MODEL_ROLE_GUIDE: dict[str, dict[str, Any]] = {
        "llama3.2:3b": {
            "role_label": "Fast General",
            "role_tone": "sov",
            "why_load": "Best default for quick everyday chat and summaries on CPU.",
            "is_embedding": False,
        },
        "qwen3.5:4b": {
            "role_label": "Code & Technical",
            "role_tone": "brand",
            "why_load": "Best for writing, debugging, and SQL.",
            "is_embedding": False,
        },
        "deepseek-r1:1.5b": {
            "role_label": "Reasoning",
            "role_tone": "info",
            "why_load": "Lightweight step-by-step math and logic.",
            "is_embedding": False,
        },
        "mistral:7b": {
            "role_label": "Heavy / Detailed",
            "role_tone": "warn",
            "why_load": "Larger model for complex prompts; slower on CPU.",
            "is_embedding": False,
        },
        "nomic-embed-text:latest": {
            "role_label": "Embeddings",
            "role_tone": "muted",
            "why_load": "Used for document search, not chat.",
            "is_embedding": True,
        },
        "nomic-embed-text": {
            "role_label": "Embeddings",
            "role_tone": "muted",
            "why_load": "Used for document search, not chat.",
            "is_embedding": True,
        },
    }

    def _describe_model(self, name: str, sovereign: bool) -> dict[str, Any]:
        meta = self.MODEL_ROLE_GUIDE.get(name)
        if meta:
            return meta
        lower = name.lower()
        if "embed" in lower:
            return {"role_label": "Embeddings", "role_tone": "muted", "why_load": "Used for document search, not chat.", "is_embedding": True}
        if not sovereign:
            return {"role_label": "External Test", "role_tone": "danger", "why_load": "Registered to test policy blocking rules.", "is_embedding": False}
        return {"role_label": "Local Model", "role_tone": "sov", "why_load": "Available for private local inference.", "is_embedding": False}

    def resolve_auto_model(self, prompt: str, installed_names: set[str]) -> tuple[str, str]:
        """Select the best installed local chat model based on real keyword rules."""
        lower = (prompt or "").lower()
        for rule in self.AUTO_ROUTER_RULES:
            kws = rule["keywords"]
            target = rule["model"]
            if kws and any(k in lower for k in kws) and target in installed_names:
                return target, f"Auto-Router → {target} ({rule['role']})"
        fallback_order = ("llama3.2:3b", "qwen3.5:4b", "mistral:7b", "deepseek-r1:1.5b")
        for candidate in fallback_order:
            if candidate in installed_names:
                return candidate, f"Auto-Router → {candidate} (Fast General default)"
        any_chat = sorted(n for n in installed_names if "embed" not in n.lower())
        if any_chat:
            return any_chat[0], f"Auto-Router → {any_chat[0]}"
        return "llama3.2:3b", "Auto-Router fallback"

    def build_models_payload(self) -> dict[str, Any]:
        """Merge live Ollama /api/tags, /api/ps RAM status, models.txt, and registered models."""
        ollama_status = self.gateway.list_local_models()
        loaded_list = self.gateway.list_loaded_models() if ollama_status["online"] else []
        loaded_set = set(loaded_list)
        installed_map = {m["name"]: m for m in ollama_status.get("models", [])}
        txt_models = self.gateway.read_models_txt()
        registered = {r["name"]: r for r in self.storage.list_registered_models()}

        ordered_names: list[str] = []
        for source in (list(installed_map.keys()), txt_models, list(registered.keys())):
            for name in source:
                if name not in ordered_names:
                    ordered_names.append(name)

        models: list[dict[str, Any]] = []
        for name in ordered_names:
            live = installed_map.get(name)
            reg = registered.get(name)
            in_txt = name in txt_models
            sovereign = bool(reg["sovereign"]) if reg else True
            desc = self._describe_model(name, sovereign)
            is_loaded = name in loaded_set or (
                not name.endswith(":latest") and f"{name}:latest" in loaded_set
            )
            models.append({
                "id": reg["id"] if reg else None,
                "name": name,
                "location": reg["location"] if reg else (live["location"] if live else "Declared in models.txt"),
                "weight_type": (
                    reg["weight_type"] if reg
                    else f"{live['family']} · {live['quantization']}" if live
                    else "Listed in models.txt"
                ),
                "sovereign": sovereign,
                "installed": bool(live),
                "loaded": is_loaded,
                "in_models_txt": in_txt,
                "size_gb": live["size_gb"] if live else 0,
                "parameter_size": live["parameter_size"] if live else self.gateway._infer_size(name),
                "role_label": desc["role_label"],
                "role_tone": desc["role_tone"],
                "why_load": desc["why_load"],
                "is_embedding": desc["is_embedding"],
                "notes": reg["notes"] if reg else ("Pulled locally in Ollama" if live else "Not yet pulled locally"),
            })

        return {
            "ollama_online": ollama_status["online"],
            "ollama_host": ollama_status["host"],
            "models_txt_count": len(txt_models),
            "installed_count": len(installed_map),
            "loaded_models": loaded_list,
            "auto_rules": [
                {
                    "order": r["order"],
                    "keywords_label": r["keywords_label"],
                    "model": r["model"],
                    "role": r["role"],
                    "tone": r["tone"],
                }
                for r in self.AUTO_ROUTER_RULES
            ],
            "models": models,
        }

    def build_dashboard_payload(self) -> dict[str, Any]:
        """Return 100% real host metrics, model sync status, SQLite logs, and live alerts."""
        metrics = self.storage.get_dashboard_metrics()
        models_payload = self.build_models_payload()
        telemetry = self.gateway.get_system_telemetry()

        installed_names = {m["name"] for m in models_payload["models"] if m["installed"]}
        txt_models = self.gateway.read_models_txt()
        missing_txt_models = [name for name in txt_models if name not in installed_names]
        # Handle untagged names matching ":latest" in Ollama.
        missing_txt_models = [
            name for name in missing_txt_models
            if f"{name}:latest" not in installed_names
        ]

        # Build strictly real, condition-derived alerts (no fake alerts).
        dismissed = metrics["dismissed_alerts"]
        alerts: list[dict[str, Any]] = []

        if not models_payload["ollama_online"]:
            alerts.append({
                "key": "ollama_offline",
                "title": "Ollama server is offline",
                "category": "Runtime",
                "severity": "High",
                "detail": f"Cannot reach {models_payload['ollama_host']}",
                "acknowledged": "ollama_offline" in dismissed,
            })

        if missing_txt_models:
            alerts.append({
                "key": "models_txt_missing",
                "title": f"{len(missing_txt_models)} model(s) from models.txt not installed locally",
                "category": "Sync",
                "severity": "Medium",
                "detail": ", ".join(missing_txt_models),
                "acknowledged": "models_txt_missing" in dismissed,
            })

        for dep in metrics["dependencies"]:
            if not dep["exit_plan_ready"]:
                key = f"dep_exit_{dep['id']}"
                alerts.append({
                    "key": key,
                    "title": f"{dep['name']} is missing an exit plan",
                    "category": "Continuity",
                    "severity": dep["risk"],
                    "detail": f"Layer: {dep['layer']} · Fallback: {dep['replacement']}",
                    "acknowledged": key in dismissed,
                })

        if telemetry["git_hooks_path"] != ".githooks":
            alerts.append({
                "key": "git_hook_inactive",
                "title": "Git auto-sync hook (.githooks) is not enabled",
                "category": "Config",
                "severity": "Low",
                "detail": "Run: git config core.hooksPath .githooks",
                "acknowledged": "git_hook_inactive" in dismissed,
            })

        return {
            "ollama_online": models_payload["ollama_online"],
            "ollama_host": models_payload["ollama_host"],
            "installed_count": models_payload["installed_count"],
            "models_txt_count": len(txt_models),
            "missing_models": missing_txt_models,
            "total_requests": metrics["total_requests"],
            "blocked_requests": metrics["blocked_requests"],
            "masked_requests": metrics["masked_requests"],
            "avg_latency_ms": metrics["avg_latency_ms"],
            "recent_requests": metrics["recent_requests"],
            "activity_events": metrics["activity_events"],
            "loaded_models": models_payload["loaded_models"],
            "sovereign_pct": metrics["sovereign_pct"],
            "exit_ready_count": metrics["exit_ready_count"],
            "total_dependencies": metrics["total_dependencies"],
            "enforced_policies": metrics["enforced_policies"],
            "total_policies": metrics["total_policies"],
            "traffic_buckets": metrics["traffic_buckets"],
            "model_activity": metrics["model_activity"],
            "alerts": alerts,
            "open_alerts": sum(1 for a in alerts if not a["acknowledged"]),
            "telemetry": telemetry,
        }

    def prepare_gateway_request(self, payload: dict[str, Any]) -> tuple[dict[str, Any] | None, tuple[int, dict[str, Any]] | None]:
        """Validate, route, classify, protect, and evaluate policy for a gateway prompt."""
        model = str(payload.get("model") or "").strip()
        if not model:
            return None, (HTTPStatus.BAD_REQUEST, {"error": "No model selected."})

        raw_messages = payload.get("messages") or []
        temperature = max(0.0, min(1.5, float(payload.get("temperature") if payload.get("temperature") is not None else 0.4)))
        system_prompt = str(payload.get("system_prompt") or "You are a concise, helpful Sovereign AI assistant. Answer briefly and clearly.").strip()

        last_user = ""
        for msg in reversed(raw_messages):
            if str(msg.get("role")) == "user":
                last_user = str(msg.get("content") or "")
                break
        if not last_user.strip():
            return None, (HTTPStatus.BAD_REQUEST, {"error": "A non-empty user message is required."})

        auto_note = ""
        if model.lower() == "auto":
            live_status = self.gateway.list_local_models()
            installed_names = {m["name"] for m in live_status.get("models", [])}
            model, auto_note = self.resolve_auto_model(last_user, installed_names)

        registered = self.storage.list_registered_models()
        reg_match = next((r for r in registered if r["name"] == model), None)
        is_external = bool(reg_match and not reg_match["sovereign"])

        policies = self.storage.list_policies()
        evaluation = self.validator.evaluate(last_user, policies, is_external_model=is_external)
        if auto_note and evaluation.decision != "Blocked":
            evaluation.routing_label = f"{auto_note} · Localhost"
        self.storage.increment_policy_hits(evaluation.triggered_policy_ids)

        outbound_messages: list[dict[str, str]] = [{"role": "system", "content": system_prompt}]
        last_user_idx = -1
        for idx, msg in enumerate(raw_messages):
            if str(msg.get("role")) == "user":
                last_user_idx = idx
        for idx, msg in enumerate(raw_messages):
            role = str(msg.get("role"))
            if role not in ("user", "assistant"):
                continue
            content = evaluation.protected_prompt if idx == last_user_idx else str(msg.get("content") or "")
            outbound_messages.append({"role": role, "content": content})

        return {
            "model": model,
            "temperature": temperature,
            "last_user": last_user,
            "is_external": is_external,
            "evaluation": evaluation,
            "outbound_messages": outbound_messages,
            "allow_think": bool(payload.get("allow_think")),
        }, None

    @staticmethod
    def _short_hash(audit_id: int | None, model: str, text: str) -> str:
        digest = hashlib.sha256(f"{audit_id}:{model}:{text}".encode("utf-8")).hexdigest()
        return digest[:10]

    def handle_gateway_chat(self, payload: dict[str, Any]) -> tuple[int, dict[str, Any]]:
        """Run classify -> protect -> policy check -> route -> log for every prompt."""
        ctx, err = self.prepare_gateway_request(payload)
        if err:
            return err
        assert ctx is not None
        model = ctx["model"]
        temperature = ctx["temperature"]
        last_user = ctx["last_user"]
        is_external = ctx["is_external"]
        evaluation = ctx["evaluation"]
        outbound_messages = ctx["outbound_messages"]

        if evaluation.decision == "Blocked":
            audit = self.storage.record_audit_log({
                "model_name": model,
                "data_category": evaluation.data_category,
                "protection_note": evaluation.protection_note,
                "policy_decision": "Blocked",
                "routing_label": evaluation.routing_label,
                "sovereign": True,
                "latency_ms": 1,
                "prompt_tokens": 0,
                "completion_tokens": 0,
                "prompt_preview": last_user[:100],
            })
            return HTTPStatus.OK, {
                "reply": (
                    f"**Blocked by Policy** — classified as **{evaluation.data_category}** "
                    f"and prevented from routing to external model `{model}`."
                ),
                "model": model,
                "blocked": True,
                "trace": self._build_trace(evaluation, model, 1, audit["id"], 0, 0, True),
            }

        if is_external:
            return HTTPStatus.BAD_REQUEST, {
                "error": f"Model `{model}` is marked external and no external API provider is configured (Sovereign/no-cloud mode).",
                "trace": self._build_trace(evaluation, model, 0, None, 0, 0, True),
            }

        result = self.gateway.chat_completion(
            model=model,
            messages=outbound_messages,
            temperature=temperature,
        )
        if not result["ok"]:
            return int(result.get("status_code") or 502), {
                "error": result["error"],
                "latency_ms": result.get("latency_ms", 0),
                "trace": self._build_trace(evaluation, model, result.get("latency_ms", 0), None, 0, 0, False),
            }

        audit = self.storage.record_audit_log({
            "model_name": model,
            "data_category": evaluation.data_category,
            "protection_note": evaluation.protection_note,
            "policy_decision": evaluation.decision,
            "routing_label": evaluation.routing_label,
            "sovereign": True,
            "latency_ms": result["latency_ms"],
            "prompt_tokens": result["prompt_tokens"],
            "completion_tokens": result["completion_tokens"],
            "prompt_preview": evaluation.protected_prompt[:100],
        })

        return HTTPStatus.OK, {
            "reply": result["reply"],
            "model": model,
            "blocked": False,
            "trace": self._build_trace(
                evaluation,
                model,
                result["latency_ms"],
                audit["id"],
                result["prompt_tokens"],
                result["completion_tokens"],
                False,
            ),
        }

    @staticmethod
    def _build_trace(
        evaluation: Any,
        model: str,
        latency_ms: int,
        audit_id: int | None,
        prompt_tokens: int,
        completion_tokens: int,
        is_external: bool,
    ) -> dict[str, Any]:
        return {
            "steps": [
                {"step": "1 · Classified", "detail": evaluation.data_category, "state": "info"},
                {"step": "2 · Protected", "detail": evaluation.protection_note, "state": "warn" if evaluation.masked_count else "ok"},
                {
                    "step": "3 · Policy check",
                    "detail": f"{evaluation.decision} — {evaluation.enforcement_note}",
                    "state": "bad" if evaluation.decision == "Blocked" else "warn" if evaluation.decision in ("Masked", "Monitored") else "ok",
                },
                {"step": "4 · Routed", "detail": evaluation.routing_label, "state": "bad" if evaluation.decision == "Blocked" else "ok"},
                {"step": "5 · Logged", "detail": f"Audit #{audit_id} saved locally in SQLite" if audit_id else "Not logged (request failed)", "state": "ok" if audit_id else "bad"},
            ],
            "model": model,
            "latency_ms": latency_ms,
            "prompt_tokens": prompt_tokens,
            "completion_tokens": completion_tokens,
            "masked_count": evaluation.masked_count,
            "cost_label": "$0.00 (Local)" if not is_external else "External",
            "audit_id": audit_id,
        }


def make_handler(app: ChimeraSovereignApp):
    """Create a ThreadingHTTPServer handler bound to the shared Chimera app."""

    class ChimeraRequestHandler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args: Any) -> None:
            print(f"[chimera] {self.address_string()} - {format % args}", flush=True)

        def _send_json(self, status: int, data: Any) -> None:
            body = json.dumps(data).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def _read_json(self) -> dict[str, Any]:
            length_raw = self.headers.get("Content-Length", "0")
            try:
                length = int(length_raw)
            except ValueError:
                raise ValueError("Invalid Content-Length header.")
            if length < 0 or length > MAX_BODY_BYTES:
                raise ValueError("Request body exceeds allowed limit (1 MiB).")
            raw = self.rfile.read(length) if length > 0 else b"{}"
            parsed = json.loads(raw.decode("utf-8"))
            if not isinstance(parsed, dict):
                raise ValueError("JSON payload must be an object.")
            return parsed

        def _serve_static(self, rel_path: str) -> None:
            clean = rel_path.lstrip("/") or "chimera_workspace_view.html"
            if clean == "index.html":
                clean = "chimera_workspace_view.html"
            target = (UI_DIR / clean).resolve()
            if not target.is_relative_to(UI_DIR.resolve()) or not target.is_file():
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "File not found."})
                return
            mime, _ = mimetypes.guess_type(str(target))
            data = target.read_bytes()
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", f"{mime or 'application/octet-stream'}")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self) -> None:
            parsed = urlparse(self.path)
            path = parsed.path
            query = parse_qs(parsed.query)

            if not path.startswith("/api/"):
                self._serve_static(path)
                return

            if path == "/api/health":
                ollama = app.gateway.list_local_models()
                self._send_json(HTTPStatus.OK, {
                    "backend": "online",
                    "ollama_online": ollama["online"],
                    "ollama_host": ollama["host"],
                    "installed_count": len(ollama.get("models", [])),
                    "no_cloud_mode": True,
                })
                return

            if path == "/api/dashboard":
                self._send_json(HTTPStatus.OK, app.build_dashboard_payload())
                return

            if path == "/api/models":
                self._send_json(HTTPStatus.OK, app.build_models_payload())
                return

            if path == "/api/dependencies":
                app.sync_local_dependencies()
                layer = (query.get("layer") or ["All"])[0]
                self._send_json(HTTPStatus.OK, {"dependencies": app.storage.list_dependencies(layer)})
                return

            if path == "/api/policies":
                metrics = app.storage.get_dashboard_metrics()
                sov_val = f"{metrics['sovereign_pct']}%" if metrics["sovereign_pct"] is not None else "No requests yet"
                self._send_json(HTTPStatus.OK, {
                    "policies": app.storage.list_policies(),
                    "compliance": [
                        {"label": "Exit plans documented", "value": f"{metrics['exit_ready_count']} / {metrics['total_dependencies']}"},
                        {"label": "Enforced data rules", "value": f"{metrics['enforced_policies']} / {metrics['total_policies']}"},
                        {"label": "Sovereign routing share", "value": sov_val},
                        {"label": "Local audit log", "value": f"{metrics['total_requests']} record(s) in SQLite"},
                    ],
                })
                return

            if path == "/api/audit":
                self._send_json(HTTPStatus.OK, {"logs": app.storage.list_audit_logs(100)})
                return

            if path == "/api/audit/export":
                logs = app.storage.list_audit_logs(500)
                buf = io.StringIO()
                writer = csv.DictWriter(
                    buf,
                    fieldnames=[
                        "id", "timestamp", "model_name", "data_category", "policy_decision",
                        "routing_label", "sovereign", "latency_ms", "prompt_tokens",
                        "completion_tokens", "protection_note",
                    ],
                    extrasaction="ignore",
                )
                writer.writeheader()
                writer.writerows(logs)
                body = buf.getvalue().encode("utf-8")
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", "text/csv; charset=utf-8")
                self.send_header("Content-Disposition", 'attachment; filename="chimera_audit_log.csv"')
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return

            if path == "/api/continuity":
                self._send_json(HTTPStatus.OK, {
                    "scenarios": app.storage.list_scenarios(),
                    "runs": app.storage.list_continuity_runs(12),
                })
                return

            if path == "/api/pharma/status":
                status = app.pharma_graph.get_status()
                ollama = app.gateway.list_local_models(timeout_sec=2.0)
                chat_models = [
                    m["name"] for m in ollama.get("models", [])
                    if m.get("name") and "embed" not in str(m["name"]).lower()
                ]
                status["available_models"] = chat_models
                status["trace_count"] = len(app.storage.list_pharma_traces(50))
                self._send_json(HTTPStatus.OK, status)
                return

            if path == "/api/pharma/traces":
                qs = parse_qs(urlparse(self.path).query)
                try:
                    limit = int(qs.get("limit", ["20"])[0])
                except ValueError:
                    limit = 20
                self._send_json(HTTPStatus.OK, {
                    "traces": app.storage.list_pharma_traces(limit),
                })
                return

            if path == "/api/pharma/flows":
                self._send_json(HTTPStatus.OK, {
                    "flows": app.storage.list_agent_flows(),
                })
                return

            self._send_json(HTTPStatus.NOT_FOUND, {"error": f"Unknown endpoint: {path}"})

        def do_POST(self) -> None:
            path = urlparse(self.path).path
            try:
                payload = self._read_json()
            except (ValueError, json.JSONDecodeError) as exc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
                return

            if path == "/api/gateway/stream":
                self._handle_gateway_stream(payload)
                return

            if path == "/api/gateway/chat":
                status, data = app.handle_gateway_chat(payload)
                self._send_json(status, data)
                return

            if path == "/api/models":
                name = str(payload.get("name", "")).strip()
                if not name:
                    self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Model name is required."})
                    return
                self._send_json(HTTPStatus.CREATED, app.storage.register_model(payload))
                return

            if path == "/api/models/load":
                name = str(payload.get("model", "")).strip()
                if not name:
                    self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Model name is required."})
                    return
                if "embed" in name.lower():
                    self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Embedding models are used for document search, not chat."})
                    return
                res = app.gateway.load_model_in_ram(name)
                status = HTTPStatus.OK if res.get("ok") else int(res.get("status_code") or 502)
                self._send_json(status, res)
                return

            if path == "/api/dependencies":
                if not str(payload.get("name", "")).strip():
                    self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Dependency name is required."})
                    return
                self._send_json(HTTPStatus.CREATED, app.storage.add_dependency(payload))
                return

            dep_exit = re.fullmatch(r"/api/dependencies/(\d+)/exit-plan", path)
            if dep_exit:
                updated = app.storage.mark_exit_plan_ready(int(dep_exit.group(1)), str(payload.get("note", "")))
                self._send_json(HTTPStatus.OK if updated else HTTPStatus.NOT_FOUND, updated or {"error": "Dependency not found."})
                return

            if path == "/api/policies":
                cond = str(payload.get("condition_type", "")).strip()
                act = str(payload.get("action_rule", "")).strip()
                if not cond or not act:
                    self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Condition and action are required."})
                    return
                self._send_json(HTTPStatus.CREATED, app.storage.add_policy(cond, act))
                return

            pol_toggle = re.fullmatch(r"/api/policies/(\d+)/toggle", path)
            if pol_toggle:
                updated = app.storage.toggle_policy_enforcement(int(pol_toggle.group(1)))
                self._send_json(HTTPStatus.OK if updated else HTTPStatus.NOT_FOUND, updated or {"error": "Policy not found."})
                return

            alert_ack = re.fullmatch(r"/api/alerts/([^/]+)/ack", path)
            if alert_ack:
                key = unquote(alert_ack.group(1))
                app.storage.dismiss_alert(key)
                self._send_json(HTTPStatus.OK, {"acknowledged": True, "key": key})
                return

            if path == "/api/continuity/scenarios":
                name = str(payload.get("name", "")).strip()
                desc = str(payload.get("description", "")).strip() or "Custom resilience test scenario."
                if not name:
                    self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Scenario name is required."})
                    return
                self._send_json(HTTPStatus.CREATED, app.storage.add_scenario(name, desc, str(payload.get("scenario_key", "custom"))))
                return

            if path == "/api/continuity/run":
                app.sync_local_dependencies()
                deps = app.storage.list_dependencies()
                scenarios = app.storage.list_scenarios()
                req_id = payload.get("scenario_id")
                scenario = next((s for s in scenarios if s["id"] == req_id), scenarios[0] if scenarios else {"id": None, "scenario_key": "ollama_runtime", "name": "Local Stack Check"})
                result = app.reckoner.run_real_check(scenario, app.gateway, app.storage, deps)
                self._send_json(HTTPStatus.OK, app.storage.record_continuity_run(result))
                return

            if path == "/api/pharma/graph/stream":
                self._handle_pharma_graph_stream(payload)
                return

            if path == "/api/pharma/flows":
                saved = app.storage.save_agent_flow(payload)
                self._send_json(HTTPStatus.OK, {"flow": saved})
                return

            if path == "/api/pharma/flows/validate":
                res = app.pharma_graph.validate_custom_graph(payload)
                self._send_json(HTTPStatus.OK, res)
                return

            if path == "/api/pharma/flows/run/stream":
                self._handle_custom_flow_stream(payload)
                return

            if path == "/api/pharma/ingest":
                ingest_script = BACKEND_DIR / "pharma_ingest.py"
                if not ingest_script.exists():
                    self._send_json(HTTPStatus.NOT_FOUND, {"error": "backend/pharma_ingest.py not found."})
                    return
                try:
                    proc = subprocess.run(
                        [sys.executable, str(ingest_script)],
                        cwd=str(REPO_ROOT),
                        capture_output=True,
                        text=True,
                        timeout=300,
                        check=False,
                    )
                    self._send_json(
                        HTTPStatus.OK if proc.returncode == 0 else HTTPStatus.BAD_REQUEST,
                        {
                            "ok": proc.returncode == 0,
                            "stdout": proc.stdout[-4000:],
                            "stderr": proc.stderr[-2000:],
                            "dataset": app.pharma_graph.reader.get_dataset_status(),
                        },
                    )
                except subprocess.TimeoutExpired:
                    self._send_json(HTTPStatus.GATEWAY_TIMEOUT, {"error": "Ingestion timed out after 300s."})
                return

            self._send_json(HTTPStatus.NOT_FOUND, {"error": f"Unknown endpoint: {path}"})

        def _write_sse(self, event_name: str, data: dict[str, Any]) -> bool:
            try:
                frame = f"event: {event_name}\ndata: {json.dumps(data)}\n\n".encode("utf-8")
                self.wfile.write(frame)
                self.wfile.flush()
                return True
            except (BrokenPipeError, ConnectionResetError, OSError):
                return False

        def _handle_gateway_stream(self, payload: dict[str, Any]) -> None:
            ctx, err = app.prepare_gateway_request(payload)
            if err:
                status, body = err
                self._send_json(status, body)
                return
            assert ctx is not None

            model = ctx["model"]
            temperature = ctx["temperature"]
            last_user = ctx["last_user"]
            is_external = ctx["is_external"]
            evaluation = ctx["evaluation"]
            outbound_messages = ctx["outbound_messages"]

            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-cache, no-store")
            self.send_header("X-Accel-Buffering", "no")
            self.send_header("Connection", "close")
            self.end_headers()
            self.close_connection = True

            # Emit trace steps 1-4 immediately so UI updates live before model responds.
            step_events = [
                {"index": 0, "step": "1 · Classified", "detail": evaluation.data_category, "state": "info"},
                {"index": 1, "step": "2 · Protected", "detail": evaluation.protection_note, "state": "warn" if evaluation.masked_count else "ok"},
                {
                    "index": 2,
                    "step": "3 · Policy Check",
                    "detail": f"LOCAL_ONLY · {evaluation.decision} — {evaluation.enforcement_note}",
                    "state": "bad" if evaluation.decision == "Blocked" else "warn" if evaluation.decision in ("Masked", "Monitored") else "ok",
                },
                {"index": 3, "step": "4 · Routed", "detail": evaluation.routing_label, "state": "bad" if evaluation.decision == "Blocked" else "ok"},
            ]
            for ev in step_events:
                if not self._write_sse("trace_step", ev):
                    return

            if evaluation.decision == "Blocked":
                blocked_text = (
                    f"**Blocked by Policy** — classified as **{evaluation.data_category}** "
                    f"and prevented from routing to external model `{model}`."
                )
                audit = app.storage.record_audit_log({
                    "model_name": model,
                    "data_category": evaluation.data_category,
                    "protection_note": evaluation.protection_note,
                    "policy_decision": "Blocked",
                    "routing_label": evaluation.routing_label,
                    "sovereign": True,
                    "latency_ms": 1,
                    "prompt_tokens": 0,
                    "completion_tokens": 0,
                    "prompt_preview": last_user[:100],
                })
                short_hash = app._short_hash(audit["id"], model, last_user)
                self._write_sse("token", {"text": blocked_text})
                self._write_sse("done", {
                    "model": model,
                    "blocked": True,
                    "short_hash": short_hash,
                    "ttft_ms": 1,
                    "trace": app._build_trace(evaluation, model, 1, audit["id"], 0, 0, True),
                })
                return

            if is_external:
                self._write_sse("error", {
                    "error": f"Model `{model}` is marked external and no external API provider is configured (Sovereign/no-cloud mode).",
                    "trace": app._build_trace(evaluation, model, 0, None, 0, 0, True),
                })
                return

            started = time.perf_counter()
            ttft_ms: int | None = None
            full_chunks: list[str] = []
            final_meta = {"latency_ms": 0, "prompt_tokens": 0, "completion_tokens": 0}

            allow_think = bool(ctx.get("allow_think"))
            for chunk in app.gateway.chat_stream(model=model, messages=outbound_messages, temperature=temperature, allow_think=allow_think):
                ctype = chunk.get("type")
                if ctype == "thinking":
                    if not self._write_sse("thinking", {"text": str(chunk.get("text") or "")}):
                        return
                elif ctype == "token":
                    if ttft_ms is None:
                        ttft_ms = int((time.perf_counter() - started) * 1000)
                    text = str(chunk.get("text") or "")
                    full_chunks.append(text)
                    if not self._write_sse("token", {"text": text, "ttft_ms": ttft_ms}):
                        return
                elif ctype == "error":
                    self._write_sse("error", {
                        "error": str(chunk.get("error") or "Stream error"),
                        "trace": app._build_trace(evaluation, model, int(chunk.get("latency_ms") or 0), None, 0, 0, False),
                    })
                    return
                elif ctype == "done":
                    final_meta = chunk

            latency_ms = int(final_meta.get("latency_ms") or int((time.perf_counter() - started) * 1000))
            prompt_tokens = int(final_meta.get("prompt_tokens") or 0)
            completion_tokens = int(final_meta.get("completion_tokens") or 0)

            audit = app.storage.record_audit_log({
                "model_name": model,
                "data_category": evaluation.data_category,
                "protection_note": evaluation.protection_note,
                "policy_decision": evaluation.decision,
                "routing_label": evaluation.routing_label,
                "sovereign": True,
                "latency_ms": latency_ms,
                "prompt_tokens": prompt_tokens,
                "completion_tokens": completion_tokens,
                "prompt_preview": evaluation.protected_prompt[:100],
            })
            short_hash = app._short_hash(audit["id"], model, evaluation.protected_prompt)
            trace = app._build_trace(evaluation, model, latency_ms, audit["id"], prompt_tokens, completion_tokens, False)
            self._write_sse("trace_step", {
                "index": 4,
                "step": "5 · Logged",
                "detail": f"#{audit['id']} · {short_hash} saved to SQLite",
                "state": "ok",
            })
            self._write_sse("done", {
                "model": model,
                "blocked": False,
                "short_hash": short_hash,
                "ttft_ms": ttft_ms if ttft_ms is not None else latency_ms,
                "trace": trace,
            })

        def _handle_pharma_graph_stream(self, payload: dict[str, Any]) -> None:
            raw_input = str(payload.get("input", "")).strip()
            if not raw_input:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Please enter or select unstructured pharma text to analyze."})
                return

            use_case_id = str(payload.get("use_case", "auto")).strip().lower() or "auto"
            model_a = str(payload.get("model_a", "llama3.2:3b")).strip() or "llama3.2:3b"
            model_b = str(payload.get("model_b", "deepseek-r1:1.5b")).strip() or "deepseek-r1:1.5b"
            model_c = str(payload.get("model_c", "qwen3.5:4b")).strip() or "qwen3.5:4b"

            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-cache, no-store")
            self.send_header("X-Accel-Buffering", "no")
            self.send_header("Connection", "close")
            self.end_headers()
            self.close_connection = True

            def emit(event_name: str, data: dict[str, Any]) -> None:
                self._write_sse(event_name, data)

            try:
                result = app.pharma_graph.run_stream(
                    raw_input=raw_input,
                    use_case_id=use_case_id,
                    model_a=model_a,
                    model_b=model_b,
                    model_c=model_c,
                    emit=emit,
                )
                saved = app.storage.record_pharma_trace(result)
                self._write_sse("done", {
                    "trace": saved,
                    "answer_text": str(result.get("answer_text") or ""),
                })
            except Exception as exc:
                self._write_sse("error", {"error": str(exc)})

        def _handle_custom_flow_stream(self, payload: dict[str, Any]) -> None:
            raw_input = str(payload.get("input", "")).strip()
            if not raw_input:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Please enter a prompt to test this flow."})
                return
            graph = payload.get("graph") if isinstance(payload.get("graph"), dict) else None
            if not graph:
                flows = app.storage.list_agent_flows()
                graph = flows[0] if flows else app.storage.default_starter_flow()

            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-cache, no-store")
            self.send_header("X-Accel-Buffering", "no")
            self.send_header("Connection", "close")
            self.end_headers()
            self.close_connection = True

            write_lock = threading.Lock()

            def emit(event_name: str, data: dict[str, Any]) -> None:
                with write_lock:
                    self._write_sse(event_name, data)

            try:
                result = app.pharma_graph.run_custom_graph_stream(
                    graph=graph,
                    raw_input=raw_input,
                    emit=emit,
                )
                saved = app.storage.record_pharma_trace(result)
                emit("done", {
                    "trace": saved,
                    "answer_text": str(result.get("answer_text") or ""),
                })
            except Exception as exc:
                emit("error", {"error": str(exc)})

        def do_DELETE(self) -> None:
            path = urlparse(self.path).path
            flow_match = re.fullmatch(r"/api/pharma/flows/([^/]+)", path)
            if flow_match:
                ok = app.storage.delete_agent_flow(unquote(flow_match.group(1)))
                self._send_json(HTTPStatus.OK if ok else HTTPStatus.NOT_FOUND, {"deleted": ok})
                return

            dep_match = re.fullmatch(r"/api/dependencies/(\d+)", path)
            if dep_match:
                ok = app.storage.delete_dependency(int(dep_match.group(1)))
                self._send_json(HTTPStatus.OK if ok else HTTPStatus.NOT_FOUND, {"deleted": ok})
                return

            pol_match = re.fullmatch(r"/api/policies/(\d+)", path)
            if pol_match:
                ok = app.storage.delete_policy(int(pol_match.group(1)))
                self._send_json(HTTPStatus.OK if ok else HTTPStatus.NOT_FOUND, {"deleted": ok})
                return

            self._send_json(HTTPStatus.NOT_FOUND, {"error": f"Unknown endpoint: {path}"})

    return ChimeraRequestHandler


def main() -> None:
    parser = argparse.ArgumentParser(description="Chimera Sovereign AI local server")
    parser.add_argument("--host", default="127.0.0.1", help="Bind address (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8080, help="HTTP port (default: 8080)")
    args = parser.parse_args()

    app = ChimeraSovereignApp()
    ThreadingHTTPServer.allow_reuse_address = True
    ThreadingHTTPServer.daemon_threads = True
    server = ThreadingHTTPServer((args.host, args.port), make_handler(app))
    print(f"Chimera Sovereign AI running at http://{args.host}:{args.port}", flush=True)
    print(f"Ollama target: {app.gateway.base_host} | Database: {app.storage.db_path}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down Chimera Sovereign AI...", flush=True)
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
