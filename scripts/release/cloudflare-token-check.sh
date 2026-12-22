#!/usr/bin/env bash
# Fails when the Cloudflare API token is rejected, not active, or expires within 14 days (METRO-33, METRO-174,
# docs/runbooks/maintenance-runbook.md). Cloudflare has no first-party OIDC for Wrangler, so rotation plus this
# early alarm is the control. Endpoints (Context7-verified 2026-12-23, developers.cloudflare.com/api): GET
# /accounts/{account_id}/tokens/verify, falling back to /user/tokens/verify on 401 or 403, since which kind of
# token is stored is not recorded. Both answer { success, result: { status, expires_on? } }.
# The token goes to curl on stdin, never on the command line, and is never printed. Output is fixed text, the
# HTTP status, a known status word and the expiry date; never any other response text.
set -euo pipefail

: "${CLOUDFLARE_API_TOKEN:?CLOUDFLARE_API_TOKEN is required (set it on the check step)}"
: "${CLOUDFLARE_ACCOUNT_ID:?CLOUDFLARE_ACCOUNT_ID is required (set it on the check step)}"
token="${CLOUDFLARE_API_TOKEN//[[:space:]]/}" # a pasted trailing newline would break the header
body="$(mktemp)"
trap 'rm -f "$body"' EXIT

verify() {
  printf 'Authorization: Bearer %s\n' "$token" |
    curl --silent --max-time 15 --header @- --output "$body" --write-out '%{http_code}' \
      "https://api.cloudflare.com/client/v4/$1/tokens/verify" || true
}

code="$(verify "accounts/${CLOUDFLARE_ACCOUNT_ID//[[:space:]]/}")"
if [[ $code == 401 || $code == 403 ]]; then code="$(verify user)"; fi
[[ $code == 200 ]] || { echo "Cloudflare token verify failed with HTTP $code." >&2; exit 1; }

status="$(jq -r 'if .success == true then (.result.status // "") else "" end' "$body" 2>/dev/null || true)"
case "$status" in
  active) ;;
  disabled | expired) echo "Cloudflare token verify says the token status is \"$status\", not \"active\"." >&2; exit 1 ;;
  *) echo 'Cloudflare token verify says the token status is unexpected, not "active".' >&2; exit 1 ;;
esac

expires="$(jq -r '.result.expires_on // empty' "$body")"
if [[ -z $expires ]]; then
  echo "Token is active and has no expiry date (set one when rotating)."
  exit 0
fi
expires_at="$(date -u -d "$expires" +%s 2>/dev/null)" || { echo "Cloudflare token verify gave an expires_on that is not a date." >&2; exit 1; }
expires="$(date -u -d "@$expires_at" +%Y-%m-%dT%H:%M:%SZ)" # printed normalised, never as received
days=$(((expires_at - $(date -u +%s)) / 86400))
if ((expires_at - $(date -u +%s) <= 14 * 86400)); then
  echo "Cloudflare API token expires in $days days ($expires), within 14 days; rotate it now (docs/runbooks/maintenance-runbook.md)." >&2
  exit 1
fi
echo "Token is active and expires in $days days ($expires)."
