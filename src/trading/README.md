# Mirrored trading library

This namespace contains the Bookmap-independent trading modules. Match changes
here with Java `com.bookmap.plugin.rong.miniviteapp` in the sibling
`bookmap-plugin` repository. Keep vendor schemas in libraries, trading decisions
in core, orchestration in runtime and browser globals/DOM/transports in adapters.

| Folder | Responsibility |
| --- | --- |
| `libraries/massive` | Paginated history/reference/trade reads and shared trade mapping |
| `libraries/firestore` | Direct REST config/state access, Value codec and audit repositories |
| `libraries/broker/schwab` | OAuth/refresh, account/preferences/daily orders, account projection, order payloads, vendor stream protocols |
| `core/marketdata` | Eastern session clock, candles/VWAP, Camarilla, liquidity and startup eligibility |
| `core/account`, `core/state` | Fill ledger/P&L/add stack and captured/persisted trading state |
| `core/configuration` | Selected-plan validation and active wall-reversal definitions |
| `core/controllers` | Risk/rule/entry/target/exit decisions, Q/P/discipline jobs, execution inputs and local views |
| `runtime` | History/live handoff, reconnecting streams and standalone startup/timers/state ownership |
| `ports` | Injectable HTTP/socket/credential contracts |
| `adapters` | Browser fetch/localStorage, account/UI conversions and observation metadata |

The browser remains bootstrapped through main.ts and its chart/global adapters.
Production market DB, Schwab reads, OAuth, ledger, state, configuration validation,
order factories and shared risk/workflow helpers use these modules. TradingRuntime
is a headless mirror tested independently; it does not replace every browser UI
callback. Java NativeRuntime is wired into Bookmap's first/last addon attachment.
The Java engine compiles without Bookmap APIs and uses direct HTTPS/WSS, so it
needs neither this browser app nor ProxyServer.

The browser execution bridge and executionEntryContext/market-data publishers are
removed. Browser broker credentials/observation ordering remain private to
`adapters/browserBrokerMetadata.ts`; nothing forwards them to the plugin.
Both apps execute their own operations. Run one at a time because each owns the
vendor streams. Bookmap configuration/data/state now originate from the same
Massive, Firestore and Schwab sources instead of being forwarded by ViteApp.

Both apps support trading up to four selected stocks at the same time. Each stock
requires a valid trading plan. Startup configuration and entry validation block
watchlists containing more than four stocks.

Both apps poll broker positions and orders every three seconds for stop-loss
coverage, including held symbols outside the watchlist. Any uncovered shares
start a continuous exposure timer. Full coverage, a flat position, or a direction
change resets it. On the first successful account read after more than ten
seconds, the monitor requests closure of the entire position: market replacements
for existing exit partials plus a market order for the remaining shares. This
bypasses the manual flatten action's uncovered-shares-only branch. A close is
requested once per exposure episode to avoid duplicate market orders while broker
updates arrive; execution failures remain visible in the normal error logs.
Standalone closing stop orders count toward coverage; limit-only partials do not.
The monitor runs only while the app/runtime is running, and account read failures
or broker backoff can delay the close. Run `npm run test:stop-loss-protection` for
the timer and runtime regression tests.

Behavior preserved includes risk sizing, ten-partial/$1,000 R policy, optional
core-target protection, daily loss/startup eligibility, protected entry payloads,
reload/swap delays and exits without preflight GETs. Explicit corrections include
retaining every worker print, exact history/backfill overlap, Eastern historical
DST, paginated history, partial/canceled/replaced fills, position-reversing fill
splits, capped order-read detection, remaining-position target coverage and
protective-risk coverage. Buying-power allocation halves targets once and warns
while submitting if still insufficient, aligning browser/native behavior.

Firestore preserves `state-{profile}/tradingState`, latest
`configDataSnapshot`, audit formats and seven-/three-day TTLs. REST access uses
existing security rules; API keys do not grant administrator access. OAuth uses
returned expiry, coalesces refreshes and persists rotated tokens. No fixed token
lifetime is assumed. Browser credentials remain in their existing localStorage;
Java's user-owned JSON and the browser credential store do not synchronize.

## Validation

Run `npm run build` and the following package scripts after relevant changes:

- `test:runtime`: fake-service standalone startup, renewal, accepted entry/state,
  manual controls, account read coalescing/429, config removal and teardown.
- `test:state`: 99 production-generated ledger/state/config/workflow/view cases,
  including closed-minute VWAP history/projection and risk/target coverage.
- `test:market`: 39 shared headless cases plus actual browser DB/worker and
  history/live/replaced-load regression tests.
- `test:massive`: 24 REST/mapper cases, including fractional trade backfill.
- `test:services`: 22 Firestore/OAuth/audit cases plus concurrent token refresh.
- `test:broker-read`: 23 broker read/projection cases.
- `test:streams`: 19 protocol cases, including fractional WebSocket prints,
  plus fake-socket reconnect lifecycle.
- `test:direct-execution`, `test:extended-execution`,
  `test:core-target-exits`: production entry/exit/risk/request parity and captured
  add/core state. The old 'extended' test name refers to workflow coverage, not a flag.

Fixture generators under scripts write matching JSON into both repositories.
Regenerate the relevant fixtures without `--check`, review their changes and run
Java's `gradlew.bat build`, including native-only compile and obfuscated-JAR tests.
No automated check sends live orders or writes real Firestore state.

Setup, exact operation coverage, deliberate exclusions and the durable resume log:
[standalone operations](../../../bookmap-plugin/docs/direct-broker-execution.md),
[design](../../../bookmap-plugin/docs/standalone-native-trading-plan.md),
[progress](../../../bookmap-plugin/docs/standalone-native-trading-progress.md).

## ATR configuration

Each stock supplies only `atr: { average: 8.7 }`. ATR remains available for
market-data and display calculations. Adds and reloads
have no half-ATR distance restriction, and no expected daily range is calculated.
There is no ATR configuration share-count cap; risk and buying-power sizing
still apply. Legacy ATR multiplier and quantity-cap fields are ignored.

## Entry price policy

`long.entryAreas` and `short.entryAreas` are the sole entry-price boundaries in
both bots. Missing or empty areas block that direction; endpoints are inclusive.
An entry must match at least one area, including entries, adds, partial reloads,
Swap reentries and pending replacements. Market entries check the executable
quote/estimate; the one-cent order buffer is kept inside the matching area.
Other risk and entry rules still apply. Execution can slip beyond the validated
price, and existing working orders are not canceled when areas change.

`analysis.noTradeZones` is removed. To exclude a price interval, leave a gap
between permitted areas. Setup support/resistance fields and their duplicate
validation are removed for gap and range-bound reversal plans. Range-bound
reversal retains its separate `previousConsolidationArea` historical eligibility
check. Custom chart zones remain under `keyLevels.zones`.

The watch-area proximity filter and VWAP-proximity size reductions are removed.
Volume-based sizing and other risk checks still apply.

Daily plans omit `sizingCount`, `planConfigs`, and `defaultConfigs`. New entries
start with an internal default of ten partials. Entry controls and existing risk
sizing rules may adjust the count; the actual count is recorded under the captured
trade plan's `planConfigs.sizingCount`. Reloads, exits, replacements, and Swap
continue to use that captured count. Legacy daily count overrides are ignored.

`firstTargetToAdd` is removed. Same-direction entries use the remaining
existing-position risk budget; reaching a price level no longer bypasses that
risk limit. Entry areas and the other entry/risk checks still apply.
