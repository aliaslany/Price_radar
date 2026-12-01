const WORKER_API_URL = "https://price-radar.a77aslani.workers.dev";
const RAW_PRICES_URL = "https://raw.githubusercontent.com/aliaslany/Price_radar/main/prices.json";
const WATCHLIST_KEY = "priceRadarWatchlist_v1";

const el = (id) => document.getElementById(id);

const state = {
  apiBase: WORKER_API_URL,
  snapshot: null,
  catalog: [],
  activeProduct: null,
  chartMode: "toman",
  activeCategory: "همه",
  pollTimer: null,
  pushSubscription: null,
  vapidKey: null,
  watchlist: loadWatchlist(),
};

const fmtNum = (n) => new Intl.NumberFormat("fa-IR").format(Math.round(Number(n) || 0));
const fmtUsd = (n) =>
  new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(n) || 0);
const toToman = (rial) => Math.round(Number(rial || 0) / 10);
const parseDigits = (v) => {
  const latin = String(v || "").replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)));
  return Number(latin.replace(/[^0-9]/g, "")) || 0;
};

function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function showStatus(text, type = "") {
  const box = el("status");
  box.textContent = text;
  box.className = `status ${type}`.trim();
}

function hideStatus() {
  el("status").className = "status hidden";
}

function loadWatchlist() {
  try {
    const raw = localStorage.getItem(WATCHLIST_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function persistWatchlist() {
  try {
    localStorage.setItem(WATCHLIST_KEY, JSON.stringify(state.watchlist));
  } catch {}
  el("watch-count").textContent = fmtNum(state.watchlist.length);
}

function getUsdHistoryMap() {
  const map = new Map();
  const list = state.snapshot?.usdRate?.history || [];
  for (const item of list) {
    if (item?.date && item?.rateToman > 0) map.set(item.date, item.rateToman);
  }
  return map;
}

function findUsdForShamsiDate(shamsi, usdMap, fallbackRate) {
  if (shamsi && usdMap.has(shamsi)) return usdMap.get(shamsi);
  const hist = state.snapshot?.usdRate?.history || [];
  if (shamsi && hist.length) {
    let best = null;
    for (const h of hist) {
      if (h.date <= shamsi) best = h.rateToman;
    }
    if (best) return best;
  }
  return fallbackRate || 0;
}

function currentUsdRate() {
  return Number(state.snapshot?.usdRate?.usdToman || state.snapshot?.workerUsdRateToman || 0);
}

function normalizeInputUrl(raw) {
  const trimmed = String(raw || "").trim();
  if (/^\d{4,12}$/.test(trimmed)) {
    return { dkp: trimmed, url: `https://www.digikala.com/product/dkp-${trimmed}/` };
  }
  const dkpMatch = trimmed.match(/dkp-(\d+)/i);
  if (/^dkp-\d+$/i.test(trimmed) && dkpMatch) {
    return { dkp: dkpMatch[1], url: `https://www.digikala.com/product/dkp-${dkpMatch[1]}/` };
  }
  if (/^https?:\/\/(www\.)?digikala\.com\//i.test(trimmed) && dkpMatch) {
    return { dkp: dkpMatch[1], url: trimmed };
  }
  return null;
}

function mergeCatalog(snapshot) {
  const tracked = Array.isArray(snapshot?.products) ? snapshot.products : [];
  const trending = Array.isArray(snapshot?.trending) ? snapshot.trending : [];
  const seen = new Set();
  const out = [];

  for (const item of [...tracked, ...trending]) {
    if (!item || typeof item.price !== "number" || item.price <= 0) continue;
    if (item.error && !item.stale) continue;
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    const dkp = item.dkp || String(item.id).replace(/^digikala:/, "");
    const history = Array.isArray(item.history)
      ? item.history
      : Array.isArray(item.history30d)
        ? item.history30d
        : [];
    const prices = history.map((h) => h.p).filter((n) => typeof n === "number" && n > 0);
    if (!prices.length) prices.push(item.price);
    const minPrice = item.minPrice ?? Math.min(...prices, item.price);
    const maxPrice = item.maxPrice ?? Math.max(...prices, item.price);
    const avgPrice = item.avgPrice ?? Math.round(prices.reduce((a, b) => a + b, 0) / prices.length);
    out.push({
      ...item,
      dkp,
      history,
      minPrice,
      maxPrice,
      avgPrice,
      isTracked: tracked.some((t) => t.id === item.id),
      updatedAt: item.updatedAt || snapshot.updatedAt,
    });
  }
  return out;
}

function renderDashboardKPIs() {
  const usd = currentUsdRate();
  const hist = state.snapshot?.usdRate?.history || [];
  el("top-usd-rate").textContent = usd ? fmtNum(usd) : "نامشخص";
  el("kpi-usd").textContent = usd ? `${fmtNum(usd)} تومان` : "—";

  if (hist.length >= 2) {
    const prev = hist[hist.length - 2].rateToman;
    const latest = usd || hist[hist.length - 1].rateToman;
    const delta = prev > 0 ? ((latest - prev) / prev) * 100 : 0;
    const sign = delta >= 0 ? "+" : "";
    el("kpi-usd-delta").innerHTML = `نسبت به دیروز: <span class="ltr">${sign}${delta.toFixed(2)}%</span>`;
  }

  el("kpi-count").textContent = `${fmtNum(state.catalog.length)} کالا`;
  el("kpi-updated").textContent = state.snapshot?.updatedAt
    ? `آخرین اسکن: ${new Date(state.snapshot.updatedAt).toLocaleString("fa-IR")}`
    : "پایش فعال هر ۳۰ دقیقه";

  const bestDiscount = state.catalog.reduce(
    (best, item) => ((item.discountPercent || 0) > (best?.discountPercent || 0) ? item : best),
    null
  );
  if (bestDiscount && bestDiscount.discountPercent > 0) {
    el("kpi-max-discount").textContent = `${fmtNum(bestDiscount.discountPercent)}٪ تخفیف`;
    el("kpi-max-title").textContent = bestDiscount.title.slice(0, 48) + (bestDiscount.title.length > 48 ? "…" : "");
  } else {
    el("kpi-max-discount").textContent = "پایش فعال";
  }

  const belowAvgCount = state.catalog.filter(
    (p) => p.avgPrice && p.price <= p.avgPrice * 0.96
  ).length;
  el("kpi-deals").textContent = `${fmtNum(belowAvgCount)} فرصت خرید`;
}

function renderQuickChips() {
  const box = el("quick-chips");
  const picked = [];
  const usedTitles = new Set();
  for (const p of state.catalog) {
    if (picked.length >= 5) break;
    const shortLabel = (p.title || "")
      .replace(/مناسب برای.*|حجم \d+.*|مدل /g, "")
      .trim()
      .split(/\s+/)
      .slice(0, 4)
      .join(" ");
    const key = `${p.brand || ""}:${shortLabel.slice(0, 14)}`;
    if (usedTitles.has(key)) continue;
    usedTitles.add(key);
    picked.push({ item: p, label: p.brand ? `${shortLabel} (${p.brand})` : shortLabel });
  }
  box.innerHTML = `<span class="chip-label">نمونه زنده:</span>${picked
    .map(
      ({ item, label }) =>
        `<button type="button" class="chip" data-id="${escapeHtml(item.id)}">${escapeHtml(label)}</button>`
    )
    .join("")}`;

  box.querySelectorAll("button[data-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const found = state.catalog.find((p) => p.id === btn.dataset.id);
      if (found) {
        el("url").value = found.url;
        hideStatus();
        inspectProduct(found, { scroll: true });
      }
    });
  });
}

