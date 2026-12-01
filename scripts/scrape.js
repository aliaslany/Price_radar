// اسکریپت اسکرپر رادار قیمت (اجرا روی GitHub Actions و لوکال)
// - جلسه و کوکی دیجی‌کالا را روی www.digikala.com گرم می‌کند و از اندپوینت جدید /product/v1/products/{id}/ و نمودار /v1/product/{id}/price-chart/ می‌خواند.
// - نرخ لحظه‌ای و تاریخچه دلاری آزاد را از نوبیتکس و TGJU بدون نیاز به API Key دریافت می‌کند.
// - در صورت خطای شبکه یک محصول، آخرین داده سالم قبلی را به‌صورت stale حفظ می‌کند.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");
const { promisify } = require("util");

const execFileAsync = promisify(execFile);

const ROOT = path.join(__dirname, "..");
const WATCHLIST_PATH = path.join(ROOT, "watchlist.json");
const OUTPUT_PATH = path.join(ROOT, "prices.json");
const DOCS_OUTPUT_PATH = path.join(ROOT, "docs", "prices.json");
const COOKIE_JAR = path.join(os.tmpdir(), `price-radar-dk-${process.pid}.txt`);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const COMMON_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept: "application/json, text/plain, */*",
  "Accept-Language": "fa-IR,fa;q=0.9,en-US;q=0.8",
  Origin: "https://www.digikala.com",
  Referer: "https://www.digikala.com/",
};

function extractProductId(url) {
  return String(url || "").match(/dkp-(\d+)/i)?.[1] ?? null;
}

class CookieSession {
  constructor() {
    this.cookies = new Map();
    this.useCurl = true;
  }

  storeSetCookies(headers) {
    const raw = typeof headers.getSetCookie === "function" ? headers.getSetCookie() : [];
    for (const line of raw) {
      const part = line.split(";")[0];
      const eq = part.indexOf("=");
      if (eq > 0) this.cookies.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim());
    }
  }

  cookieHeader() {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
  }

  async curlFetch(url, timeoutMs = 15000) {
    const args = [
      "-sS",
      "-L",
      "--max-redirs",
      "6",
      "--max-time",
      String(Math.ceil(timeoutMs / 1000)),
      "-b",
      COOKIE_JAR,
      "-c",
      COOKIE_JAR,
      "-w",
      "\n__HTTP_CODE__:%{http_code}",
    ];
    for (const [k, v] of Object.entries(COMMON_HEADERS)) {
      args.push("-H", `${k}: ${v}`);
    }
    args.push(url);
    const { stdout } = await execFileAsync("curl", args, { maxBuffer: 15 * 1024 * 1024 });
    const marker = stdout.lastIndexOf("\n__HTTP_CODE__:");
    if (marker === -1) throw new Error("curl parse error");
    const status = Number(stdout.slice(marker + "\n__HTTP_CODE__:".length).trim());
    const body = stdout.slice(0, marker);
    return { status, body };
  }

  async nodeFetch(url, timeoutMs = 15000) {
    let current = url;
    for (let hop = 0; hop < 6; hop++) {
      const hdrs = { ...COMMON_HEADERS };
      const c = this.cookieHeader();
      if (c) hdrs.Cookie = c;
      const res = await fetch(current, {
        headers: hdrs,
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
      });
      this.storeSetCookies(res.headers);
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc) throw new Error(`Redirect ${res.status} without location`);
        current = new URL(loc, current).toString();
        continue;
      }
      const body = await res.text();
      return { status: res.status, body };
    }
    throw new Error("Redirect loop");
  }

  async getText(url, timeoutMs = 15000) {
    let lastErr;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        if (this.useCurl) {
          try {
            const out = await this.curlFetch(url, timeoutMs);
            if (out.status >= 200 && out.status < 300) return out.body;
            throw new Error(`HTTP ${out.status}`);
          } catch (err) {
            if (err.code === "ENOENT") {
              this.useCurl = false;
            } else if (attempt === 1) {
              lastErr = err;
            } else {
              throw err;
            }
          }
        }
        const out = await this.nodeFetch(url, timeoutMs);
        if (out.status >= 200 && out.status < 300) return out.body;
        throw new Error(`HTTP ${out.status}`);
      } catch (err) {
        lastErr = err;
        if (attempt < 2) await sleep(1200);
      }
    }
    throw lastErr;
  }

  async getJson(url, timeoutMs = 15000) {
    const txt = await this.getText(url, timeoutMs);
    return JSON.parse(txt);
  }
}

