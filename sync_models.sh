#!/usr/bin/env bash
set -euo pipefail

if ! command -v ollama >/dev/null 2>&1; then
  echo "Ollama is not installed. Skipping model sync."
  exit 0
fi

pull_from_file() {
  local file="$1"
  [[ -f "$file" ]] || return 0
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%%#*}"
    line="$(echo "$line" | xargs)"
    [[ -z "$line" ]] && continue
    if ollama list | awk 'NR>1 {print $1}' | grep -Fxq "$line" || \
       ollama list | awk 'NR>1 {print $1}' | grep -Fxq "${line}:latest"; then
      echo "[skip] $line (already installed)"
    else
      echo "[pull] $line"
      until ollama pull "$line"; do sleep 3; done
    fi
  done < "$file"
}

pull_from_file "models.txt"
pull_from_file "models.local.txt"
