# Market lists

Three lists, each smaller than the one above it. Later steps, such as order books, will use the smallest list.

## Catalog

Every item in the game data.

Loaded from the static game data. This is the full set of items, including ones that are never sold on the market.

## Tradeable

Items that can be sold on the regional market and are in scope for station trading. About 11,000 items. Published items with a market group, excluding categories that are a different kind of trade, such as blueprints, skins, and apparel.

Every day at 11:30 UTC the Pi runs the history sync for every tradeable item in The Forge (`npm run sync-market-history`) and stores it. That stored history is the record of what actually traded: price, units, and trade count per day. Items that already have older rows only get the last 30 days written; `--full` writes every day ESI returns. The sync also rewrites each item's 7/30/90-day summaries.

## Candidates

Tradeable items worth watching closely. Not stored as a list: each run that needs them reads them from the current 30-day summaries.

An item is a candidate when both are true:

- It traded on at least 27 of those 30 days.
- Its median daily ISK traded is at least 1B. Days with no trades count as zero.

The thresholds are constants in `server/src/features/market_history/candidates.ts`.

Because the daily sync refreshes every tradeable item's summaries, membership can change every day: an item that falls under the line drops out the next day, and a quiet item that crosses it joins the next day.

Candidates scope the closer tracking: the order-book job's best price and depth per side (`derived_market_quote`) and top-of-book changes (`derived_market_top_change`) at Jita 4-4 and the Perimeter structures, and the Trade scanner. `npm run sync-market-history -- --candidates` limits a manual history sync to them.

## Where this leads

These lists feed the app's end product, a daily list of actions on your orders and stock: reprice, cancel, new buy order, list stock. See `market-tool-build-plan.html`, "The end product: a daily action list".
