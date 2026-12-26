#!/usr/bin/env bash
# Single check entry point for Hugin (local and CI).
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

echo "==> build"
npm run build

echo "==> test"
npm test

echo "==> deploy-pi.test.sh"
bash scripts/deploy-pi.test.sh

echo "==> claude-config-bootstrap.test.sh"
bash scripts/lib/claude-config-bootstrap.test.sh

echo "==> git diff --check"
if [ -n "${CHECK_DIFF_BASE:-}" ]; then
  git diff --check "${CHECK_DIFF_BASE}...HEAD"
else
  git diff --check
fi

echo "==> all checks passed"
