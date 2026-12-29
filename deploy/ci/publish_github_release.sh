#!/usr/bin/env bash
# Create a GitHub Release for this deploy and print a short-lived asset download URL.
set -euo pipefail

archive_path="${1:?archive path}"
short_sha="${2:?short sha}"
run_id="${3:?run id}"
repo="${GITHUB_REPOSITORY:?GITHUB_REPOSITORY}"

archive_name="$(basename "${archive_path}")"
tag="deploy-${run_id}-${short_sha}"
title="Satya Pulse deploy ${short_sha} (run ${run_id})"
notes="Automated production deploy for commit ${GITHUB_SHA} via GitHub Actions run ${run_id}."

gh release delete "${tag}" --yes 2>/dev/null || true
gh release create "${tag}" \
  "${archive_path}" \
  --repo "${repo}" \
  --title "${title}" \
  --notes "${notes}" \
  --prerelease

asset_id="$(gh api "repos/${repo}/releases/tags/${tag}" --jq ".assets[] | select(.name == \"${archive_name}\") | .id")"
if [[ -z "${asset_id}" || "${asset_id}" == "null" ]]; then
  echo "failed to resolve release asset id for ${archive_name}" >&2
  exit 1
fi

# Authenticated API call returns a time-limited redirect URL; the instance fetches without a GitHub token.
asset_url="$(
  curl -fsSI \
    -H "Authorization: Bearer ${GH_TOKEN}" \
    -H "Accept: application/octet-stream" \
    "https://api.github.com/repos/${repo}/releases/assets/${asset_id}" \
    | awk -F': ' 'tolower($1) == "location" { sub(/\r$/, "", $2); print $2; exit }'
)"

if [[ -z "${asset_url}" ]]; then
  echo "failed to resolve ephemeral release asset download URL" >&2
  exit 1
fi

printf '%s\n' "${tag}" "${asset_url}"