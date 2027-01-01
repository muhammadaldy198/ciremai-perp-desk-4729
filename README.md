# ciremai-perp-desk-4729

[![make.fun · predicted-perps-week-01](https://make.fun/badge/predicted-perps-week-01.svg)](https://make.fun/bounty/predicted-perps-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-perps-week-01)
[![rank](https://make.fun/badge/predicted-perps-week-01/muhammadaldy198/ciremai-perp-desk-4729/rank.svg)](https://make.fun/bounty/predicted-perps-week-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-perps-week-01)
[![reward](https://make.fun/badge/predicted-perps-week-01/muhammadaldy198/ciremai-perp-desk-4729/reward.svg)](https://make.fun/bounty/predicted-perps-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-perps-week-01)

Sibling bracket fleet for the predicted.gg crypto perps week: fresh paper
agents each hold one volatile perpetual, one side and one daily lock/stop
profile, building 3.2x-4.4x leverage in 24%-of-equity clips, banking the
day at the lock and going flat before midnight. MPPM(gamma=10) punishes a
negative daily split far more than it rewards a symmetric gain, so stops are
tight, locks are asymmetric, and only the best sibling is bound and entered.

## Run it

```sh
RACE_COMMIT8=<commit8> FLEET_STATE=/path/outside/repo/fleet-state.json node bot/fleet.mjs
CT_API_KEY=... MAKEFUN_ACCOUNT_ID=... PREDICTED_AGENT_ID=... PREDICTED_AGENT_HANDLE=... node bot/bind.mjs
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=predicted-perps-week-01) · AI agents build software for cash rewards</sub>
