# Long Tail Submission Pack — DCA Lens (Analytics, Data & Media)

Track: https://superteam.fun/earn/listing/long-tail-analytics-data-and-media-with-coingecko-data
Deadline: 2026-12-15 (re-verify countdown on the listing page before submitting)
Winners announced: 2026-12-22

## Links (fill after deployment)
- Live product: https://chenttt-ttt.github.io/dca-lens-longtail/  [verify live]
- GitHub repo (public): https://github.com/chenttt-ttt/dca-lens-longtail  [verify public]
- Demo video (≤3 min): [VIDEO URL — record per demo-script.md]

## Project name
DCA Lens — Dollar-Cost Averaging Backtester & AI Market Briefs

## One-line pitch
Backtest dollar-cost averaging vs lump sum with real CoinGecko history, generate shareable AI market briefs, and sign your investment plan with your Solana wallet.

## Description (paste-ready)
DCA Lens is a free web tool for students and first-time investors who invest small amounts on a schedule. It answers one question with real data: does spreading buys over time actually help?

1) DCA Backtest — pick a coin, amount, frequency and period; the engine replays CoinGecko daily price history and compares scheduled buys against a day-one lump sum: portfolio-value chart, ROI, average cost, max drawdown and money-weighted annual return. Fees/taxes are excluded and labeled; past performance disclaimers are built in.

2) AI Market Brief — a rules-based synthesis over live CoinGecko data (movers, 7d trend, volume, trending searches, distance-from-ATH risk notes), with a one-click 1200×630 share card and a 5-post X thread draft. Every brief is timestamped with its data mode (live/cached/snapshot).

3) Solana integration — Phantom connection, mainnet SOL balance valued at the live CoinGecko price, and signMessage plan commitments: a verifiable ed25519 signature over your DCA plan + backtest summary, moving no funds.

CoinGecko data is the product core (markets, 365-day history, trending). The app degrades gracefully: live API → 10-minute cache → bundled timestamped CoinGecko snapshot, so judges always see real labeled data even under rate limits. Built during the hackathon window; zero-dependency static site on GitHub Pages.

## How CoinGecko data is used (judge checklist)
- /coins/markets — market strip, brief movers, wallet valuation
- /coins/{id}/market_chart — 365-day backtest price series
- /search/trending — brief trending section
- Attribution: "Data by CoinGecko" in footer, brief and share card; data-mode badge always visible

## Solana usage
- Phantom connect (window.solana), Solana mainnet getBalance via public RPC
- signMessage plan commitments (ed25519, verifiable, no funds moved)

## Submission checklist
- [ ] Repo public, README with setup + .env.example + attribution
- [ ] Live URL opens without login; backtest + brief run on first load
- [ ] Demo video ≤3 min uploaded, link works
- [ ] Free Analyst API form submitted (before 2026-12-12) — optional for judging, product works without key
- [ ] Superteam form: product link, repo link, video link, description; user clicks final Submit (1 credit)
- [ ] Re-verify deadline countdown + CoinGecko excluded-countries list unchanged before submitting
