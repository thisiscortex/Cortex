#!/usr/bin/env bash
set -euo pipefail

# Split packages/app-sdk out of the Cortex monorepo into its own repository, so
# apps can install it as a git dependency.
#
# A dedicated repo is not a preference here. npm's git URL grammar accepts only
# `#<commit-ish>` and `#semver:<range>` (see npm-install.md) — there is no
# subdirectory form — so a package living inside a monorepo simply cannot be
# installed from git until it is split out.
#
# The monorepo stays the source of truth: the SDK and the host method table it
# mirrors (lib/appstore/host-bridge/capabilities.ts) must never drift, and they
# cannot drift while they share a commit.
#
#   scripts/release-app-sdk.sh git@github.com:thisiscortex/cortex-app-sdk.git

PREFIX="packages/app-sdk"
REMOTE="${1:-}"

if [ -z "$REMOTE" ]; then
  echo "usage: $0 <git-remote-url>" >&2
  exit 64
fi

cd "$(dirname "$0")/.."

VERSION=$(node -p "require('./$PREFIX/package.json').version")
TAG="v$VERSION"

if ! git ls-remote "$REMOTE" >/dev/null 2>&1; then
  echo "error: cannot reach $REMOTE." >&2
  echo "       Create it first, e.g. gh repo create <owner>/<name> --private" >&2
  exit 1
fi

# A published version is immutable — the same rule npm enforces, for the same
# reason: someone's lockfile already points at this tag.
if git ls-remote --tags "$REMOTE" "refs/tags/$TAG" | grep -q .; then
  echo "error: $TAG already exists on $REMOTE. Bump the version in $PREFIX/package.json." >&2
  exit 1
fi

if grep -q '__COPYRIGHT_HOLDER__' "$PREFIX/LICENSE"; then
  echo "error: $PREFIX/LICENSE still has the __COPYRIGHT_HOLDER__ placeholder." >&2
  exit 1
fi

if [ -n "$(git status --porcelain)" ]; then
  echo "error: the working tree is dirty. Release from a clean checkout." >&2
  exit 1
fi

# Verify the artifact before it leaves the machine.
npm run verify:appstore-sdk-package

echo "→ splitting $PREFIX"
SPLIT_SHA=$(git subtree split --prefix="$PREFIX" -q)

echo "→ pushing $SPLIT_SHA to $REMOTE"
git push "$REMOTE" "$SPLIT_SHA:refs/heads/main"
git push "$REMOTE" "$SPLIT_SHA:refs/tags/$TAG"

cat <<SUMMARY

Released @cortex/app-sdk $TAG

Apps install it with:

  "@cortex/app-sdk": "$REMOTE#$TAG"

Keep the tag exact so npm and bun resolve the same immutable release.
SUMMARY
