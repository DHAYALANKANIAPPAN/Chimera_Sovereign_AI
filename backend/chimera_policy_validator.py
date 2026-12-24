"""
File:    backend/chimera_policy_validator.py
Project: Chimera Sovereign AI
Purpose: Classifies incoming user prompts, detects sensitive patterns (account
         numbers, emails, phone numbers, source code, health terms), optionally
         masks sensitive tokens before sending to a model, and evaluates active
         governance rules stored in SQLite.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any


# Pre-compiled detection patterns for fast, deterministic local classification.
ACCOUNT_NUMBER_PATTERN = re.compile(r"\b(?:\d{4}[-\s]?){1,4}\d{4}\b")
EMAIL_PATTERN = re.compile(r"\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b")
PHONE_PATTERN = re.compile(r"\b(?:\+?\d{1,3}[-\s]?)?\(?\d{3}\)?[-\s]?\d{3}[-\s]?\d{4}\b")
API_SECRET_PATTERN = re.compile(r"\b(?:sk-[a-zA-Z0-9_-]{12,}|ghp_[a-zA-Z0-9]{16,}|AKIA[0-9A-Z]{16})\b")

SOURCE_CODE_KEYWORDS = (
    "def ", "class ", "import ", "function ", "const ", "let ", "select ",
    "from ", "where ", "```", "git ", "docker ", "bash", "sql", "python",
    "javascript", "api key", "traceback", "exception",
)
HEALTH_KEYWORDS = (
    "patient", "diagnosis", "prescription", "medical record", "health record",
    "blood test", "symptom", "medication", "clinical", "hospital",
)
CUSTOMER_KEYWORDS = (
    "customer", "complaint", "refund", "account", "invoice", "ticket",
    "card replacement", "billing", "kyc", "loan", "fraud", "claim",
)
PERSONAL_KEYWORDS = (
    "ssn", "passport", "aadhaar", "pan card", "dob", "date of birth",
    "home address", "credit card", "bank account", "personal data",
)


@dataclass
class ChimeraPolicyEvaluation:
    """Result returned after classifying a prompt and checking active policies."""

    data_category: str
    matched_signals: list[str] = field(default_factory=list)
    protected_prompt: str = ""
    protection_note: str = "Kept in-house, no masking needed"
    masked_count: int = 0
    decision: str = "Allowed"  # Allowed | Masked | Monitored | Blocked
    enforcement_note: str = "Allowed by local policy"
    triggered_policy_ids: list[int] = field(default_factory=list)
    routing_label: str = "Stays on localhost"


class ChimeraPolicyValidator:
    """Evaluates prompts against Chimera Sovereign AI data-governance rules."""

    def classify_prompt(self, prompt: str) -> tuple[str, list[str]]:
        """Determine the highest-priority data category and matched indicators."""
        text = prompt or ""
        lower = text.lower()
        signals: list[str] = []

        if API_SECRET_PATTERN.search(text):
            signals.append("secret_token")
        if ACCOUNT_NUMBER_PATTERN.search(text):
            signals.append("account_number")
        if EMAIL_PATTERN.search(text):
            signals.append("email_address")
        if PHONE_PATTERN.search(text):
            signals.append("phone_number")

        has_health = any(word in lower for word in HEALTH_KEYWORDS)
        has_personal = any(word in lower for word in PERSONAL_KEYWORDS)
        has_code = any(word in lower for word in SOURCE_CODE_KEYWORDS)
        has_customer = any(word in lower for word in CUSTOMER_KEYWORDS)

        if has_health:
            signals.append("health_term")
            return "Health records", signals
        if "secret_token" in signals or "account_number" in signals:
            return "Account numbers", signals
        if "email_address" in signals or "phone_number" in signals or has_personal:
            signals.append("personal_identifier")
            return "Personal data", signals
        if has_code:
            signals.append("code_or_config")
            return "Source code", signals
        if has_customer:
            signals.append("customer_context")
            return "Customer prompts", signals

        return "Public content", signals

    def mask_sensitive_tokens(self, prompt: str) -> tuple[str, int]:
        """Redact detected secrets, account numbers, emails, and phone numbers."""
        count = 0

        def _replace(label: str):
            def _inner(_match: re.Match[str]) -> str:
                nonlocal count
                count += 1
                return label
            return _inner

        masked = API_SECRET_PATTERN.sub(_replace("[MASKED-SECRET]"), prompt)
        masked = ACCOUNT_NUMBER_PATTERN.sub(_replace("[MASKED-ACCOUNT]"), masked)
        masked = EMAIL_PATTERN.sub(_replace("[MASKED-EMAIL]"), masked)
        masked = PHONE_PATTERN.sub(_replace("[MASKED-PHONE]"), masked)
        return masked, count

    def evaluate(
        self,
        prompt: str,
        policies: list[dict[str, Any]],
        is_external_model: bool = False,
    ) -> ChimeraPolicyEvaluation:
        """
        Classify the prompt, match active rules, and compute masking / blocking.

        New or 'Monitor' rules record policy hits without altering or blocking
        the prompt; 'Enforce' rules actively mask or block disallowed routing.
        """
        category, signals = self.classify_prompt(prompt)
        result = ChimeraPolicyEvaluation(
            data_category=category,
            matched_signals=signals,
            protected_prompt=prompt,
            routing_label="External provider" if is_external_model else "Stays on localhost (127.0.0.1)",
        )

        # Match rules targeting this exact category (case-insensitive).
        matching = [
            rule for rule in policies
            if rule.get("condition_type", "").strip().lower() == category.lower()
        ]

        if not matching:
            return result

        for rule in matching:
            rule_id = int(rule["id"])
            action = str(rule.get("action_rule", ""))
            action_lower = action.lower()
            enforcement = str(rule.get("enforcement", "Monitor")).lower()
            is_enforced = enforcement == "enforce"
            result.triggered_policy_ids.append(rule_id)

            if "mask" in action_lower:
                if is_enforced:
                    masked_text, count = self.mask_sensitive_tokens(result.protected_prompt)
                    if count > 0:
                        result.protected_prompt = masked_text
                        result.masked_count += count
                        result.protection_note = f"Masked {result.masked_count} sensitive item(s) before inference"
                        if result.decision != "Blocked":
                            result.decision = "Masked"
                            result.enforcement_note = f"Enforced: {action}"
                    else:
                        result.protection_note = "Rule active, no redactable tokens found"
                elif result.decision == "Allowed":
                    result.decision = "Monitored"
                    result.enforcement_note = f"Monitored: {action}"

            elif any(term in action_lower for term in ("premises", "in-country", "never train", "block")):
                if is_external_model and is_enforced:
                    result.decision = "Blocked"
                    result.routing_label = "Blocked before external call"
                    result.enforcement_note = f"Blocked by enforced rule: {action}"
                elif is_external_model:
                    if result.decision == "Allowed":
                        result.decision = "Monitored"
                    result.enforcement_note = f"Warning (Monitor mode): {action}"
                else:
                    if result.decision == "Allowed":
                        result.decision = "Allowed"
                    result.enforcement_note = f"Enforced & satisfied locally: {action}" if is_enforced else f"Monitored locally: {action}"

        return result
