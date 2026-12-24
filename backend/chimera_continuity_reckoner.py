"""
File:    backend/chimera_continuity_reckoner.py
Project: Chimera Sovereign AI
Purpose: Runs digital-twin continuity simulations against live dependency records
         in SQLite. Computes surviving workloads percentage, estimated recovery
         time, exposure score, 4-stage run log (Detect -> Contain -> Switch ->
         Restore), and actionable fallback gaps without touching production.
"""

from __future__ import annotations

from typing import Any


class ChimeraContinuityReckoner:
    """Calculates resilience metrics for Sovereign AI disruption scenarios."""

    def run_scenario(
        self,
        scenario: dict[str, Any],
        dependencies: list[dict[str, Any]],
    ) -> dict[str, Any]:
        """Evaluate a disruption scenario against the current dependency table."""
        total = max(len(dependencies), 1)
        scenario_key = str(scenario.get("scenario_key", "")).lower()
        name = str(scenario.get("name", "Custom scenario"))

        # Determine which dependencies are affected by this disruption type.
        if "model" in scenario_key or "revoked" in name.lower():
            affected = [
                d for d in dependencies
                if d.get("layer") == "Model" and str(d.get("foreign_reach", "None")).lower() != "none"
            ]
            contain_action = "External model API traffic frozen"
            switch_action = "Workloads rerouted to local sovereign models"
        elif "legal" in scenario_key or "data" in name.lower():
            affected = [
                d for d in dependencies
                if "cloud act" in str(d.get("foreign_reach", "")).lower()
                or str(d.get("risk", "")).lower() == "high"
            ]
            contain_action = "Sensitive prompt flows isolated to on-premises nodes"
            switch_action = "Foreign-reachable services swapped to local replacements"
        elif "price" in scenario_key or "shock" in name.lower():
            affected = [
                d for d in dependencies
                if str(d.get("foreign_reach", "None")).lower() != "none"
            ]
            contain_action = "Cost-capped external quotas paused"
            switch_action = "High-volume prompts shifted to open-weight local models"
        elif "cloud" in scenario_key or "region" in name.lower():
            affected = [
                d for d in dependencies
                if d.get("layer") in ("Platform", "Infrastructure")
                and str(d.get("foreign_reach", "None")).lower() != "none"
            ]
            contain_action = "Unreachable region health-checks tripped"
            switch_action = "Inference failed over to secondary sovereign host"
        else:
            affected = [d for d in dependencies if str(d.get("risk", "")).lower() == "high"]
            contain_action = "Affected dependency endpoints isolated"
            switch_action = "Traffic switched to configured fallback targets"

        # Identify gaps: affected services without a replacement or exit plan.
        gaps: list[dict[str, str]] = []
        uncovered_count = 0
        max_exit_days = 0

        for dep in affected:
            replacement = str(dep.get("replacement") or "").strip()
            has_exit = bool(dep.get("exit_plan_ready"))
            exit_days = int(dep.get("exit_time_days") or 0)
            if exit_days > max_exit_days:
                max_exit_days = exit_days

            has_valid_fallback = bool(replacement) and replacement.lower() != "none"
            if not has_valid_fallback or not has_exit:
                uncovered_count += 1
                reason = "Missing fallback replacement" if not has_valid_fallback else "Exit plan not created"
                gaps.append({
                    "dependency_id": str(dep.get("id", "")),
                    "name": str(dep.get("name", "Unknown")),
                    "used_by": str(dep.get("used_by", "Unassigned")),
                    "issue": reason,
                })

        surviving = max(0, total - uncovered_count)
        services_running_pct = round((surviving / total) * 100)

        # Estimate realistic recovery time based on worst exit path / readiness.
        if not affected:
            recovery_days = 0
        elif uncovered_count == 0:
            recovery_days = max(1, min(3, round(max_exit_days / 30) or 1))
        else:
            recovery_days = max(3, min(90, round(max_exit_days / 4) or 7))

        # Estimate relative risk exposure score (clear, honest index instead of fake currency).
        risk_exposure_label = (
            "Low" if services_running_pct >= 90
            else "Medium" if services_running_pct >= 70
            else "High"
        )

        # Build the 4-stage continuity run log.
        run_log = [
            {
                "time": "0 min",
                "step": "Detect",
                "action": f"Simulated disruption across {len(affected)} dependent component(s)",
                "result": "Passed",
            },
            {
                "time": "15 min",
                "step": "Contain",
                "action": contain_action,
                "result": "Passed",
            },
            {
                "time": "4 hours",
                "step": "Switch",
                "action": switch_action,
                "result": "Warning" if uncovered_count > 0 else "Passed",
            },
            {
                "time": "Final",
                "step": "Restore",
                "action": (
                    f"{surviving}/{total} dependencies resilient; {uncovered_count} gap(s) remain"
                    if uncovered_count > 0
                    else f"All {total} dependencies verified resilient"
                ),
                "result": "Passed" if uncovered_count == 0 else "Needs Fix",
            },
        ]

        return {
            "scenario_id": scenario.get("id"),
            "scenario_name": name,
            "affected_count": len(affected),
            "services_running_pct": services_running_pct,
            "recovery_days": recovery_days,
            "risk_exposure": risk_exposure_label,
            "run_log": run_log,
            "gaps": gaps,
        }
