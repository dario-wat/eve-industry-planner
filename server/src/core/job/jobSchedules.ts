/** Mirrors the timers in deploy/pi/systemd. The order here is the order on the jobs page. */
export const JOB_SCHEDULES: { jobName: string; schedule: string }[] = [
  { jobName: 'region_order_book', schedule: 'Every 5 minutes, except 11:00 and 11:05 UTC' },
  { jobName: 'market_history_all', schedule: 'Daily 11:30 UTC' },
  { jobName: 'trade_reconcile', schedule: 'Daily 12:30 UTC, for the day before' },
  { jobName: 'daily_actions', schedule: 'Daily 12:45 UTC' },
  { jobName: 'wallet_sync', schedule: 'Hourly at :30 UTC' },
  { jobName: 'net_worth', schedule: 'Daily 15:00 UTC' },
];
