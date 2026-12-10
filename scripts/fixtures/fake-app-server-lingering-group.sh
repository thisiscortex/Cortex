#!/bin/sh

# AppServerClient passes "app-server" and optional -c arguments. This fixture
# intentionally ignores them: its leader exits on SIGTERM while one child in
# the same process group survives until the bounded group-SIGKILL backstop.
(
  trap '' TERM
  while :; do
    sleep 1
  done
) </dev/null >/dev/null 2>&1 &

trap 'exit 0' TERM
wait
