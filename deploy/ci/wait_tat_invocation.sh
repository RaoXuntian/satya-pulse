#!/usr/bin/env bash
set -euo pipefail

REGION="${1:?region}"
INVOCATION_ID="${2:?invocation id}"
MAX_WAIT_SECONDS="${3:-900}"

deadline=$((SECONDS + MAX_WAIT_SECONDS))

while (( SECONDS < deadline )); do
  payload="$(tccli tat DescribeInvocationTasks \
    --region "${REGION}" \
    --Filters "[{\"Name\":\"invocation-id\",\"Values\":[\"${INVOCATION_ID}\"]}]" \
    --output json)"

  task_count="$(printf '%s' "${payload}" | jq '.InvocationTaskSet | length')"
  if [[ "${task_count}" -lt 1 ]]; then
    sleep 5
    continue
  fi

  status="$(printf '%s' "${payload}" | jq -r '.InvocationTaskSet[0].TaskStatus')"
  case "${status}" in
    SUCCESS)
      encoded="$(printf '%s' "${payload}" | jq -r '.InvocationTaskSet[0].TaskResult.Output // empty')"
      if [[ -n "${encoded}" && "${encoded}" != "null" ]]; then
        printf '%s' "${encoded}" | base64 -d || true
        printf '\n'
      fi
      exit 0
      ;;
    FAILED|TIMEOUT|TERMINATED|CANCELLED)
      encoded="$(printf '%s' "${payload}" | jq -r '.InvocationTaskSet[0].TaskResult.Output // empty')"
      if [[ -n "${encoded}" && "${encoded}" != "null" ]]; then
        printf '%s' "${encoded}" | base64 -d >&2 || true
        printf '\n' >&2
      fi
      printf 'TAT task ended with status: %s\n' "${status}" >&2
      exit 1
      ;;
    *)
      sleep 5
      ;;
  esac
done

printf 'Timed out waiting for TAT invocation %s\n' "${INVOCATION_ID}" >&2
exit 1