# DCA Lens ◉

**Dollar-cost averaging, backtested. Markets, briefed.**

DCA Lens is a free, no-signup web tool for students and first-time investors who invest small amounts on a schedule. It backtests dollar-cost averaging (DCA) against a lump-sum purchase with real CoinGecko price history, turns today's market into a readable AI-style brief with shareable assets, and lets you value a Solana wallet and sign your investment plan as a verifiable commitment.

Built during the Superteam **Long Tail** hackathon (Analytics, Data & Media track, Dec 1–15, 2026).

**Live demo:** https://chenttt-ttt.github.io/dca-lens-longtail/

![Data by CoinGecko](https://img.shields.io/badge/Data-CoinGecko-8dc63f) ![Solana](https://img.shields.io/badge/Solana-Phantom-9945FF)

## Features

### 1 · DCA Backtest
- Pick a coin (BTC, ETH, SOL and other top-market-cap coins), amount per buy, frequency (daily / weekly / every 2 weeks / monthly) and period (90 days – 12 months).
- Simulates scheduled buys at each day's CoinGecko price and compares against investing the same total as a lump sum on day one.
- Outputs: portfolio-value chart (DCA vs lump sum vs cumulative invested), total invested, final values, ROI, average cost, max drawdown for both strategies, and money-weighted annual return.
- Honest by design: fees, spreads and taxes are excluded and labeled; every result carries a "past performance ≠ future results" disclaimer.

### 2 · AI Market Brief
- Rules-based synthesis over live CoinGecko data: market mood, top gainers/losers (24h/7d), volume, trending searches, distance-from-ATH risk notes.
- One-click **share card** (1200×630 PNG) and a **5-post X thread draft** generated from the same numbers.
- Every brief is timestamped with its data source state (live / cached / snapshot).

### 3 · Solana Wallet & Plan Commitment
- Connect Phantom (read-only): SOL balance via Solana mainnet RPC, valued at the live CoinGecko SOL price.
- **Sign my DCA plan**: creates an ed25519 `signMessage` commitment record (plan + backtest summary + timestamp) verifiable against your public key. Signing moves no funds and costs nothing.

## Screenshots

![DCA Lens desktop — backtest result and AI market brief](screenshots/desktop-top.png)
*Desktop: DCA vs lump-sum backtest with the winner card and market brief above the fold.*

![DCA Lens desktop — full page](screenshots/desktop-full.png)
*Desktop full page: parameters, chart, metrics, brief, share card and wallet tools.*

![DCA Lens on mobile](screenshots/mobile-top.png)
*Mobile: responsive layout with the conclusion first.*

## How CoinGecko API is used

All prices, market caps, volumes, trends and history come from the **CoinGecko API** (https://www.coingecko.com) — it is the core data layer for both the backtest and the market brief. Endpoints used (REST API v3):

- `/coins/markets` — top coins by market cap with current price, 24h/7d change, volume and distance from ATH; powers the coin picker, ticker and brief.
- `/coins/{id}/market_chart` — daily price history (90–365 days) that the DCA backtest engine simulates scheduled buys against.
- `/search/trending` — trending searches featured in the AI market brief.

The app degrades gracefully in three tiers:

1. **Live** — direct CoinGecko API calls (Demo or Analyst/Pro key optional; keyless works at lower rate limits).
2. **Cached** — 10-minute localStorage cache to respect rate limits.
3. **Snapshot** — a bundled, timestamped CoinGecko data snapshot (`data/fallback.json`) so the tool always opens with real, labeled data even when rate-limited or offline.

The current data mode (Live / Cached / Snapshot) is always shown in the header badge, and every brief is timestamped with its data state. If you add your own API key via **API Settings**, it is stored only in your browser's localStorage and sent only as a header to CoinGecko — it never enters this repository.

## How Solana is used

Solana integration is read-only and commitment-based; the app never sends transactions or moves funds:

- **Phantom connect** — connects through `window.solana` to get the user's public key.
- **Balance read** — reads the SOL balance via Solana mainnet JSON-RPC `getBalance`, then values it in USD using the live CoinGecko SOL price.
- **Plan commitment** — "Sign my DCA plan" uses Phantom `signMessage` to create an ed25519-signed record (plan + backtest summary + timestamp) verifiable against the user's public key. Signing is free and moves no funds.

## Run locally

No build step. Any static server works:

```bash
git clone https://github.com/chenttt-ttt/dca-lens-longtail.git
cd dca-lens-longtail
python3 -m http.server 8765
# open http://localhost:8765
```

### API key (optional)

The app works without a key. To raise rate limits, either:

- click **API Settings** in the app and paste your CoinGecko Demo or Analyst key (stored only in your browser), or
- copy `config.example.js` to `config.js` and fill in your key for local development (`config.js` is git-ignored).

See `.env.example` for the equivalent variable names. **Never commit a real API key.**

## Tech

- Pure HTML/CSS/JavaScript, zero build step, zero runtime dependencies (hand-rolled SVG charts, canvas share cards).
- CoinGecko REST API v3 (`/coins/markets`, `/coins/{id}/market_chart`, `/search/trending`).
- Solana mainnet JSON-RPC (`getBalance`) + Phantom `signMessage`.
- Hosted on GitHub Pages.

## Project structure

```
index.html          UI structure
styles.css          Styling (dark, responsive)
app.js              Data layer, backtest engine, brief generator, wallet tools
data/fallback.json  Timestamped CoinGecko snapshot for offline/rate-limit fallback
config.example.js   Optional local API-key config template
.env.example        Environment variable template
demo-script.md      3-minute demo video script & shot list
screenshots/        README screenshots (desktop & mobile)
```

## Testing

The backtest engine is pure and unit-testable:

```bash
node -e "const {runBacktest}=require('./app.js'); /* feed [[ts,price],...] */"
```

Sanity checks performed: flat prices → 0% ROI; rising prices → lump sum beats DCA; real 365-day CoinGecko series for BTC/ETH/SOL produce consistent invested/final/drawdown figures.

## Disclaimer

Educational tool, not financial advice. Backtests ignore fees, spreads, slippage and taxes, and use daily closing-style prices from CoinGecko. Past performance does not guarantee future results. Crypto assets are volatile; never invest money you cannot afford to lose.

## License

MIT
