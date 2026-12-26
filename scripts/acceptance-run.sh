#!/usr/bin/env bash
# Deterministic acceptance battery (07.29).
#
#   bash scripts/acceptance-run.sh <label>     e.g. run-1
#
# Runs the mandatory deterministic suite on the CURRENT tree and writes a
# machine-readable summary to docs/evidence-phase07/acceptance-<label>.json.
# Full logs land in /tmp/resolveai-acceptance/<label>/. Exit 1 if any step
# fails. Three consecutive green runs on the same commit are the Phase 07
# acceptance gate — a failure means: root-cause, fix, new RC, restart count.
set -u
cd "$(dirname "$0")/.."
LABEL="${1:-run}"
OUT="docs/evidence-phase07/acceptance-${LABEL}.json"
LOG_DIR="/tmp/resolveai-acceptance/${LABEL}"
mkdir -p "$LOG_DIR" docs/evidence-phase07
SHA="$(git rev-parse HEAD 2>/dev/null || echo unknown)"

run_step() {
  local name="$1"; shift
  local log="$LOG_DIR/${name}.log"
  local started; started=$(date +%s)
  echo "== [$LABEL] $name =="
  "$@" >"$log" 2>&1
  local code=$?
  local dur=$(( $(date +%s) - started ))
  echo "STEP_RESULT name=$name exit=$code seconds=$dur log=$log"
  printf '%s %s %s\n' "$name" "$code" "$dur" >> "$LOG_DIR/results.txt"
  return $code
}

: > "$LOG_DIR/results.txt"
fail=0
run_step typecheck npm run typecheck || fail=1
run_step lint-0-errors bash -c 'out=$(npm run lint 2>&1); echo "$out" | tail -3; echo "$out" | grep -qE "^✖|problems" && ! echo "$out" | grep -qE "\(0 errors" && exit 1; exit 0' || fail=1
run_step tests npm test || fail=1
run_step check-sql python3 scripts/check-sql.py || fail=1
run_step verify-integrations node scripts/verify-integrations.mjs || fail=1
run_step verify-postgres python3 scripts/verify-postgres.py || fail=1
run_step eval-mock node scripts/eval-mock.mjs --json "$LOG_DIR/eval.json" --md "$LOG_DIR/eval.md" || fail=1

python3 - "$LABEL" "$SHA" "$LOG_DIR" "$OUT" <<'PY'
import json, re, sys, pathlib
label, sha, log_dir, out = sys.argv[1:5]
steps = []
overall = True
for line in pathlib.Path(log_dir, 'results.txt').read_text().splitlines():
    parts = line.split()
    if len(parts) != 3: continue
    name, code, dur = parts[0], int(parts[1]), int(parts[2])
    steps.append({'step': name, 'exit_code': code, 'seconds': dur, 'pass': code == 0})
    overall = overall and code == 0
test_log = pathlib.Path(log_dir, 'tests.log')
counts = {}
if test_log.exists():
    raw = re.sub(r'\x1b\[[0-9;]*m', '', test_log.read_text(errors='ignore'))
    m = re.search(r'Tests\s+(\d+) passed', raw)
    counts['tests_passed'] = int(m.group(1)) if m else None
eval_summary = None
eval_path = pathlib.Path(log_dir, 'eval.json')
if eval_path.exists():
    try:
        d = json.loads(eval_path.read_text())
        eval_summary = {
            'total': d['summary']['total'], 'pass': d['summary']['pass'],
            'fail': d['summary']['fail'], 'gates_pass': d['gates_pass'],
            'dataset_version': d.get('dataset_version'),
        }
    except Exception:
        eval_summary = None
doc = {
    'label': label,
    'commit_sha': sha,
    'overall_pass': overall,
    'steps': steps,
    'tests_passed': counts.get('tests_passed'),
    'eval_mock': eval_summary,
    'note': 'Deterministic local battery (mock inference, disposable Postgres). Hosted/browser/Docker verification tracked separately as BLOCKED where credentials are required.',
}
pathlib.Path(out).write_text(json.dumps(doc, indent=2) + '\n')
print(f'wrote {out} overall_pass={overall}')
PY
code=$?
if [ "$fail" -ne 0 ]; then echo "ACCEPTANCE $LABEL FAILED (see $LOG_DIR)"; exit 1; fi
echo "ACCEPTANCE $LABEL PASSED"