function buildChartSeries(product, mode) {
  const usd = currentUsdRate();
  const usdMap = getUsdHistoryMap();

  if (mode === "fx") {
    const fxHist = state.snapshot?.usdRate?.history || [];
    return fxHist.map((h) => ({
      label: h.date,
      value: h.rateToman,
      toman: h.rateToman,
      usd: 1,
      display: `${fmtNum(h.rateToman)} تومان`,
    }));
  }

  const pts = (product.history || []).length
    ? product.history
    : [{ t: "امروز", p: product.price, rrp: product.rrpPrice || product.price }];

  return pts.map((pt) => {
    const toman = toToman(pt.p);
    const dayUsdRate = findUsdForShamsiDate(pt.t, usdMap, usd);
    const usdVal = dayUsdRate > 0 ? toman / dayUsdRate : 0;
    if (mode === "usd") {
      return {
        label: pt.t,
        value: usdVal,
        toman,
        usd: usdVal,
        display: `$${fmtUsd(usdVal)} (${fmtNum(toman)} تومان)`,
      };
    }
    return {
      label: pt.t,
      value: toman,
      toman,
      usd: usdVal,
      display: `${fmtNum(toman)} تومان${usdVal > 0 ? ` · $${fmtUsd(usdVal)}` : ""}`,
    };
  });
}

