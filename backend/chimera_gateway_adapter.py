"""
File:    backend/chimera_gateway_adapter.py
Project: Chimera Sovereign AI
Purpose: Adapter connecting the Chimera Sovereign AI backend to:
           1. Local Ollama runtime (strictly 127.0.0.1:11434 by default)
           2. Real Linux host telemetry (/proc/meminfo, /proc/cpuinfo, disk usage)
           3. Shared repository models.txt inventory
         Zero mock or fabricated values.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any


REPO_ROOT = Path(__file__).resolve().parent.parent


class ChimeraGatewayAdapter:
    """Communicates with local Ollama and inspects real host resources."""

    def __init__(self, base_host: str | None = None) -> None:
        raw_host = base_host or os.environ.get("OLLAMA_HOST", "http://127.0.0.1:11434")
        if not raw_host.startswith(("http://", "https://")):
            raw_host = f"http://{raw_host}"
        raw_host = raw_host.replace("://0.0.0.0", "://127.0.0.1")
        self.base_host = raw_host.rstrip("/")

    def list_local_models(self, timeout_sec: float = 2.5) -> dict[str, Any]:
        """Query Ollama /api/tags to report real online status and installed models."""
        url = f"{self.base_host}/api/tags"
        req = urllib.request.Request(url, method="GET")
        try:
            with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                models = []
                for item in data.get("models", []):
                    name = str(item.get("name", ""))
                    details = item.get("details") or {}
                    size_bytes = int(item.get("size") or 0)
                    models.append({
                        "name": name,
                        "parameter_size": str(details.get("parameter_size") or self._infer_size(name)),
                        "quantization": str(details.get("quantization_level") or "unknown"),
                        "family": str(details.get("family") or "local"),
                        "size_gb": round(size_bytes / (1024 ** 3), 2) if size_bytes else 0,
                        "modified_at": str(item.get("modified_at") or ""),
                        "location": self.base_host,
                        "sovereign": True,
                        "installed": True,
                    })
                return {"online": True, "host": self.base_host, "models": models}
        except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError) as exc:
            return {"online": False, "host": self.base_host, "models": [], "error": str(exc)}

    def list_loaded_models(self, timeout_sec: float = 2.0) -> list[str]:
        """Query Ollama /api/ps to return models currently loaded in RAM."""
        url = f"{self.base_host}/api/ps"
        req = urllib.request.Request(url, method="GET")
        try:
            with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                return [str(m.get("name", "")) for m in data.get("models", []) if m.get("name")]
        except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError):
            return []

    def load_model_in_ram(self, model: str, keep_alive: str = "5m", timeout_sec: float = 120.0) -> dict[str, Any]:
        """Warm/load a local model into Ollama RAM via POST /api/generate with empty prompt."""
        url = f"{self.base_host}/api/generate"
        payload = json.dumps({
            "model": model,
            "prompt": "",
            "stream": False,
            "keep_alive": keep_alive,
        }).encode("utf-8")
        req = urllib.request.Request(
            url,
            data=payload,
            method="POST",
            headers={"Content-Type": "application/json"},
        )
        started = time.perf_counter()
        try:
            with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
                _ = resp.read()
                latency_ms = int((time.perf_counter() - started) * 1000)
                return {
                    "ok": True,
                    "model": model,
                    "latency_ms": latency_ms,
                    "loaded_models": self.list_loaded_models(),
                }
        except urllib.error.HTTPError as exc:
            return {
                "ok": False,
                "status_code": exc.code,
                "error": self._extract_error_detail(exc),
            }
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            return {
                "ok": False,
                "status_code": 503,
                "error": f"Failed to load {model} in Ollama: {exc}",
            }

    def read_models_txt(self) -> list[str]:
        """Parse non-comment entries directly from repository models.txt."""
        path = REPO_ROOT / "models.txt"
        if not path.is_file():
            return []
        entries: list[str] = []
        for raw_line in path.read_text(encoding="utf-8", errors="replace").splitlines():
            clean = raw_line.split("#", 1)[0].strip()
            if clean:
                entries.append(clean)
        return entries

    def get_system_telemetry(self) -> dict[str, Any]:
        """Read real RAM, CPU, disk, and git-hook status from the local machine."""
        mem_total_gb = 0.0
        mem_avail_gb = 0.0
        try:
            meminfo = Path("/proc/meminfo").read_text(encoding="utf-8")
            values: dict[str, int] = {}
            for line in meminfo.splitlines():
                if ":" in line:
                    k, v = line.split(":", 1)
                    parts = v.strip().split()
                    if parts and parts[0].isdigit():
                        values[k.strip()] = int(parts[0])
            mem_total_gb = round(values.get("MemTotal", 0) / (1024 ** 2), 1)
            mem_avail_gb = round(values.get("MemAvailable", 0) / (1024 ** 2), 1)
        except OSError:
            pass

        cpu_model = "Unknown CPU"
        try:
            for line in Path("/proc/cpuinfo").read_text(encoding="utf-8").splitlines():
                if line.lower().startswith("model name"):
                    cpu_model = line.split(":", 1)[1].strip()
                    break
        except OSError:
            pass

        disk = shutil.disk_usage("/")
        disk_total_gb = round(disk.total / (1024 ** 3), 1)
        disk_free_gb = round(disk.free / (1024 ** 3), 1)

        hooks_path = ""
        branch = ""
        try:
            hooks_path = subprocess.check_output(
                ["git", "-C", str(REPO_ROOT), "config", "--get", "core.hooksPath"],
                stderr=subprocess.DEVNULL,
                text=True,
                timeout=2,
            ).strip()
        except Exception:
            hooks_path = ""

        try:
            branch = subprocess.check_output(
                ["git", "-C", str(REPO_ROOT), "rev-parse", "--abbrev-ref", "HEAD"],
                stderr=subprocess.DEVNULL,
                text=True,
                timeout=2,
            ).strip()
        except Exception:
            branch = "unknown"

        return {
            "ram_total_gb": mem_total_gb,
            "ram_available_gb": mem_avail_gb,
            "ram_used_gb": round(max(0.0, mem_total_gb - mem_avail_gb), 1),
            "cpu_model": cpu_model,
            "cpu_threads": os.cpu_count() or 0,
            "disk_total_gb": disk_total_gb,
            "disk_free_gb": disk_free_gb,
            "git_branch": branch,
            "git_hooks_path": hooks_path or "not configured",
        }

    def chat_completion(
        self,
        model: str,
        messages: list[dict[str, str]],
        temperature: float = 0.4,
        timeout_sec: float = 180.0,
    ) -> dict[str, Any]:
        """Execute POST /api/chat (stream=False) with think=false for Qwen3.5 responsiveness."""
        url = f"{self.base_host}/api/chat"
        payload_dict: dict[str, Any] = {
            "model": model,
            "messages": messages,
            "stream": False,
            "keep_alive": "5m",
            "options": {"temperature": temperature},
        }
        if "qwen3" in model.lower():
            payload_dict["think"] = False
        payload = json.dumps(payload_dict).encode("utf-8")

        req = urllib.request.Request(
            url,
            data=payload,
            method="POST",
            headers={"Content-Type": "application/json"},
        )

        started = time.perf_counter()
        try:
            with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
                body = json.loads(resp.read().decode("utf-8"))
                latency_ms = int((time.perf_counter() - started) * 1000)
                msg = body.get("message") or {}
                reply = str(msg.get("content") or "")
                return {
                    "ok": True,
                    "reply": reply or "No text returned from model.",
                    "latency_ms": latency_ms,
                    "prompt_tokens": int(body.get("prompt_eval_count") or 0),
                    "completion_tokens": int(body.get("eval_count") or 0),
                }
        except urllib.error.HTTPError as exc:
            latency_ms = int((time.perf_counter() - started) * 1000)
            return {
                "ok": False,
                "status_code": exc.code,
                "latency_ms": latency_ms,
                "error": self._extract_error_detail(exc),
            }
        except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError) as exc:
            latency_ms = int((time.perf_counter() - started) * 1000)
            return {
                "ok": False,
                "status_code": 503,
                "latency_ms": latency_ms,
                "error": f"Local Ollama server unreachable at {self.base_host}: {exc}",
            }

    def chat_stream(
        self,
        model: str,
        messages: list[dict[str, str]],
        temperature: float = 0.4,
        timeout_sec: float = 180.0,
        allow_think: bool = False,
    ):
        """Yield streamed token & thinking chunks from local Ollama POST /api/chat (NDJSON)."""
        url = f"{self.base_host}/api/chat"
        payload_dict: dict[str, Any] = {
            "model": model,
            "messages": messages,
            "stream": True,
            "keep_alive": "5m",
            "options": {"temperature": temperature},
        }
        if "qwen3" in model.lower() and not allow_think:
            payload_dict["think"] = False
        payload = json.dumps(payload_dict).encode("utf-8")

        req = urllib.request.Request(
            url,
            data=payload,
            method="POST",
            headers={"Content-Type": "application/json"},
        )

        started = time.perf_counter()
        prompt_tokens = 0
        completion_tokens = 0
        try:
            with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
                for raw_line in resp:
                    line = raw_line.decode("utf-8", errors="replace").strip()
                    if not line:
                        continue
                    try:
                        chunk = json.loads(line)
                    except json.JSONDecodeError:
                        continue
                    if chunk.get("error"):
                        yield {"type": "error", "error": str(chunk["error"])}
                        return
                    msg = chunk.get("message") or {}
                    thinking = str(msg.get("thinking") or "")
                    if thinking:
                        yield {"type": "thinking", "text": thinking}
                    token = str(msg.get("content") or "")
                    if token:
                        yield {"type": "token", "text": token}
                    if chunk.get("done"):
                        prompt_tokens = int(chunk.get("prompt_eval_count") or 0)
                        completion_tokens = int(chunk.get("eval_count") or 0)
                        break
            latency_ms = int((time.perf_counter() - started) * 1000)
            yield {
                "type": "done",
                "latency_ms": latency_ms,
                "prompt_tokens": prompt_tokens,
                "completion_tokens": completion_tokens,
            }
        except urllib.error.HTTPError as exc:
            yield {
                "type": "error",
                "error": self._extract_error_detail(exc),
                "latency_ms": int((time.perf_counter() - started) * 1000),
            }
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            yield {
                "type": "error",
                "error": f"Local Ollama server unreachable at {self.base_host}: {exc}",
                "latency_ms": int((time.perf_counter() - started) * 1000),
            }

    @staticmethod
    def _extract_error_detail(exc: urllib.error.HTTPError) -> str:
        try:
            raw = exc.read().decode("utf-8", errors="replace")
            parsed = json.loads(raw)
            if isinstance(parsed, dict):
                err = parsed.get("error")
                if isinstance(err, dict):
                    return str(err.get("message") or raw)
                if err:
                    return str(err)
            return raw or f"HTTP {exc.code}"
        except Exception:
            return f"HTTP {exc.code}"

    @staticmethod
    def _infer_size(model_name: str) -> str:
        lower = model_name.lower()
        for tag in ("1.5b", "3b", "4b", "7b", "8b", "14b", "32b", "70b"):
            if tag in lower:
                return tag.upper()
        if "embed" in lower:
            return "Embed"
        return "Local"