function normalizeProduct(p, fallbackEntry = {}) {
  const idNum = String(p.id || fallbackEntry.dkp || extractProductId(fallbackEntry.url) || "");
  const variants = Array.isArray(p.variants) ? p.variants : [];
  const variant =
    p.default_variant ??
    variants.find((v) => typeof v?.price?.selling_price === "number" && v.price.selling_price > 0) ??
    variants[0];

  const price = variant?.price?.selling_price;
  if (typeof price !== "number" || price <= 0) return null;

  const rrpPrice =
    typeof variant?.price?.rrp_price === "number" && variant.price.rrp_price >= price
      ? variant.price.rrp_price
      : price;

  const discountPercent =
    typeof variant?.price?.discount_percent === "number"
      ? Math.round(variant.price.discount_percent)
      : rrpPrice > price
        ? Math.round(((rrpPrice - price) / rrpPrice) * 100)
        : 0;

  const available =
    p.status !== "out_of_stock" && variant?.stock?.status !== "out_of_stock";

  const rating =
    p.rating && typeof p.rating.rate === "number" && p.rating.count > 0
      ? { rate: Number((p.rating.rate / 20).toFixed(1)), count: p.rating.count }
      : null;

  return {
    id: fallbackEntry.id || `digikala:${idNum}`,
    dkp: idNum,
    url: fallbackEntry.url || `https://www.digikala.com/product/dkp-${idNum}/`,
    title: p.title_fa || p.title_en || fallbackEntry.title || `dkp-${idNum}`,
    titleEn: p.title_en || "",
    brand: p.brand?.title_fa || p.data_layer?.brand || "",
    category: p.category?.title_fa || p.data_layer?.item_category2 || "",
    image: p.images?.main?.url?.[0] || "",
    price,
    rrpPrice,
    discountPercent,
    currency: "IRR",
    available,
    seller: variant?.seller?.title || "",
    warranty: variant?.warranty?.title_fa || "",
    badge: variant?.price?.badge?.title || "",
    isIncredible: Boolean(variant?.price?.is_incredible),
    rating,
    source: "digikala",
    error: null,
  };
}

async function fetchProductHistory(session, productId, currentPrice, currentRrp) {
  try {
    const data = await session.getJson(
      `https://api.digikala.com/v1/product/${productId}/price-chart/`,
      12000
    );
    const chart = data?.data?.price_chart?.[0]?.history;
    if (!Array.isArray(chart)) return [];

    const points = chart
      .filter((item) => typeof item?.selling_price === "number" && item.selling_price > 0 && item.day)
      .slice(-30)
      .map((item) => ({
        t: String(item.day),
        p: item.selling_price,
        rrp: typeof item.rrp_price === "number" ? item.rrp_price : item.selling_price,
      }));

    if (currentPrice > 0) {
      const last = points[points.length - 1];
      if (!last) {
        points.push({ t: "امروز", p: currentPrice, rrp: currentRrp || currentPrice });
      } else if (last.p !== currentPrice) {
        points.push({ t: "اکنون", p: currentPrice, rrp: currentRrp || currentPrice });
      }
    }
    return points;
  } catch {
    return [];
  }
}

async function scrapeWatchlistEntry(session, entry, prevMap) {
  const productId = extractProductId(entry.url) || String(entry.id || "").replace(/^digikala:/, "");
  if (!productId || !/^\d+$/.test(productId)) {
    return { ...entry, error: "شناسه محصول از لینک پیدا نشد" };
  }

  const endpoints = [
    `https://api.digikala.com/product/v1/products/${productId}/`,
    `https://api.digikala.com/v2/product/${productId}/`,
  ];

  let lastError;
  for (const endpoint of endpoints) {
    try {
      const data = await session.getJson(endpoint, 15000);
      const rawProduct = data?.data?.product ?? data?.product;
      if (!rawProduct) throw new Error("ساختار محصول در پاسخ یافت نشد");

      const parsed = normalizeProduct(rawProduct, { ...entry, dkp: productId });
      if (!parsed) throw new Error("قیمت محصول یافت نشد");

      const history = await fetchProductHistory(session, productId, parsed.price, parsed.rrpPrice);
      const histPrices = history.map((h) => h.p);
      const allPrices = histPrices.length ? histPrices : [parsed.price];
      const minPrice = Math.min(...allPrices, parsed.price);
      const maxPrice = Math.max(...allPrices, parsed.price);
      const avgPrice = Math.round(allPrices.reduce((a, b) => a + b, 0) / allPrices.length);

      return {
        ...parsed,
        minPrice,
        maxPrice,
        avgPrice,
        history,
        stale: false,
      };
    } catch (err) {
      lastError = err;
    }
  }

  const prev = prevMap.get(entry.id);
  if (prev && typeof prev.price === "number" && prev.price > 0) {
    return {
      ...prev,
      stale: true,
      error: `stale fallback (${lastError?.message || "fetch error"})`,
    };
  }
  return { ...entry, error: `fetch failed: ${lastError?.message || "unknown error"}` };
}

