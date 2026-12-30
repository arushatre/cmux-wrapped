#!/bin/bash
# Test the built package as a stranger would: a clean environment, a home folder with a
# space in its path, and invented logs. Uses its own LaunchAgent labels, so a real install
# is never touched. Pass --no-launchd to skip the background jobs.
# The work folder is left in $TMPDIR, which macOS empties by itself.
set -euo pipefail
cd "$(dirname "$0")/.."
UV="$(command -v uv)"
WORK="$(mktemp -d)"
NEW_HOME="$WORK/new user home"
LABELS="cmux-wrapped-test-$$"
mkdir -p "$NEW_HOME/.cmuxterm"

clean() { env -i HOME="$NEW_HOME" PATH="$NEW_HOME/.local/bin:$(dirname "$UV"):/usr/bin:/bin:/usr/sbin:/sbin" \
  TERM=dumb CMUX_WRAPPED_LABEL_PREFIX="$LABELS" ${PYTHON_VERSION:+UV_PYTHON="$PYTHON_VERSION"} "$@"; }
finish() { kill ${SITE_PID:-} 2>/dev/null || true; clean cmux-wrapped uninstall >/dev/null 2>&1 || true; }
trap finish EXIT
fail() { echo "FAIL: $1"; exit 1; }
has() { grep -qF -- "$2" <<<"$1" || { echo "$1"; fail "expected: $2"; }; }

uv build --quiet --wheel --out-dir "$WORK/dist"
WHEEL="$(ls "$WORK"/dist/*.whl)"

python3 - "$NEW_HOME/.cmuxterm/events.jsonl" <<'PY'
import json, sys, time
from datetime import datetime, timezone
now, out = time.time() - 3600, open(sys.argv[1], "w")
for i in range(40):
    name = ("window.keyed", "workspace.prompt.submitted", "workspace.selected", "window.unkeyed")[i % 4]
    when = datetime.fromtimestamp(now + i * 60, timezone.utc).isoformat(timespec="milliseconds")[:-6] + "Z"
    out.write(json.dumps({"type": "event", "boot_id": "B", "id": "B-%d" % i, "seq": i, "name": name,
        "occurred_at": when, "workspace_id": "W%d" % (i % 3), "window_id": "N",
        "payload": {"workspace_count": 3, "previous_workspace_id": "W9", "cwd": "/work/demo",
                    "message_preview": "PRIVATE-PROMPT", "message_length": 14}}) + "\n")
PY
BEFORE="$(shasum "$NEW_HOME/.cmuxterm/events.jsonl")"

echo "try";       OUT="$(clean uvx --quiet --from "$WHEEL" cmux-wrapped --no-open 2>&1)"; has "$OUT" "Your deck:"
[ -s "$NEW_HOME/.cmux-wrapped/deck.html" ] || fail "no deck"
echo "demo";      has "$(clean uvx --quiet --from "$WHEEL" cmux-wrapped --demo --no-open 2>&1)" "Sample deck:"
echo "uvx install is refused"
OUT="$(clean uvx --quiet --from "$WHEEL" cmux-wrapped install --yes 2>&1 || true)"; has "$OUT" "uv tool install git+https://"

clean uv tool install --quiet "$WHEEL"
if [ "${1:-}" != "--no-launchd" ]; then
  echo "install";   has "$(clean cmux-wrapped install --yes 2>&1)" "On. Check it"
  sleep 4
  echo "status";    OUT="$(clean cmux-wrapped status)"; has "$OUT" "Event copier: running"; has "$OUT" "40, the latest"
  has "$OUT" "Last check:   just now"
  echo "doctor";    OUT="$(clean cmux-wrapped doctor || true)"; has "$OUT" "Job: stream          running"
  if grep -qE -- "$(id -un)|new user home|/work" <<<"$OUT"; then echo "$OUT"; fail "doctor printed something personal"; fi
  [ -z "$(find "$NEW_HOME/.cmux-wrapped" -type f ! -perm 600)" ] || fail "a data file isn't private"
  echo "uninstall"; has "$(clean cmux-wrapped uninstall)" "Background collection is off."
  if launchctl list | grep -q "$LABELS"; then fail "a job is still loaded"; fi
  [ -z "$(ls "$NEW_HOME/Library/LaunchAgents")" ] || fail "a plist was left behind"
  [ -s "$NEW_HOME/.cmux-wrapped/events.jsonl" ] || fail "uninstall removed data"
fi
python3 tests/fake_site.py >"$WORK/site" & SITE_PID=$!
for _ in $(seq 600); do [ -s "$WORK/site" ] && break; sleep 0.1; done
[ -s "$WORK/site" ] || fail "the fake site didn't start"  # Without its address, share would use the real one
online() { clean env CMUX_WRAPPED_SITE="$(cat "$WORK/site")" cmux-wrapped "$@"; }
echo "share";     OUT="$(online share --yes 2>&1)"; has "$OUT" "Your link: http://127.0.0.1"
LINK="$(sed -n 's/^Your link: //p' <<<"$OUT")"
has "$(online share --yes 2>&1)" "Your link: $LINK"; has "$(online status)" "$LINK"
if grep -qF -- "${LINK##*/}" <<<"$(online doctor || true)"; then fail "doctor printed the link"; fi
has "$(online uninstall --purge --yes 2>&1 || true)" "cmux-wrapped unshare"
echo "unshare";   has "$(online unshare 2>&1)" "Deleted."
if grep -rq "PRIVATE-PROMPT" "$NEW_HOME/.cmux-wrapped"; then fail "prompt text was saved"; fi
[ "$BEFORE" = "$(shasum "$NEW_HOME/.cmuxterm/events.jsonl")" ] || fail "cmux's log was changed"
echo "purge";     has "$(clean cmux-wrapped uninstall --purge --yes)" "Deleted ~/.cmux-wrapped."
[ ! -e "$NEW_HOME/.cmux-wrapped" ] || fail "purge left data"
echo "All good."
