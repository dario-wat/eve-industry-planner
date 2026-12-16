#!/bin/sh
# Runs one scheduled job in a one-off container. Started by systemd/eip-job@.service.
set -eu
cd "$(dirname "$0")"

job="${1:-}"
run_env=""
case "$job" in
  order-book) set -- node dist/scripts/syncRegionMarketOrders.js ;;
  history-all) set -- node dist/scripts/syncMarketHistory.js ;;
  net-worth) set -- node dist/scripts/snapshotNetWorth.js ;;
  daily-actions) set -- node dist/scripts/snapshotDailyActions.js ;;
  wallet-sync) set -- node dist/scripts/syncWallets.js ;;
  trade-reconcile) set -- node dist/scripts/reconcileTradeDaily.js ;;
  sde)
    # /app is read-only for the node user; the downloads go away with the container.
    run_env="SDE_DIR=/tmp/sde"
    set -- node dist/scripts/loadDataIntoMySqlScript.js
    ;;
  *)
    echo "usage: $0 order-book|history-all|net-worth|daily-actions|wallet-sync|trade-reconcile|sde" >&2
    exit 2
    ;;
esac

# The fixed name stops a second copy of the same job from starting.
exec docker compose run --rm -T --name "eip-job-$job" ${run_env:+-e "$run_env"} jobs "$@"
