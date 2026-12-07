/* DCA Lens — DCA backtester + AI market briefs + Solana wallet tools.
   Data core: CoinGecko API (live -> cache -> bundled snapshot fallback).
   No API key is required; users may paste their own Demo/Analyst key in API Settings. */
"use strict";

/* ---------------- Pure backtest engine (unit-testable) ---------------- */

// prices: [[timestampMs, priceUsd], ...] sorted ascending, roughly daily.
// opts: { amount, freqDays, periodDays }
function runBacktest(prices, opts) {
  if (!Array.isArray(prices) || prices.length < 2) return null;
  const amount = Number(opts.amount) || 0;
  const freqDays = Math.max(1, Number(opts.freqDays) || 7);
  const periodDays = Math.max(7, Number(opts.periodDays) || 365);
  const endTs = prices[prices.length - 1][0];
  const startTs = endTs - periodDays * 86400000;
  const series = prices.filter((p) => p[0] >= startTs);
  if (series.length < 2 || amount <= 0) return null;

  const dayMs = 86400000;
  let units = 0, invested = 0, buys = 0;
  let nextBuyTs = series[0][0];
  const cashflows = []; // [ts, amountOut] for money-weighted return
  const dcaValue = [], lumpValue = [], investedSeries = [];

  // Lump sum: same total the DCA plan will invest, bought on day one.
  let plannedBuys = 0;
  for (let t = series[0][0]; t <= endTs; t += freqDays * dayMs) plannedBuys++;
  const lumpTotal = plannedBuys * amount;
  const lumpUnits = lumpTotal / series[0][1];

  for (const [ts, price] of series) {
    if (ts >= nextBuyTs) {
      units += amount / price;
      invested += amount;
      buys++;
      cashflows.push([ts, amount]);
      nextBuyTs = ts + freqDays * dayMs;
    }
    dcaValue.push([ts, units * price]);
    lumpValue.push([ts, lumpUnits * price]);
    investedSeries.push([ts, invested]);
  }

  const finalPrice = series[series.length - 1][1];
  const dcaFinal = units * finalPrice;
  const lumpFinal = lumpUnits * finalPrice;

  function maxDrawdown(values) {
    let peak = -Infinity, mdd = 0;
    for (const [, v] of values) {
      if (v > peak) peak = v;
      if (peak > 0) mdd = Math.max(mdd, (peak - v) / peak);
    }
    return mdd;
  }

  // Money-weighted annual return via bisection on NPV of cash flows.
  function moneyWeightedReturn(flows, finalValue, finalTs) {
    if (!flows.length || finalValue <= 0) return 0;
    const t0 = flows[0][0];
    const npv = (r) => {
      let s = finalValue / Math.pow(1 + r, (finalTs - t0) / (365.25 * dayMs));
      for (const [ts, amt] of flows) s -= amt / Math.pow(1 + r, (ts - t0) / (365.25 * dayMs));
      return s;
    };
    let lo = -0.99, hi = 10;
    if (npv(lo) < 0) return lo;
    for (let i = 0; i < 80; i++) {
      const mid = (lo + hi) / 2;
      if (npv(mid) > 0) lo = mid; else hi = mid;
    }
    return (lo + hi) / 2;
  }

  return {
    buys,
    invested,
    units,
    dcaFinal,
    lumpFinal,
    dcaRoi: invested > 0 ? dcaFinal / invested - 1 : 0,
    lumpRoi: lumpTotal > 0 ? lumpFinal / lumpTotal - 1 : 0,
    dcaMaxDrawdown: maxDrawdown(dcaValue),
    lumpMaxDrawdown: maxDrawdown(lumpValue),
    dcaAnnual: moneyWeightedReturn(cashflows, dcaFinal, endTs),
    avgCost: units > 0 ? invested / units : 0,
    startPrice: series[0][1],
    finalPrice,
    startTs: series[0][0],
    endTs,
    dcaValue, lumpValue, investedSeries,
  };
}

