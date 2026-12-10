#!/usr/bin/env bash
#
# codex-email.sh — print the email of the account logged into Codex.
#
# Codex (ChatGPT auth) stores an OIDC id_token in ~/.codex/auth.json.
# The token is a JWT whose payload carries the signed-in user's email.
# This script decodes that payload locally; it never contacts the network.

set -euo pipefail

AUTH_FILE="${CODEX_HOME:-$HOME/.codex}/auth.json"

if [[ ! -f "$AUTH_FILE" ]]; then
  echo "error: auth file not found: $AUTH_FILE" >&2
  echo "Is Codex installed and logged in?" >&2
  exit 1
fi

# Pull the id_token out of auth.json. Prefer jq; fall back to a grep.
if command -v jq >/dev/null 2>&1; then
  id_token=$(jq -r '.tokens.id_token // empty' "$AUTH_FILE")
else
  id_token=$(grep -o '"id_token"[[:space:]]*:[[:space:]]*"[^"]*"' "$AUTH_FILE" \
    | head -n1 | sed -E 's/.*"id_token"[[:space:]]*:[[:space:]]*"([^"]*)".*/\1/')
fi

if [[ -z "${id_token:-}" || "$id_token" == "null" ]]; then
  echo "error: no id_token in $AUTH_FILE (API-key auth, or not logged in?)" >&2
  exit 1
fi

# A JWT is header.payload.signature; we want the payload (field 2).
payload=${id_token#*.}      # strip header
payload=${payload%%.*}      # strip signature

# base64url -> base64, then pad to a multiple of 4 so `base64 -d` accepts it.
b64=${payload//-/+}
b64=${b64//_//}
case $(( ${#b64} % 4 )) in
  2) b64="${b64}==" ;;
  3) b64="${b64}=" ;;
esac

json=$(printf '%s' "$b64" | base64 -d 2>/dev/null || printf '%s' "$b64" | base64 --decode)

if command -v jq >/dev/null 2>&1; then
  email=$(printf '%s' "$json" | jq -r '.email // empty')
else
  email=$(printf '%s' "$json" | grep -o '"email"[[:space:]]*:[[:space:]]*"[^"]*"' \
    | head -n1 | sed -E 's/.*"email"[[:space:]]*:[[:space:]]*"([^"]*)".*/\1/')
fi

if [[ -z "${email:-}" ]]; then
  echo "error: id_token has no email claim" >&2
  exit 1
fi

echo "$email"
