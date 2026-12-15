#!/usr/bin/env bash
set -euo pipefail
# Use the same self-contained reference as Playground in a fresh evaluation directory.
src="$(dirname "${BASH_SOURCE[0]}")/../reference/kinetic-marble-lab.html"
{ cat "$src"; printf '\n'; } > kinetic-marble-lab.html