async function fetchUsdContext(session, existingUsd) {
  let usdToman = null;
  let usdBestSellToman = null;
  let source = "";
  const history = [];

  try {
    const nb = await session.getJson(
      "https://apiv2.nobitex.ir/market/stats?srcCurrency=usdt&dstCurrency=rls",
      10000
    );
    const s = nb?.stats?.["usdt-rls"];
    const mark = Number(s?.mark || s?.latest);
    const sell = Number(s?.bestSell || mark);
    if (mark > 10000) {
      usdToman = Math.round(mark / 10);
      usdBestSellToman = Math.round(sell / 10);
      source = "nobitex";
    }
  } catch (err) {
    console.log("nobitex usd failed:", err.message);
  }

  try {
    const tg = await session.getJson(
      "https://api.tgju.org/v1/market/indicator/summary-table-data/price_dollar_rl",
      12000
    );
    const rows = Array.isArray(tg?.data) ? tg.data : [];
    for (const row of rows.slice(0, 40).reverse()) {
      const closeRial = Number(String(row?.[3] || row?.[0] || "").replace(/[^0-9]/g, ""));
      const shamsi = String(row?.[7] || "").trim();
      if (closeRial > 10000 && shamsi) {
        history.push({ date: shamsi, rateToman: Math.round(closeRial / 10) });
      }
    }
    if (!usdToman && history.length) {
      usdToman = history[history.length - 1].rateToman;
      usdBestSellToman = usdToman;
      source = "tgju";
    } else if (source === "nobitex" && history.length) {
      source = "nobitex+tgju";
    }
  } catch (err) {
    console.log("tgju usd history failed:", err.message);
  }

  if (!usdToman && existingUsd?.usdToman) return existingUsd;
  return {
    usdToman: usdToman || 0,
    usdBestSellToman: usdBestSellToman || usdToman || 0,
    source: source || existingUsd?.source || "unavailable",
    updatedAt: new Date().toISOString(),
    history: history.length ? history : existingUsd?.history || [],
  };
}

async function fetchTrendingProducts(session, watchedIds) {
  try {
    const data = await session.getJson("https://api.digikala.com/v1/best-selling/", 15000);
    const rawList = data?.data?.products;
    if (!Array.isArray(rawList)) return [];

    const normalized = [];
    const seen = new Set(watchedIds);
    const categoryBuckets = new Map();

    for (const raw of rawList) {
      const p = normalizeProduct(raw);
      if (!p || !p.available || seen.has(p.id)) continue;
      seen.add(p.id);
      const cat = p.category || "سایر";
      const list = categoryBuckets.get(cat) || [];
      list.push(p);
      categoryBuckets.set(cat, list);
    }

    // انتخاب متوازن از دسته‌بندی‌های مختلف برای نمایش متنوع‌تر در رصدخانه بازار
    let picked = 0;
    while (picked < 16) {
      let addedInRound = false;
      for (const [, items] of categoryBuckets) {
        if (items.length && picked < 16) {
          normalized.push(items.shift());
          picked++;
          addedInRound = true;
        }
      }
      if (!addedInRound) break;
    }

    // اولویت‌دهی ملایم به تخفیف‌های بالاتر برای جذابیت صفحه اول
    normalized.sort((a, b) => (b.discountPercent || 0) - (a.discountPercent || 0));
    return normalized;
  } catch (err) {
    console.log("trending fetch skipped:", err.message);
    return [];
  }
}

async function main() {
  const watchlist = JSON.parse(fs.readFileSync(WATCHLIST_PATH, "utf-8"));
  let existing = null;
  try {
    existing = JSON.parse(fs.readFileSync(OUTPUT_PATH, "utf-8"));
  } catch {}

  const prevMap = new Map(
    Array.isArray(existing?.products) ? existing.products.map((p) => [p.id, p]) : []
  );

  const session = new CookieSession();
  try {
    await session.getText("https://www.digikala.com/", 12000);
    console.log("digikala session warmed");
  } catch (err) {
    console.log("session warmup note:", err.message);
  }

  const usdRate = await fetchUsdContext(session, existing?.usdRate);
  console.log("usdRate:", usdRate.usdToman, usdRate.source, "history:", usdRate.history?.length || 0);

  const products = [];
  for (const entry of watchlist) {
    const result = await scrapeWatchlistEntry(session, entry, prevMap);
    products.push(result);
    console.log(
      result.error && result.stale !== true
        ? `FAILED ${entry.id}: ${result.error}`
        : `OK ${entry.id}: ${result.price} (${result.history?.length || 0} pts${result.stale ? ", stale" : ""})`
    );
    await sleep(600);
  }

  const trending = await fetchTrendingProducts(
    session,
    products.map((p) => p.id)
  );
  console.log("trending picked:", trending.length);

  const output = {
    updatedAt: new Date().toISOString(),
    usdRate,
    products,
    trending: trending.length ? trending : existing?.trending || [],
  };

  const jsonStr = JSON.stringify(output, null, 2);
  fs.writeFileSync(OUTPUT_PATH, jsonStr);
  if (fs.existsSync(path.dirname(DOCS_OUTPUT_PATH))) {
    fs.writeFileSync(DOCS_OUTPUT_PATH, jsonStr);
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => {
    try {
      if (fs.existsSync(COOKIE_JAR)) fs.unlinkSync(COOKIE_JAR);
    } catch {}
  });