function renderChart() {
  const svg = el("price-chart");
  const tooltip = el("chart-tooltip");
  tooltip.classList.add("hidden");
  const product = state.activeProduct;
  if (!product) {
    svg.innerHTML = "";
    return;
  }

  const series = buildChartSeries(product, state.chartMode);
  if (!series.length) {
    svg.innerHTML = `<text x="350" y="98" text-anchor="middle" fill="#6e7b95" font-size="13">داده تاریخی برای این کالا موجود نیست</text>`;
    return;
  }

  const w = 700;
  const h = 195;
  const padX = 20;
  const padTop = 22;
  const padBottom = 26;
  const vals = series.map((s) => s.value);
  const minVal = Math.min(...vals);
  const maxVal = Math.max(...vals);
  const span = maxVal - minVal || Math.max(minVal * 0.08, 1);
  const yMin = minVal - span * 0.14;
  const yMax = maxVal + span * 0.14;

  const coords = series.map((pt, i) => {
    const x =
      series.length === 1
        ? w / 2
        : padX + (i / (series.length - 1)) * (w - padX * 2);
    const y =
      padTop + (1 - (pt.value - yMin) / (yMax - yMin || 1)) * (h - padTop - padBottom);
    return { x, y, pt };
  });

  const avgVal = vals.reduce((a, b) => a + b, 0) / vals.length;
  const avgY =
    padTop + (1 - (avgVal - yMin) / (yMax - yMin || 1)) * (h - padTop - padBottom);

  const lineColor = state.chartMode === "usd" ? "#34d399" : state.chartMode === "fx" ? "#a78bfa" : "#38bdf8";
  const linePath = coords.map((c, idx) => `${idx === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");
  const areaPath =
    coords.length > 1
      ? `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${h - padBottom} L${coords[0].x.toFixed(1)},${h - padBottom} Z`
      : "";

  const firstLabel = series[0]?.label || "";
  const lastLabel = series[series.length - 1]?.label || "";

  svg.innerHTML = `
    <defs>
      <linearGradient id="chartArea" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${lineColor}" stop-opacity="0.34"/>
        <stop offset="100%" stop-color="${lineColor}" stop-opacity="0.0"/>
      </linearGradient>
    </defs>
    <line x1="${padX}" y1="${avgY.toFixed(1)}" x2="${w - padX}" y2="${avgY.toFixed(1)}" stroke="rgba(255,255,255,0.16)" stroke-dasharray="5 5"/>
    <text x="${w - padX}" y="${Math.max(14, avgY - 6).toFixed(1)}" text-anchor="end" fill="#6e7b95" font-size="10">میانگین</text>
    ${areaPath ? `<path d="${areaPath}" fill="url(#chartArea)" />` : ""}
    ${coords.length > 1 ? `<path d="${linePath}" fill="none" stroke="${lineColor}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>` : ""}
    <text x="${padX}" y="${h - 6}" text-anchor="start" fill="#6e7b95" font-size="10.5">${escapeHtml(firstLabel)}</text>
    <text x="${w - padX}" y="${h - 6}" text-anchor="end" fill="#6e7b95" font-size="10.5">${escapeHtml(lastLabel)}</text>
    ${coords
      .map(
        (c, i) =>
          `<circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="${i === coords.length - 1 ? 5 : 3.2}" fill="${lineColor}" stroke="#07080d" stroke-width="1.5" />
           <circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="13" fill="transparent" data-idx="${i}" style="cursor:crosshair" />`
      )
      .join("")}
  `;

  svg.querySelectorAll("circle[data-idx]").forEach((dot) => {
    const show = () => {
      const idx = Number(dot.dataset.idx);
      const item = coords[idx];
      if (!item) return;
      tooltip.innerHTML = `<div style="color:#9ca7be;font-size:11px;">${escapeHtml(item.pt.label)}</div><strong>${escapeHtml(item.pt.display)}</strong>`;
      tooltip.classList.remove("hidden");
    };
    dot.addEventListener("mouseenter", show);
    dot.addEventListener("click", show);
  });
}

function inspectProduct(product, opts = {}) {
  state.activeProduct = product;
  const resultEl = el("result");
  resultEl.classList.remove("hidden");

  const dkp = product.dkp || String(product.id).replace(/^digikala:/, "");
  const toman = toToman(product.price);
  const rrpToman = toToman(product.rrpPrice || product.price);
  const minToman = toToman(product.minPrice ?? product.price);
  const maxToman = toToman(product.maxPrice ?? product.price);
  const avgToman = toToman(product.avgPrice ?? product.price);
  const usdRate = currentUsdRate();
  const usdValue = usdRate > 0 ? toman / usdRate : 0;

  const img = el("product-image");
  img.src = product.image || "icon.svg";
  img.alt = product.title || "محصول دیجی‌کالا";

  el("meta-source").textContent = product.source === "digikala" ? "دیجی‌کالا" : product.source || "دیجی‌کالا";
  el("meta-brand").textContent = product.brand || "نامشخص";
  el("meta-category").textContent = product.category || "کالای دیجیتال / عمومی";
  el("meta-seller").textContent = product.seller || "دیجی‌کالا / فروشنده رسمی";
  el("meta-warranty").textContent = product.warranty || "گارانتی اصالت و سلامت";
  el("meta-rating").textContent = product.rating?.rate
    ? `${product.rating.rate} ★ (${fmtNum(product.rating.count)} نظر)`
    : "ثبت‌نشده";

  el("title").textContent = product.title || `محصول ${dkp}`;
  el("title-en").textContent = product.titleEn || "";
  el("badge-dkp").textContent = `dkp-${dkp}`;
  el("product-link").href = product.url || `https://www.digikala.com/product/dkp-${dkp}/`;

  const availEl = el("availability");
  availEl.textContent = product.available !== false ? "موجود و آماده ارسال" : "ناموجود";
  availEl.className = `pill ${product.available !== false ? "mint" : "coral"}`;

  const promoEl = el("badge-promo");
  if (product.badge) {
    promoEl.textContent = `🔥 ${product.badge}`;
    promoEl.classList.remove("hidden");
  } else {
    promoEl.classList.add("hidden");
  }

  el("price").textContent = fmtNum(toman);
  const discountEl = el("discount-pill");
  const rrpEl = el("rrp-price");
  if ((product.discountPercent || 0) > 0 && rrpToman > toman) {
    discountEl.textContent = `${fmtNum(product.discountPercent)}٪ تخفیف`;
    discountEl.classList.remove("hidden");
    rrpEl.textContent = `${fmtNum(rrpToman)} تومان`;
    rrpEl.classList.remove("hidden");
  } else {
    discountEl.classList.add("hidden");
    rrpEl.classList.add("hidden");
  }

  el("price-usd").textContent = usdRate > 0 ? `$${fmtUsd(usdValue)}` : "—";

  // تحلیل تغییر ارزش دلاری بین اولین و آخرین نقطه تاریخچه
  const seriesUsd = buildChartSeries(product, "usd");
  const usdChangeEl = el("usd-change-pill");
  if (seriesUsd.length >= 2 && seriesUsd[0].usd > 0) {
    const firstUsd = seriesUsd[0].usd;
    const pctUsd = ((seriesUsd[seriesUsd.length - 1].usd - firstUsd) / firstUsd) * 100;
    const sign = pctUsd > 0 ? "+" : "";
    usdChangeEl.innerHTML = `دلاری ۳۰ روز: <span class="ltr">${sign}${pctUsd.toFixed(1)}%</span>`;
    usdChangeEl.className = `pill ${pctUsd <= -3 ? "mint" : pctUsd >= 5 ? "coral" : "sky"}`;
  } else {
    usdChangeEl.textContent = "مبنا: دلار آزاد";
    usdChangeEl.className = "pill sky";
  }

  el("min-price").textContent = `${fmtNum(minToman)} ت`;
  el("avg-price").textContent = `${fmtNum(avgToman)} ت`;
  el("max-price").textContent = `${fmtNum(maxToman)} ت`;
  el("updated").textContent = product.updatedAt
    ? new Date(product.updatedAt).toLocaleString("fa-IR", { hour: "2-digit", minute: "2-digit", month: "short", day: "numeric" })
    : "امروز";

  // جمع‌بندی ارزش خرید
  const diffFromAvg = avgToman > 0 ? ((toman - avgToman) / avgToman) * 100 : 0;
  const verdictBox = el("verdict-box");
  if (diffFromAvg <= -6) {
    verdictBox.className = "verdict-box good";
    el("verdict-text").textContent = "✅ فرصت خرید عالی — قیمت فعلی به‌صورت واقعی زیر میانگین ۳۰ روز گذشته است.";
    el("verdict-metric").textContent = `${Math.abs(diffFromAvg).toFixed(1)}٪ ارزان‌تر از میانگین`;
  } else if (diffFromAvg >= 5) {
    verdictBox.className = "verdict-box warn";
    el("verdict-text").textContent = "⏳ قیمت بالاتر از میانگین ماهانه است — پیشنهاد می‌کنیم قیمت هدف پایین‌تر ثبت کنید.";
    el("verdict-metric").textContent = `+${diffFromAvg.toFixed(1)}٪ بالاتر از میانگین`;
  } else {
    verdictBox.className = "verdict-box neutral";
    el("verdict-text").textContent = "⚖️ قیمت در محدوده متعادل ۳۰ روزه قرار دارد.";
    el("verdict-metric").textContent = `اختلاف با میانگین: ${diffFromAvg >= 0 ? "+" : ""}${diffFromAvg.toFixed(1)}٪`;
  }

  const savedWatch = state.watchlist.find((w) => w.id === product.id);
  el("target").value = savedWatch?.targetToman ? fmtNum(savedWatch.targetToman) : "";

  renderChart();

  if (opts.scroll) {
    el("inspector").scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

function renderCatalog() {
  const query = el("catalog-search").value.trim().toLowerCase();
  const sortMode = el("catalog-sort").value;
  const onlyDiscounted = el("only-discounted").checked;

  const categories = ["همه", ...new Set(state.catalog.map((p) => p.category).filter(Boolean))];
  const catBox = el("cat-pills");
  catBox.innerHTML = categories
    .map(
      (c) =>
        `<button type="button" class="chip ${state.activeCategory === c ? "active" : ""}" data-cat="${escapeHtml(c)}">${escapeHtml(c)}</button>`
    )
    .join("");
  catBox.querySelectorAll("button[data-cat]").forEach((b) => {
    b.addEventListener("click", () => {
      state.activeCategory = b.dataset.cat;
      renderCatalog();
    });
  });

  let filtered = state.catalog.filter((p) => {
    if (state.activeCategory !== "همه" && p.category !== state.activeCategory) return false;
    if (onlyDiscounted && !(p.discountPercent > 0)) return false;
    if (query) {
      const hay = `${p.title} ${p.titleEn || ""} ${p.brand || ""} dkp-${p.dkp}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  filtered = filtered.slice().sort((a, b) => {
    if (sortMode === "discount") return (b.discountPercent || 0) - (a.discountPercent || 0);
    if (sortMode === "tracked") return (b.history?.length || 0) - (a.history?.length || 0);
    if (sortMode === "price-asc") return a.price - b.price;
    if (sortMode === "price-desc") return b.price - a.price;
    return 0;
  });

  const usd = currentUsdRate();
  const grid = el("catalog-grid");
  if (!filtered.length) {
    grid.innerHTML = `<div class="watch-empty" style="grid-column:1/-1;">هیچ کالایی با فیلتر فعلی پیدا نشد.</div>`;
    return;
  }

  grid.innerHTML = filtered
    .map((p) => {
      const toman = toToman(p.price);
      const usdVal = usd > 0 ? toman / usd : 0;
      const belowAvg = p.avgPrice && p.price <= p.avgPrice * 0.95;
      return `
        <article class="deal-card" data-id="${escapeHtml(p.id)}">
          <div class="deal-top">
            <img class="deal-thumb" src="${escapeHtml(p.image || "icon.svg")}" alt="${escapeHtml(p.title)}" loading="lazy" />
            <div>
              <div class="badges-row" style="margin-bottom:4px;">
                ${p.discountPercent > 0 ? `<span class="pill mint">${fmtNum(p.discountPercent)}٪ تخفیف</span>` : ""}
                ${p.history?.length > 1 ? `<span class="pill sky">نمودار ۳۰ روزه</span>` : ""}
                ${belowAvg ? `<span class="pill amber">زیر میانگین</span>` : ""}
              </div>
              <h3 class="deal-title">${escapeHtml(p.title)}</h3>
            </div>
          </div>
          <div class="deal-prices">
            <div>
              <div class="deal-toman">${fmtNum(toman)} <small style="font-weight:400;color:var(--text-soft);font-size:11px;">تومان</small></div>
              ${p.discountPercent > 0 && p.rrpPrice > p.price ? `<div class="price-rrp" style="font-size:11.5px;">${fmtNum(toToman(p.rrpPrice))}</div>` : ""}
            </div>
            <div class="deal-usd ltr">${usdVal > 0 ? `$${fmtUsd(usdVal)}` : ""}</div>
          </div>
        </article>
      `;
    })
    .join("");

  grid.querySelectorAll("article[data-id]").forEach((card) => {
    card.addEventListener("click", () => {
      const found = state.catalog.find((item) => item.id === card.dataset.id);
      if (found) inspectProduct(found, { scroll: true });
    });
  });
}

function renderWatchlist() {
  const listEl = el("watchlist-list");
  persistWatchlist();

  if (!state.watchlist.length) {
    listEl.innerHTML = `
      <div class="watch-empty">
        هنوز محصولی در دیده‌بان شما نیست. از کادر بالای صفحه یک محصول را بررسی کرده و قیمت هدف ثبت کنید.
      </div>`;
    return;
  }

  listEl.innerHTML = state.watchlist
    .map((w) => {
      const live = state.catalog.find((c) => c.id === w.id);
      const currentToman = live ? toToman(live.price) : w.lastPriceToman || 0;
      const target = w.targetToman || 0;
      const hit = target > 0 && currentToman > 0 && currentToman <= target;
      const gapPct =
        target > 0 && currentToman > 0 ? (((currentToman - target) / currentToman) * 100).toFixed(1) : null;

      return `
        <div class="watch-item">
          <div style="display:flex;align-items:center;gap:12px;flex:1;min-width:220px;">
            <img src="${escapeHtml(live?.image || w.image || "icon.svg")}" alt="" style="width:46px;height:46px;border-radius:10px;background:#fff;padding:4px;object-fit:contain;" />
            <div>
              <strong style="display:block;font-size:13.5px;">${escapeHtml(live?.title || w.title)}</strong>
              <span style="font-size:12px;color:var(--text-soft);">
                قیمت فعلی: ${currentToman ? `${fmtNum(currentToman)} تومان` : "نامشخص"} ·
                هدف: ${target ? `${fmtNum(target)} تومان` : "تعیین‌نشده"}
              </span>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            ${
              hit
                ? `<span class="pill mint">🎯 هدف محقق شد!</span>`
                : gapPct !== null
                  ? `<span class="pill sky">فاصله تا هدف: ${gapPct}٪</span>`
                  : ""
            }
            <button type="button" class="btn btn-soft btn-sm watch-inspect" data-id="${escapeHtml(w.id)}">مشاهده</button>
            <button type="button" class="btn btn-soft btn-sm watch-remove" data-id="${escapeHtml(w.id)}">حذف</button>
          </div>
        </div>
      `;
    })
    .join("");

  listEl.querySelectorAll(".watch-inspect").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.id;
      const live = state.catalog.find((c) => c.id === id);
      if (live) {
        inspectProduct(live, { scroll: true });
      } else {
        const saved = state.watchlist.find((w) => w.id === id);
        if (saved?.url) {
          el("url").value = saved.url;
          el("price-form").dispatchEvent(new Event("submit"));
        }
      }
    });
  });

  listEl.querySelectorAll(".watch-remove").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.watchlist = state.watchlist.filter((w) => w.id !== btn.dataset.id);
      renderWatchlist();
    });
  });
}

function checkTargetsAndNotify() {
  for (const w of state.watchlist) {
    if (!w.targetToman) continue;
    const live = state.catalog.find((c) => c.id === w.id);
    if (!live) continue;
    const nowToman = toToman(live.price);
    const guardKey = `alerted:${w.id}:${w.targetToman}`;
    if (nowToman <= w.targetToman && !sessionStorage.getItem(guardKey)) {
      sessionStorage.setItem(guardKey, "1");
      if ("Notification" in window && Notification.permission === "granted") {
        try {
          new Notification("🎯 رادار قیمت: هدف محقق شد!", {
            body: `${live.title} به ${fmtNum(nowToman)} تومان رسید.`,
            icon: "icon.svg",
          });
        } catch {}
      }
      showStatus(`🎯 قیمت «${live.title.slice(0, 42)}…» به هدف شما (${fmtNum(nowToman)} تومان) رسید!`, "success");
    }
  }
}

async function fetchJsonSafe(url) {
  const res = await fetch(url, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function detectWorkerAndHydrate() {
  // ۱) بارگذاری فوق‌سریع از فایل محلی و گیت‌هاب
  let loaded = null;
  try {
    loaded = await fetchJsonSafe(`./prices.json?t=${Date.now()}`);
  } catch {}

  let best = loaded;
  try {
    const fresh = await fetchJsonSafe(`${RAW_PRICES_URL}?t=${Date.now()}`);
    const freshCatalog = mergeCatalog(fresh);
    const localCatalog = mergeCatalog(loaded);
    const freshTime = new Date(fresh?.updatedAt || 0).getTime();
    const localTime = new Date(loaded?.updatedAt || 0).getTime();
    if (freshCatalog.length > 0 && (!localCatalog.length || freshTime >= localTime)) {
      best = fresh;
    }
  } catch {}

  if (best) {
    state.snapshot = best;
    state.catalog = mergeCatalog(best);
    renderDashboardKPIs();
    renderQuickChips();
    renderCatalog();
    renderWatchlist();
    checkTargetsAndNotify();

    // انتخاب پیش‌فرض بهترین محصول دارای تاریخچه یا بیشترین تخفیف
    if (!state.activeProduct && state.catalog.length) {
      const qDkp = new URLSearchParams(window.location.search).get("dkp");
      const preferred =
        (qDkp && state.catalog.find((p) => p.dkp === qDkp)) ||
        state.catalog.find((p) => p.history?.length > 1 && p.discountPercent > 0) ||
        state.catalog[0];
      if (preferred) inspectProduct(preferred);
    }
  }

  // ۲) بررسی اتصال زنده به Cloudflare Worker (پشتیبانی از same-origin یا workers.dev)
  const candidates =
    window.location.hostname === "priceradar.startstar.ir"
      ? ["", WORKER_API_URL]
      : [WORKER_API_URL];

  for (const base of candidates) {
    try {
      const health = await fetchJsonSafe(`${base}/api/health`);
      if (health?.ok) {
        state.apiBase = base;
        const badge = el("worker-status");
        badge.textContent = "🟢 سرور API و ربات تلگرام آنلاین";
        badge.className = "pill mint";
        if (health.usdRateToman && state.snapshot) {
          state.snapshot.workerUsdRateToman = health.usdRateToman;
          renderDashboardKPIs();
        }
        try {
          const pk = await fetchJsonSafe(`${base}/api/push/public-key`);
          state.vapidKey = pk?.publicKey || null;
        } catch {}
        return;
      }
    } catch {}
  }

  const badge = el("worker-status");
  badge.textContent = "🟡 حالت استاتیک فعال (به‌روزرسانی ۳۰ دقیقه‌ای)";
  badge.className = "pill sky";
}

async function apiLookup(url, refresh = false) {
  const query = `?url=${encodeURIComponent(url)}${refresh ? "&refresh=1" : ""}`;
  const res = await fetch(`${state.apiBase}/api/price${query}`, {
    headers: { Accept: "application/json" },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "خطا در دریافت اطلاعات از سرور");
  return data;
}

async function pollPendingProduct(url, tries = 0) {
  clearTimeout(state.pollTimer);
  if (tries > 15) {
    showStatus("⏳ ثبت محصول در صف انجام شد؛ تا دقایقی دیگر از کاتالوگ قابل مشاهده خواهد بود.", "success");
    return;
  }
  try {
    const data = await apiLookup(url, false);
    if (data.status === "ready") {
      hideStatus();
      const merged = {
        ...data,
        history: Array.isArray(data.history30d) && data.history30d.length ? data.history30d : [],
      };
      if (!state.catalog.some((p) => p.id === merged.id)) {
        state.catalog.unshift(merged);
        renderCatalog();
        renderDashboardKPIs();
      }
      inspectProduct(merged, { scroll: true });
      return;
    }
    showStatus(`⏳ در حال قیمت‌گیری زنده از دیجی‌کالا… (بررسی ${fmtNum(tries + 1)})`);
    state.pollTimer = setTimeout(() => pollPendingProduct(url, tries + 1), 6000);
  } catch (err) {
    showStatus(`⚠️ ${err.message}`, "error");
  }
}

function publicKeyToBytes(base64) {
  const pad = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

async function syncPushWatch(productId, targetToman) {
  if (!state.pushSubscription) return;
  await fetch(`${state.apiBase}/api/push/watch`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      endpoint: state.pushSubscription.endpoint,
      productId,
      targetPrice: targetToman || null,
    }),
  });
}

async function enableBrowserAlerts() {
  if (!("Notification" in window)) {
    showStatus("مرورگر شما از اعلان‌ها پشتیبانی نمی‌کند؛ از دکمه دستور ربات تلگرام استفاده کنید.", "error");
    return;
  }
  if (Notification.permission === "denied") {
    showStatus("دسترسی اعلان در تنظیمات مرورگر مسدود شده است.", "error");
    return;
  }
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    showStatus("اجازه ارسال اعلان داده نشد.", "error");
    return;
  }

  // ثبت Web Push واقعی فقط اگر VAPID روی سرور تنظیم شده باشد؛ در غیر این صورت اعلان هوشمند مرورگر فعال است
  if ("serviceWorker" in navigator && "PushManager" in window && state.vapidKey) {
    try {
      const reg = await navigator.serviceWorker.register("sw.js");
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: publicKeyToBytes(state.vapidKey),
        });
      }
      await fetch(`${state.apiBase}/api/push/subscribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(sub.toJSON()),
      });
      state.pushSubscription = sub;
      el("notify-btn").textContent = "🔔 Push پس‌زمینه فعال شد";
      showStatus("✅ اعلان واقعی Web Push فعال شد؛ حتی با بسته‌بودن مرورگر هشدار دریافت می‌کنید.", "success");
      if (state.activeProduct) {
        await syncPushWatch(state.activeProduct.id, parseDigits(el("target").value) || null);
      }
      return;
    } catch {}
  }

  el("notify-btn").textContent = "✅ اعلان مرورگر فعال است";
  showStatus("✅ اعلان هوشمند مرورگر فعال شد. با رسیدن قیمت به هدف، هشدار نمایش داده می‌شود.", "success");
}

function downloadCsv(filename, rows) {
  const csv = "\uFEFF" + rows.map((r) => r.map((c) => `"${String(c ?? "").replaceAll('"', '""')}"`).join(",")).join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

function updateSimulator() {
  const oldT = Number(el("sim-old-toman").value);
  const newT = Number(el("sim-new-toman").value);
  const usdMove = Number(el("sim-usd-move").value);

  el("sim-old-toman-val").textContent = fmtNum(oldT);
  el("sim-new-toman-val").textContent = fmtNum(newT);
  el("sim-usd-move-val").textContent = `${usdMove >= 0 ? "+" : ""}${usdMove}%`;

  const nomPct = ((newT - oldT) / oldT) * 100;
  const usdFactor = 1 + usdMove / 100;
  const realPct = usdFactor > 0 ? (((newT / usdFactor) - oldT) / oldT) * 100 : nomPct;

  el("sim-nom-pct").textContent = `${nomPct >= 0 ? "+" : ""}${nomPct.toFixed(1)}%`;
  el("sim-real-pct").textContent = `${realPct >= 0 ? "+" : ""}${realPct.toFixed(1)}%`;

  const verdict = el("sim-verdict");
  const explain = el("sim-explain");
  if (realPct <= -3) {
    verdict.style.color = "var(--mint)";
    verdict.textContent = `ارزش دلاری کالا ${Math.abs(realPct).toFixed(1)}٪ کاهش یافته (ارزان واقعی)`;
    explain.textContent = "قیمت تومانی کمتر از تورم دلار رشد کرده یا افت داشته است؛ خرید در این نقطه به‌صرفه‌تر از قبل است.";
  } else if (realPct >= 4) {
    verdict.style.color = "var(--coral)";
    verdict.textContent = `حباب قیمتی: ارزش دلاری +${realPct.toFixed(1)}٪ گران‌تر شده است`;
    explain.textContent = "بیشتر از رشد نرخ ارز افزایش قیمت داشته‌ایم؛ توصیه می‌شود تا اصلاح قیمت صبر کنید یا قیمت هدف ثبت کنید.";
  } else {
    verdict.style.color = "var(--accent)";
    verdict.textContent = "قیمت هم‌پای نرخ دلار حرکت کرده (خنثی)";
    explain.textContent = "تغییر محسوسی در ارزش ذاتی کالا رخ نداده و قیمت متعادل است.";
  }
}

function bindEvents() {
  el("price-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    clearTimeout(state.pollTimer);
    const parsed = normalizeInputUrl(el("url").value);
    if (!parsed) {
      showStatus("لطفاً لینک معتبر دیجی‌کالا یا شناسه عددی dkp-... وارد کنید.", "error");
      return;
    }

    const id = `digikala:${parsed.dkp}`;
    const cached = state.catalog.find((p) => p.id === id);
    if (cached) {
      hideStatus();
      inspectProduct(cached, { scroll: true });
      return;
    }

    showStatus("🔎 در حال استعلام زنده و ثبت در صف رادار قیمت…");
    try {
      const data = await apiLookup(parsed.url, true);
      if (data.status === "ready") {
        hideStatus();
        const item = {
          ...data,
          history: Array.isArray(data.history30d) && data.history30d.length ? data.history30d : [],
        };
        state.catalog.unshift(item);
        renderCatalog();
        renderDashboardKPIs();
        inspectProduct(item, { scroll: true });
      } else {
        showStatus("⏳ محصول به صف قیمت‌گیری اضافه شد. نتیجه معمولاً کمتر از یک دقیقه آماده می‌شود…");
        state.pollTimer = setTimeout(() => pollPendingProduct(parsed.url, 0), 6000);
      }
    } catch (err) {
      showStatus(`⚠️ ${err.message}`, "error");
    }
  });

  document.querySelectorAll(".chart-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".chart-tab").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.chartMode = btn.dataset.mode;
      renderChart();
    });
  });

  document.querySelectorAll(".preset-target").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!state.activeProduct) return;
      const pct = Number(btn.dataset.pct || 0.9);
      const suggested = Math.round(toToman(state.activeProduct.price) * pct);
      el("target").value = fmtNum(suggested);
    });
  });

  el("save-target").addEventListener("click", async () => {
    const p = state.activeProduct;
    if (!p) return;
    const targetToman = parseDigits(el("target").value);
    if (!targetToman) {
      state.watchlist = state.watchlist.filter((w) => w.id !== p.id);
      renderWatchlist();
      showStatus("محصول از دیده‌بان شخصی حذف شد.", "success");
      return;
    }

    const entry = {
      id: p.id,
      dkp: p.dkp,
      title: p.title,
      url: p.url,
      image: p.image,
      lastPriceToman: toToman(p.price),
      targetToman,
      updatedAt: new Date().toISOString(),
    };
    const idx = state.watchlist.findIndex((w) => w.id === p.id);
    if (idx >= 0) state.watchlist[idx] = entry;
    else state.watchlist.unshift(entry);
    renderWatchlist();
    syncPushWatch(p.id, targetToman).catch(() => {});

    if ("Notification" in window && Notification.permission === "default") {
      Notification.requestPermission().catch(() => {});
    }
    showStatus(`🎯 قیمت هدف ${fmtNum(targetToman)} تومان برای این کالا در دیده‌بان ثبت شد.`, "success");
    checkTargetsAndNotify();
  });

  el("notify-btn").addEventListener("click", enableBrowserAlerts);

  el("copy-tg-btn").addEventListener("click", async () => {
    const p = state.activeProduct;
    if (!p) return;
    const targetVal = parseDigits(el("target").value) || Math.round(toToman(p.price) * 0.9);
    const cmd = `/target ${p.dkp} ${targetVal}`;
    try {
      await navigator.clipboard.writeText(cmd);
      showStatus(`✅ دستور «${cmd}» کپی شد؛ آن را برای ربات تلگرام رادار قیمت بفرستید.`, "success");
    } catch {
      showStatus(`دستور ربات تلگرام: ${cmd}`, "success");
    }
  });

  el("export-single-csv").addEventListener("click", () => {
    const p = state.activeProduct;
    if (!p) return;
    const usdMap = getUsdHistoryMap();
    const fallbackUsd = currentUsdRate();
    const rows = [["تاریخ شمسی", "قیمت فروش (تومان)", "قیمت بدون تخفیف (تومان)", "نرخ دلار روز (تومان)", "ارزش دلاری ($)"]];
    const hist = p.history?.length ? p.history : [{ t: "امروز", p: p.price, rrp: p.rrpPrice || p.price }];
    for (const pt of hist) {
      const t = toToman(pt.p);
      const rrp = toToman(pt.rrp || pt.p);
      const u = findUsdForShamsiDate(pt.t, usdMap, fallbackUsd);
      rows.push([pt.t, t, rrp, u || "", u > 0 ? (t / u).toFixed(2) : ""]);
    }
    downloadCsv(`price-radar-dkp-${p.dkp}.csv`, rows);
  });

  el("export-catalog-csv").addEventListener("click", () => {
    const usd = currentUsdRate();
    const rows = [["شناسه", "عنوان", "دسته", "برند", "قیمت (تومان)", "قیمت خط‌خورده (تومان)", "تخفیف٪", "ارزش دلاری ($)", "لینک"]];
    for (const p of state.catalog) {
      const t = toToman(p.price);
      rows.push([
        `dkp-${p.dkp}`,
        p.title,
        p.category || "",
        p.brand || "",
        t,
        toToman(p.rrpPrice || p.price),
        p.discountPercent || 0,
        usd > 0 ? (t / usd).toFixed(2) : "",
        p.url,
      ]);
    }
    downloadCsv("price-radar-catalog.csv", rows);
  });

  el("catalog-search").addEventListener("input", renderCatalog);
  el("catalog-sort").addEventListener("change", renderCatalog);
  el("only-discounted").addEventListener("change", renderCatalog);

  ["sim-old-toman", "sim-new-toman", "sim-usd-move"].forEach((id) => {
    el(id).addEventListener("input", updateSimulator);
  });
}

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}

bindEvents();
updateSimulator();
detectWorkerAndHydrate();
