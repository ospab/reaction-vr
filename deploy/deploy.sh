#!/usr/bin/env bash
# Использование: ./deploy/deploy.sh user@your-server [/var/www/reaction-vr]
set -euo pipefail
HOST="${1:?укажи user@host}"
DEST="${2:-/var/www/reaction-vr}"
cd "$(dirname "$0")/.."
ssh "$HOST" "sudo mkdir -p '$DEST' && sudo chown \$USER '$DEST'"
rsync -avz --delete index.html js lib vendor assets "$HOST:$DEST/"
echo "Готово. Открой https://<твой-домен>/ в браузере Quest."
