#!/usr/bin/env bash
set -euo pipefail

CONTAINER="${OPENCLAW_CONTAINER_NAME:-openclaw}"
SKILL_DIR_CONTAINER="${DOPAMINE_HL_SKILL_DIR_CONTAINER:-/data/.openclaw/workspace/skills/dopamine-general-trading-skill}"
SERVICE_NAME="${DOPAMINE_HL_TELEGRAM_SERVICE_NAME:-dopamine-hl-telegram-worker.service}"
CONTAINER_USER="${DOPAMINE_HL_CONTAINER_USER:-node}"

if ! command -v docker >/dev/null 2>&1; then
  echo "docker is required on the host to install the OpenClaw Telegram integration" >&2
  exit 1
fi

if ! docker ps --format '{{.Names}}' | grep -Fxq "${CONTAINER}"; then
  echo "OpenClaw container not running: ${CONTAINER}" >&2
  exit 1
fi

prepare_queue_permissions() {
  docker exec "${CONTAINER}" sh -lc "
    set -eu
    cd ${SKILL_DIR_CONTAINER}
    mkdir -p run
    touch run/telegram-actions.jsonl
    touch run/telegram-inputs.json
    if id ${CONTAINER_USER} >/dev/null 2>&1; then
      chown -R ${CONTAINER_USER}:${CONTAINER_USER} run
    fi
    chmod 775 run
    chmod 664 run/telegram-actions.jsonl
    chmod 664 run/telegram-inputs.json
    [ ! -f run/hl-tickets.json ] || chmod 664 run/hl-tickets.json
  "
}

prepare_queue_permissions
docker exec "${CONTAINER}" sh -lc "cd ${SKILL_DIR_CONTAINER} && node scripts/patch-openclaw-hl-buttons.js"
docker restart "${CONTAINER}" >/dev/null
prepare_queue_permissions

cat > "/etc/systemd/system/${SERVICE_NAME}" <<EOF
[Unit]
Description=Dopamine Hyperliquid Telegram action worker
After=docker.service
Requires=docker.service

[Service]
Type=simple
ExecStart=/usr/bin/docker exec -u ${CONTAINER_USER} ${CONTAINER} sh -lc 'cd ${SKILL_DIR_CONTAINER} && node scripts/hl-telegram-worker.js'
Restart=always
RestartSec=2
User=root

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable "${SERVICE_NAME}"
systemctl restart "${SERVICE_NAME}"
systemctl status "${SERVICE_NAME}" --no-pager || true