function fmtUsd(n, digits) {
  const d = digits === undefined ? 2 : digits;
  return "$" + Number(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
}
function fmtPct(x, digits) {
  const d = digits === undefined ? 1 : digits;
  const sign = x > 0 ? "+" : "";
  return sign + (x * 100).toFixed(d) + "%";
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { runBacktest, fmtUsd, fmtPct };
}

/* ---------------- Browser app ---------------- */
if (typeof document !== "undefined") {
  const $ = (id) => document.getElementById(id);
  // Escape untrusted strings (CoinGecko names/symbols/trending terms) before DOM insertion.
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  }
  const CACHE_TTL = 10 * 60 * 1000;
  let dataMode = "snapshot"; // live | cached | snapshot
  let markets = [];
  let chartsCache = {};
  let fallback = null;
  let lastBacktest = null;
  let lastBrief = null;
  let walletPubkey = null;

  function getKey() {
    try {
      const raw = localStorage.getItem("dcaLensApiKey");
      if (raw) return JSON.parse(raw);
    } catch (e) { /* ignore */ }
    if (typeof window !== "undefined" && window.DCA_LENS_CONFIG && window.DCA_LENS_CONFIG.apiKey) {
      return { key: window.DCA_LENS_CONFIG.apiKey, type: window.DCA_LENS_CONFIG.keyType || "demo" };
    }
    return null;
  }

  function apiBase() {
    const k = getKey();
    return k && k.type === "pro" ? "https://pro-api.coingecko.com/api/v3" : "https://api.coingecko.com/api/v3";
  }
  function apiHeaders() {
    const k = getKey();
    if (!k || !k.key) return {};
    return k.type === "pro" ? { "x-cg-pro-api-key": k.key } : { "x-cg-demo-api-key": k.key };
  }

  async function cgFetch(path) {
    const cacheKey = "cg:" + path;
    try {
      const hit = JSON.parse(localStorage.getItem(cacheKey) || "null");
      if (hit && Date.now() - hit.t < CACHE_TTL) { dataMode = "cached"; return hit.v; }
    } catch (e) { /* ignore */ }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12000);
    const res = await fetch(apiBase() + path, { headers: apiHeaders(), signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) throw new Error("CoinGecko " + res.status);
    const v = await res.json();
    dataMode = "live";
    try { localStorage.setItem(cacheKey, JSON.stringify({ t: Date.now(), v })); } catch (e) { /* ignore */ }
    return v;
  }

  async function loadFallback() {
    if (fallback) return fallback;
    const res = await fetch("data/fallback.json");
    fallback = await res.json();
    return fallback;
  }

  function setModeBadge() {
    const el = $("dataMode");
    const labels = { live: "Live data", cached: "Cached data", snapshot: "Snapshot data" };
    el.textContent = labels[dataMode] || "Snapshot data";
    el.className = "badge badge-" + dataMode;
    if (dataMode === "snapshot" && fallback) el.title = "CoinGecko snapshot from " + fallback.fetched_at;
  }

  async function loadMarkets() {
    try {
      markets = await cgFetch("/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=30&page=1&price_change_percentage=24h,7d,30d");
    } catch (e) {
      try {
        const fb = await loadFallback();
        markets = fb.markets || [];
      } catch (e2) {
        markets = []; // live API and snapshot both unreachable — render empty states
      }
      dataMode = "snapshot";
    }
    setModeBadge();
    renderMarketStrip();
    renderCoinOptions();
  }

  const STABLECOIN_IDS = new Set(["tether", "usd-coin", "dai", "first-digital-usd", "ethena-usde", "true-usd", "paypal-usd", "usdd", "frax"]);
  // Whitelist of mainstream DCA-able coins for the strip and coin picker.
  const STRIP_WHITELIST = new Set(["BTC", "ETH", "SOL", "BNB", "XRP", "ADA", "AVAX", "LINK", "SUI"]);
  function isCleanCoin(c) {
    const sym = (c.symbol || "").toUpperCase();
    if (!sym || sym.includes("_")) return false;
    if (STABLECOIN_IDS.has(c.id)) return false;
    const cats = (c.categories || []).join(" ").toLowerCase();
    if (cats.includes("stablecoin") || cats.includes("rwa")) return false;
    const p = c.current_price || 0;
    if (p >= 0.95 && p <= 1.05) return false; // pegged / anchored tokens carry no DCA signal
    return true;
  }
  function renderMarketStrip() {
    const wrap = $("marketStrip");
    if (!markets.length) { wrap.innerHTML = `<span class="muted">Market data unavailable</span>`; return; }
    // Whitelist only: mainstream volatile coins, largest first.
    const shown = markets
      .filter((c) => STRIP_WHITELIST.has((c.symbol || "").toUpperCase()) && isCleanCoin(c))
      .sort((a, b) => (b.market_cap || 0) - (a.market_cap || 0))
      .slice(0, 9);
    wrap.innerHTML = shown.map((c) => {
      const ch = c.price_change_percentage_24h || 0;
      const cls = ch >= 0 ? "up" : "down";
      return `<div class="coin-chip"><span class="sym">${esc((c.symbol || "").toUpperCase())}</span><span class="price">${fmtUsd(c.current_price, c.current_price < 1 ? 4 : 2)}</span><span class="${cls}">${fmtPct(ch / 100)}</span></div>`;
    }).join("");
  }

  function renderCoinOptions() {
    const sel = $("coinSelect");
    if (!markets.length) { sel.innerHTML = `<option value="">Data unavailable</option>`; sel.disabled = true; return; }
    sel.disabled = false;
    const preferred = ["bitcoin", "ethereum", "solana"];
    const clean = markets.filter((c) => STRIP_WHITELIST.has((c.symbol || "").toUpperCase()) && isCleanCoin(c));
    const pool = clean.length ? clean : markets.filter(isCleanCoin);
    const ids = pool.map((c) => c.id);
    const rest = pool.filter((c) => !preferred.includes(c.id)).sort((a, b) => (b.market_cap || 0) - (a.market_cap || 0)).map((c) => c.id);
    const ordered = [...preferred.filter((id) => ids.includes(id)), ...rest];
    sel.innerHTML = ordered.map((id) => {
      const c = markets.find((m) => m.id === id);
      return `<option value="${esc(id)}">${esc(c.name)} (${esc((c.symbol || "").toUpperCase())})</option>`;
    }).join("");
    sel.value = ids.includes("solana") ? "solana" : ordered[0];
  }

  async function loadChart(coinId) {
    if (chartsCache[coinId]) return chartsCache[coinId];
    let prices = null;
    try {
      const data = await cgFetch(`/coins/${encodeURIComponent(coinId)}/market_chart?vs_currency=usd&days=365`);
      prices = data.prices;
    } catch (e) {
      const fb = await loadFallback();
      prices = fb.charts && fb.charts[coinId] ? fb.charts[coinId] : null;
      dataMode = "snapshot";
      setModeBadge();
    }
    if (prices) chartsCache[coinId] = prices;
    return prices;
  }

  // Round axis maximum up to a "nice" step (1/2/2.5/5 × 10^n) so ticks read $0/$400/$800…
  function niceTicks(maxV) {
    if (!(maxV > 0)) return { top: 1, ticks: [0, 1] };
    const raw = maxV / 4;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const norm = raw / mag;
    const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
    const top = Math.ceil(maxV / step) * step;
    const ticks = [];
    for (let v = 0; v <= top + 1e-9; v += step) ticks.push(v);
    return { top, ticks };
  }
  function fmtTick(v) {
    return "$" + (v >= 100 ? Math.round(v).toLocaleString("en-US") : v.toFixed(v % 1 ? 2 : 0));
  }
  // Compact axis labels for narrow screens: $0 / $500 / $1k / $1.5k / $2k
  function fmtTickShort(v) {
    if (v >= 1000) {
      const k = v / 1000;
      return "$" + (Number.isInteger(k) ? k : k.toFixed(1).replace(/\.0$/, "")) + "k";
    }
    return "$" + Math.round(v);
  }
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function monthTicks(minT, maxT, minStep) {
    const totalMonths = (maxT - minT) / (30.44 * 86400000);
    let stepMonths = totalMonths > 18 ? 6 : totalMonths > 9 ? 3 : totalMonths > 4 ? 2 : 1;
    if (minStep) stepMonths = Math.max(stepMonths, minStep);
    const ticks = [];
    const d = new Date(minT);
    d.setUTCDate(1); d.setUTCHours(0, 0, 0, 0);
    if (d.getTime() < minT) d.setUTCMonth(d.getUTCMonth() + 1);
    let first = true;
    while (d.getTime() <= maxT) {
      const m = d.getUTCMonth();
      const label = MONTHS[m] + (first || m === 0 ? " ’" + String(d.getUTCFullYear()).slice(2) : "");
      ticks.push([d.getTime(), label]);
      first = false;
      d.setUTCMonth(m + stepMonths);
    }
    return ticks;
  }

  function drawChart(result) {
    const svg = $("chart");
    // Redraw at the container's real pixel width on narrow screens so axis
    // text stays >= 11px instead of shrinking with a scaled desktop viewBox.
    const wrapW = Math.max(280, ($("chartWrap").clientWidth || 900) - 24);
    const mobile = wrapW < 560;
    // Always redraw at the container's real pixel width (capped at 900) so
    // axis text never shrinks below 11px at mid widths either.
    const W = Math.min(900, Math.round(wrapW));
    const H = mobile ? 210 : 300;
    const padL = mobile ? 38 : 64, padR = mobile ? 46 : 104, padT = 12, padB = mobile ? 24 : 30;
    const axisFs = 11, endFs = mobile ? 11 : 13;
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    const all = [...result.dcaValue, ...result.lumpValue, ...result.investedSeries];
    const minT = result.startTs, maxT = result.endTs;
    let maxV = 0;
    for (const [, v] of all) maxV = Math.max(maxV, v);
    const { top, ticks } = niceTicks(maxV * 1.05);
    maxV = top;
    const X = (t) => padL + ((t - minT) / (maxT - minT)) * (W - padL - padR);
    const Y = (v) => H - padB - (v / maxV) * (H - padT - padB);
    const path = (vals) => vals.map(([t, v], i) => (i === 0 ? "M" : "L") + X(t).toFixed(1) + "," + Y(v).toFixed(1)).join(" ");
    let grid = "";
    for (const v of ticks) {
      const y = Y(v);
      grid += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="#232d42" stroke-width="1"/><text x="${padL - 6}" y="${y + 4}" fill="#93a1b8" font-size="${axisFs}" text-anchor="end">${mobile ? fmtTickShort(v) : fmtTick(v)}</text>`;
    }
    let xLabels = "";
    for (const [t, label] of monthTicks(minT, maxT, mobile ? 3 : 0)) {
      xLabels += `<text x="${X(t).toFixed(1)}" y="${H - 7}" fill="#93a1b8" font-size="${axisFs}" text-anchor="middle">${label}</text>`;
    }
    // End-of-line value labels, nudged apart if the two finals are close.
    let yD = Y(result.dcaFinal), yL = Y(result.lumpFinal);
    if (Math.abs(yD - yL) < 18) {
      const mid = (yD + yL) / 2;
      if (yD <= yL) { yD = mid - 9; yL = mid + 9; } else { yD = mid + 9; yL = mid - 9; }
    }
    yD = Math.max(padT + 4, Math.min(H - padB, yD));
    yL = Math.max(padT + 4, Math.min(H - padB, yL));
    const endLabels =
      `<circle cx="${X(maxT)}" cy="${Y(result.dcaFinal)}" r="3.5" fill="#22d3ee"/>` +
      `<circle cx="${X(maxT)}" cy="${Y(result.lumpFinal)}" r="3.5" fill="#a78bfa"/>` +
      `<text x="${X(maxT) + 6}" y="${yD + 4}" fill="#22d3ee" font-size="${endFs}" font-weight="700">${fmtUsd(result.dcaFinal, 0)}${mobile ? "" : " DCA"}</text>` +
      `<text x="${X(maxT) + 6}" y="${yL + 4}" fill="#a78bfa" font-size="${endFs}" font-weight="700">${fmtUsd(result.lumpFinal, 0)}${mobile ? "" : " Lump"}</text>`;
    svg.innerHTML = grid +
      `<path d="${path(result.investedSeries)}" fill="none" stroke="#64748b" stroke-width="2" stroke-dasharray="5 4"/>` +
      `<path d="${path(result.lumpValue)}" fill="none" stroke="#a78bfa" stroke-width="2.2"/>` +
      `<path d="${path(result.dcaValue)}" fill="none" stroke="#22d3ee" stroke-width="2.6"/>` +
      endLabels + xLabels;
  }

  function renderMetrics(r, coinName) {
    const dcaWins = r.dcaFinal >= r.lumpFinal;
    const winner = dcaWins ? "DCA" : "Lump sum";
    const diff = Math.abs(r.dcaFinal - r.lumpFinal);
    // When both strategies lost money, DCA's edge is downside protection — say so.
    const winnerSub = dcaWins
      ? (r.dcaRoi < 0
        ? `DCA protected <span class="pos">${fmtUsd(diff)}</span> vs lump-sum`
        : `ahead by <span class="pos">${fmtUsd(diff)}</span> vs lump-sum`)
      : `ahead by <span class="pos">${fmtUsd(diff)}</span> vs DCA`;
    const roiCls = (x) => (x < 0 ? "neg" : "pos");
    $("metrics").innerHTML = `
      <div class="metric winner"><div class="k">Winner</div><div class="v">${winner}</div><div class="s">${winnerSub}</div></div>
      <div class="metric"><div class="k">DCA value</div><div class="v">${fmtUsd(r.dcaFinal)}</div><div class="s"><span class="nowrap">ROI <span class="${roiCls(r.dcaRoi)}">${fmtPct(r.dcaRoi)}</span></span> · <span class="nowrap">Avg ${fmtUsd(r.avgCost, r.avgCost < 1 ? 4 : 2)}</span></div></div>
      <div class="metric"><div class="k">Lump-sum value</div><div class="v">${fmtUsd(r.lumpFinal)}</div><div class="s">ROI <span class="${roiCls(r.lumpRoi)}">${fmtPct(r.lumpRoi)}</span></div></div>
      <div class="metric total-strip"><div class="k">Total invested</div><div class="strip-val"><span class="v">${fmtUsd(r.invested, 0)}</span><span class="s">${r.buys} buys of ${esc(coinName)}</span></div></div>
      <div class="metric"><div class="k">Max drawdown</div><div class="v neg">${fmtPct(-r.dcaMaxDrawdown)}</div><div class="s">vs lump-sum <span class="neg">${fmtPct(-r.lumpMaxDrawdown)}</span></div></div>
      <div class="metric"><div class="k">DCA annual return</div><div class="v ${r.dcaAnnual < 0 ? "neg" : ""}">${fmtPct(r.dcaAnnual)}</div><div class="s">money-weighted</div></div>`;
  }

  function showBacktestError(msg) {
    $("chart").innerHTML = "";
    $("chart").setAttribute("viewBox", "0 0 900 40"); // collapse the empty chart area
    $("metrics").innerHTML = `<p class="muted">${msg}</p>`;
    lastBacktest = null;
    updateSignButton();
  }
  async function runUiBacktest() {
    const btn = $("runBtn");
    if (btn.disabled) return;
    const coinId = $("coinSelect").value;
    if (!coinId) { showBacktestError("Market data is unavailable right now. Check your connection and reload."); return; }
    const amount = Number($("amountInput").value);
    if (!(amount > 0)) { showBacktestError("Enter an amount per buy greater than $0, then run the backtest."); return; }
    btn.disabled = true;
    const btnLabel = btn.textContent;
    btn.textContent = "Running…";
    try {
      const coin = markets.find((c) => c.id === coinId);
      const prices = await loadChart(coinId);
      if (!prices) {
        showBacktestError(`Price history for ${esc(coin ? coin.name : coinId)} is unavailable right now (rate limit and no snapshot for this coin). Try BTC, ETH or SOL, or add your own API key in API Settings.`);
        return;
      }
      const r = runBacktest(prices, {
        amount,
        freqDays: $("freqSelect").value,
        periodDays: $("periodSelect").value,
      });
      if (!r) { showBacktestError("Not enough price history to run this backtest. Try a longer period or another coin."); return; }
      lastBacktest = { ...r, coinId, coinName: coin ? coin.name : coinId, symbol: coin ? (coin.symbol || "").toUpperCase() : coinId };
      drawChart(r);
      renderMetrics(r, lastBacktest.symbol);
      updateSignButton();
    } finally {
      btn.disabled = false;
      btn.textContent = btnLabel;
    }
  }

  /* -------- AI market brief (rules-based synthesis over CoinGecko data) -------- */
  const compactFmt = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
  function fmtCompactUsd(n) { return "$" + compactFmt.format(Number(n) || 0); }
  function fmtTimestamp(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return String(iso);
    return d.toLocaleString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }) + " UTC";
  }
  function pctSpan(x) {
    const cls = x >= 0 ? "up" : "down";
    return `<span class="${cls}">${fmtPct(x)}</span>`;
  }
  function buildBrief(marketsData, trending, fetchedLabel) {
    const sorted24 = [...marketsData].sort((a, b) => (b.price_change_percentage_24h || 0) - (a.price_change_percentage_24h || 0));
    const gainers = sorted24.slice(0, 3), losers = sorted24.slice(-3).reverse();
    const btc = marketsData.find((c) => c.id === "bitcoin");
    const totalMcap = marketsData.reduce((s, c) => s + (c.market_cap || 0), 0);
    const btcShare = btc && totalMcap ? (btc.market_cap / totalMcap) * 100 : null;
    const avg7 = marketsData.reduce((s, c) => s + (c.price_change_percentage_7d_in_currency || 0), 0) / Math.max(1, marketsData.length);
    const mood = avg7 > 3 ? "risk-on" : avg7 < -3 ? "risk-off" : "mixed / sideways";
    const trendNames = trending && trending.coins ? trending.coins.slice(0, 5).map((t) => t.item.name) : [];
    const deepAth = [...marketsData].sort((a, b) => (a.ath_change_percentage || 0) - (b.ath_change_percentage || 0)).slice(0, 3);
    const li = (c) => `<li><strong>${esc(c.name)} (${esc((c.symbol || "").toUpperCase())})</strong> ${fmtUsd(c.current_price, c.current_price < 1 ? 4 : 2)} · 24h ${pctSpan((c.price_change_percentage_24h || 0) / 100)} · 7d ${pctSpan((c.price_change_percentage_7d_in_currency || 0) / 100)} · vol ${fmtCompactUsd(c.total_volume || 0)}</li>`;
    const moodCls = mood === "risk-off" ? "mood-off" : mood === "risk-on" ? "mood-on" : "mood-neutral";
    const html = `
      <h4>Market mood: <span class="mood-pill ${moodCls}">${mood}</span></h4>
      <p>Average 7-day move across the top ${marketsData.length} coins by market cap is ${pctSpan(avg7 / 100)}.
      ${btcShare !== null ? `Bitcoin holds ${btcShare.toFixed(1)}% of this tracked market-cap basket.` : ""}</p>
      <div class="brief-cols">
        <div><h4>Top gainers (24h)</h4><ul>${gainers.map(li).join("")}</ul></div>
        <div><h4>Top losers (24h)</h4><ul>${losers.map(li).join("")}</ul></div>
      </div>
      ${trendNames.length ? `<h4>Trending searches on CoinGecko</h4><p>${trendNames.map(esc).join(" · ")}</p>` : ""}
      <h4>Risk notes</h4>
      <ul>
        <li>Furthest below all-time highs in this basket: ${deepAth.map((c) => `${esc((c.symbol || "").toUpperCase())} ${pctSpan((c.ath_change_percentage || 0) / 100)}`).join(", ")} — deep drawdowns cut both ways; size positions accordingly.</li>
        <li>Short-term moves of ±5% or more in a day are common in crypto. A scheduled DCA plan spreads entry timing instead of betting on a single day.</li>
        <li>Run the backtest above on your coin and period before changing any plan; history is a guide, not a promise.</li>
      </ul>
      <p class="muted">Data: CoinGecko · ${fetchedLabel} · Educational summary, not financial advice.</p>`;
    const text = {
      mood, avg7, btcShare, gainers, losers, trendNames, deepAth, fetchedLabel,
    };
    return { html, text };
  }

  async function generateBrief() {
    const btn = $("briefBtn");
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      let trending = null;
      try { trending = await cgFetch("/search/trending"); }
      catch (e) { try { const fb = await loadFallback(); trending = fb.trending; dataMode = "snapshot"; } catch (e2) { /* trending stays null */ } }
      await loadMarkets();
      // Brief basket: top volatile coins only — no stablecoins or anchored tokens.
      const basket = markets.filter(isCleanCoin).slice(0, 12);
      const pool = basket.length ? basket : markets;
      if (!pool.length) {
        lastBrief = null;
        $("briefOut").innerHTML = `<p class="muted">Market data is unavailable right now (live API and snapshot both unreachable). Check your connection and try Regenerate.</p>`;
        return;
      }
      const label = dataMode === "snapshot" && fallback
        ? "Snapshot: " + fmtTimestamp(fallback.fetched_at)
        : "Fetched: " + fmtTimestamp(new Date().toISOString());
      lastBrief = buildBrief(pool, trending, label);
      $("briefOut").innerHTML = lastBrief.html;
      btn.textContent = "Regenerate brief";
      setModeBadge();
    } finally {
      btn.disabled = false;
    }
  }

  function buildThread() {
    if (!lastBrief) return "";
    const t = lastBrief.text;
    const g = t.gainers[0], l = t.losers[0];
    if (!g || !l) return "";
    const lines = [
      `1/ Today's crypto market brief from DCA Lens 📊 Mood: ${t.mood} (avg 7d ${fmtPct(t.avg7 / 100)} across top coins). Data: CoinGecko.`,
      `2/ Biggest 24h gainer: ${g.name} (${g.symbol.toUpperCase()}) ${fmtPct((g.price_change_percentage_24h || 0) / 100)} at ${fmtUsd(g.current_price, g.current_price < 1 ? 4 : 2)}. Biggest loser: ${l.name} ${fmtPct((l.price_change_percentage_24h || 0) / 100)}.`,
      t.trendNames.length ? `3/ Trending searches: ${t.trendNames.join(", ")}.` : `3/ ${t.btcShare !== null ? "BTC is " + t.btcShare.toFixed(1) + "% of the tracked basket." : "Volatility is the story today."}`,
      lastBacktest ? `4/ My DCA backtest: ${fmtUsd(lastBacktest.invested, 0)} into ${lastBacktest.symbol} became ${fmtUsd(lastBacktest.dcaFinal)} (lump sum: ${fmtUsd(lastBacktest.lumpFinal)}). Max drawdown ${fmtPct(-lastBacktest.dcaMaxDrawdown)}. History ≠ future returns.` : `4/ I backtest DCA vs lump sum before changing any plan — timing risk is real, scheduling spreads it.`,
      `5/ Try it yourself: run the same backtest, read the brief, sign your plan with your Solana wallet. Built with CoinGecko data for the Superteam Long Tail hackathon. Not financial advice.`,
    ];
    return lines.join("\n\n");
  }

  function drawShareCard() {
    const c = document.createElement("canvas");
    c.width = 1200; c.height = 630;
    const x = c.getContext("2d");
    const grad = x.createLinearGradient(0, 0, 1200, 630);
    grad.addColorStop(0, "#0b0f17"); grad.addColorStop(1, "#1b2440");
    x.fillStyle = grad; x.fillRect(0, 0, 1200, 630);
    x.fillStyle = "#22d3ee"; x.font = "bold 54px sans-serif"; x.fillText("◉ DCA Lens", 60, 100);
    x.fillStyle = "#e8edf6"; x.font = "30px sans-serif";
    let y = 175;
    const line = (s, bold) => { x.font = (bold ? "bold " : "") + "30px sans-serif"; x.fillText(s, 60, y); y += 52; };
    if (lastBrief && lastBrief.text.gainers[0] && lastBrief.text.losers[0]) {
      const t = lastBrief.text;
      line("Market mood: " + t.mood, true);
      line("Avg 7d move (top coins): " + fmtPct(t.avg7 / 100));
      line("Top gainer 24h: " + (t.gainers[0].symbol || "").toUpperCase() + " " + fmtPct((t.gainers[0].price_change_percentage_24h || 0) / 100));
      line("Top loser 24h: " + (t.losers[0].symbol || "").toUpperCase() + " " + fmtPct((t.losers[0].price_change_percentage_24h || 0) / 100));
    }
    if (lastBacktest) {
      y += 14;
      line(`DCA backtest · ${lastBacktest.symbol}`, true);
      line(`Invested ${fmtUsd(lastBacktest.invested, 0)} → ${fmtUsd(lastBacktest.dcaFinal)} (${fmtPct(lastBacktest.dcaRoi)})`);
      line(`Lump sum → ${fmtUsd(lastBacktest.lumpFinal)} · Max drawdown ${fmtPct(-lastBacktest.dcaMaxDrawdown)}`);
    }
    x.fillStyle = "#93a1b8"; x.font = "22px sans-serif";
    x.fillText("Data by CoinGecko · Educational tool, not financial advice", 60, 580);
    const a = document.createElement("a");
    a.download = "dca-lens-card.png";
    a.href = c.toDataURL("image/png");
    a.click();
  }

  /* -------- Solana / Phantom -------- */
  function phantom() {
    if (typeof window !== "undefined" && window.solana && window.solana.isPhantom) return window.solana;
    return null;
  }
  async function solBalance(pubkey) {
    const res = await fetch("https://api.mainnet-beta.solana.com", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getBalance", params: [pubkey] }),
    });
    if (!res.ok) throw new Error("Solana RPC " + res.status);
    const j = await res.json();
    if (j.error || !j.result || typeof j.result.value !== "number") throw new Error("Solana RPC error");
    return j.result.value / 1e9;
  }
  function updateSignButton() {
    const ready = !!(walletPubkey && lastBacktest);
    $("signPlanBtn").disabled = !ready;
    const hint = $("signHint");
    hint.classList.toggle("hidden", ready);
    if (!ready) {
      hint.textContent = lastBacktest && !walletPubkey
        ? "Connect Phantom to sign this plan."
        : walletPubkey && !lastBacktest
          ? "Run a backtest to enable signing."
          : "Connect Phantom and run a backtest to enable signing.";
    }
  }
  async function connectWallet() {
    const p = phantom();
    if (!p) {
      $("walletOut").innerHTML = `<p>Phantom wallet not detected in this browser. Install Phantom, then reload. The backtest and brief work without a wallet.</p>`;
      return;
    }
    try {
      const resp = await p.connect();
      walletPubkey = resp.publicKey.toString();
      $("walletBtn").textContent = walletPubkey.slice(0, 4) + "…" + walletPubkey.slice(-4);
      let balHtml;
      try {
        const bal = await solBalance(walletPubkey);
        const sol = markets.find((c) => c.id === "solana");
        const price = sol ? sol.current_price : null;
        balHtml = `<p><strong>SOL balance:</strong> ${bal.toFixed(4)} SOL${price ? ` ≈ ${fmtUsd(bal * price)} at CoinGecko price ${fmtUsd(price)}` : ""}</p>`;
      } catch (e2) {
        balHtml = `<p>Balance check unavailable right now (Solana RPC unreachable). Your wallet is connected; signing below still works.</p>`;
      }
      $("walletOut").innerHTML = `<p><strong>Connected:</strong> <span class="mono-break">${esc(walletPubkey)}</span></p>
        ${balHtml}
        <p class="muted">Read-only balance check over Solana mainnet RPC. Signing a plan below moves no funds.</p>`;
      updateSignButton();
    } catch (e) {
      $("walletOut").innerHTML = `<p>Wallet connection was cancelled or failed. You can retry anytime.</p>`;
    }
  }
  async function signPlan() {
    const p = phantom();
    if (!p || !walletPubkey || !lastBacktest) return;
    const freqLabel = { 1: "daily", 7: "weekly", 14: "every 2 weeks", 30: "monthly" }[$("freqSelect").value] || "scheduled";
    const msg = [
      "DCA Lens plan commitment",
      `Wallet: ${walletPubkey}`,
      `Plan: invest ${fmtUsd(Number($("amountInput").value), 0)} ${freqLabel} into ${lastBacktest.symbol}`,
      `Backtest (${$("periodSelect").value} days, CoinGecko data): invested ${fmtUsd(lastBacktest.invested, 0)} -> ${fmtUsd(lastBacktest.dcaFinal)} (ROI ${fmtPct(lastBacktest.dcaRoi)}, max drawdown ${fmtPct(-lastBacktest.dcaMaxDrawdown)})`,
      `Signed at: ${new Date().toISOString()}`,
      "I understand backtests ignore fees/taxes and past performance does not guarantee future results.",
    ].join("\n");
    try {
      const signed = await p.signMessage(new TextEncoder().encode(msg), "utf8");
      const sig = Array.from(signed.signature).map((b) => b.toString(16).padStart(2, "0")).join("");
      const record = { wallet: walletPubkey, message: msg, signatureHex: sig, signedAt: new Date().toISOString() };
      try { localStorage.setItem("dcaLensCommitment", JSON.stringify(record)); } catch (e) { /* ignore */ }
      $("commitOut").classList.remove("hidden");
      $("commitOut").innerHTML = `<p><strong>Plan signed ✓</strong> — verifiable against your public key (ed25519 message signature, no funds moved).</p>
        <p class="muted">${esc(msg).replace(/\n/g, "<br>")}</p>
        <p class="muted">Signature (hex): <span class="mono-break">${sig.slice(0, 64)}…</span></p>`;
    } catch (e) {
      $("commitOut").classList.remove("hidden");
      $("commitOut").innerHTML = `<p>Signing was cancelled. No record was created.</p>`;
    }
  }

  /* -------- Wire up -------- */
  document.addEventListener("DOMContentLoaded", async () => {
    $("settingsBtn").addEventListener("click", () => $("settingsPanel").classList.toggle("hidden"));
    $("saveKeyBtn").addEventListener("click", () => {
      const key = $("apiKeyInput").value.trim();
      if (!key) { $("keyStatus").textContent = "No key entered."; return; }
      try {
        localStorage.setItem("dcaLensApiKey", JSON.stringify({ key, type: $("apiKeyType").value }));
      } catch (e) {
        $("keyStatus").textContent = "Could not save (browser storage unavailable).";
        return;
      }
      $("keyStatus").textContent = "Saved in this browser.";
      chartsCache = {};
      loadMarkets().then(runUiBacktest);
    });
    $("clearKeyBtn").addEventListener("click", () => {
      localStorage.removeItem("dcaLensApiKey");
      $("apiKeyInput").value = "";
      $("keyStatus").textContent = "Cleared.";
    });
    $("walletBtn").addEventListener("click", connectWallet);
    $("runBtn").addEventListener("click", runUiBacktest);
    $("briefBtn").addEventListener("click", generateBrief);
    $("cardBtn").addEventListener("click", async () => { if (!lastBrief) await generateBrief(); drawShareCard(); });
    $("threadBtn").addEventListener("click", async () => {
      if (!lastBrief) await generateBrief();
      $("threadWrap").classList.remove("hidden");
      $("threadOut").value = buildThread();
    });
    $("copyThreadBtn").addEventListener("click", async () => {
      try { await navigator.clipboard.writeText($("threadOut").value); $("copyStatus").textContent = "Copied."; }
      catch (e) { $("copyStatus").textContent = "Select the text and copy manually."; }
    });
    $("signPlanBtn").addEventListener("click", signPlan);
    // Redraw the chart at the new pixel width when the viewport changes size.
    let resizeTimer = null;
    window.addEventListener("resize", () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => { if (lastBacktest) drawChart(lastBacktest); }, 200);
    });
    try {
      await loadMarkets();
      await runUiBacktest();
    } catch (e) {
      showBacktestError("Market data is unavailable right now. Check your connection and reload.");
    }
    // Pre-render today's brief so the page opens complete, not with an empty placeholder.
    generateBrief().catch(() => {
      $("briefOut").innerHTML = `<p class="muted">Market data is unavailable right now. Check your connection and try Regenerate.</p>`;
    });
  });
}
