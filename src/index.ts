import type { Env, ScrapedProduct } from "./types";
import { handleUpdate } from "./telegram";
import { runScheduledCheck } from "./cron";
import { addUrlToWatchlist, fetchLatestPrices, triggerScrapeWorkflow } from "./github";
import {
  getLatestUsdRate,
  getPriceHistory,
  savePushSubscription,
  removePushSubscription,
  addWebWatch,
} from "./db";
import { isPushServiceEndpoint } from "./push";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept",
};

function json(data: unknown, status = 200, cacheSeconds = 0) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...(cacheSeconds > 0 ? { "Cache-Control": `public, max-age=${cacheSeconds}` } : {}),
      ...cors,
    },
  });
}

function extractDigikalaId(value: string): string | null {
  const dkp = value.match(/dkp-(\d+)/i)?.[1];
  if (dkp) return dkp;
  const numeric = value.trim().match(/^(\d{4,12})$/)?.[1];
  return numeric ?? null;
}

function normalizeDigikalaUrl(rawInput: string): { productId: string; url: string } | null {
  const trimmed = rawInput.trim();
  if (/^\d{4,12}$/.test(trimmed) || /^dkp-\d+$/i.test(trimmed)) {
    const id = extractDigikalaId(trimmed)!;
    return { productId: id, url: `https://www.digikala.com/product/dkp-${id}/` };
  }
  if (!/^https?:\/\/(www\.)?digikala\.com\//i.test(trimmed)) {
    return null;
  }
  const id = extractDigikalaId(trimmed);
  if (!id) return null;
  return { productId: id, url: trimmed };
}

async function handleWebPrice(request: Request, env: Env) {
  const u = new URL(request.url);
  const rawInput = u.searchParams.get("url")?.trim() ?? "";
  const refresh = u.searchParams.get("refresh") === "1";

  if (!rawInput) return json({ error: "پارامتر url یا کد dkp الزامی است" }, 400);

  const parsed = normalizeDigikalaUrl(rawInput);
  if (!parsed) {
    return json({ error: "لینک معتبر دیجی‌کالا یا کد dkp-... وارد کنید" }, 400);
  }

  const { productId, url: productUrl } = parsed;
  const id = `digikala:${productId}`;
  const [data, usdRate] = await Promise.all([
    fetchLatestPrices(env),
    getLatestUsdRate(env).catch(() => null),
  ]);

  const product =
    data.products.find((p) => p.id === id) ??
    (data.trending?.find((t) => t.id === id) as (Partial<ScrapedProduct> & { id: string; url: string; title: string; error?: string | null }) | undefined);

  if (product?.price != null && !product.error) {
    let dbHistory: { price: number; timestamp: number }[] = [];
    try {
      dbHistory = await getPriceHistory(env, id, 60);
    } catch (_) {}

    const snapshotHistory = Array.isArray(product.history) ? product.history : [];
    const prices = [
      product.price,
      ...dbHistory.map((x) => x.price),
      ...snapshotHistory.map((x) => x.p),
    ].filter((n) => typeof n === "number" && n > 0);

    return json({
      status: "ready",
      id,
      dkp: productId,
      url: product.url || productUrl,
      title: product.title,
      titleEn: product.titleEn ?? "",
      brand: product.brand ?? "",
      category: product.category ?? "",
      image: product.image ?? "",
      price: product.price,
      rrpPrice: product.rrpPrice ?? product.price,
      discountPercent: product.discountPercent ?? 0,
      available: product.available ?? true,
      seller: product.seller ?? "",
      warranty: product.warranty ?? "",
      badge: product.badge ?? "",
      rating: product.rating ?? null,
      source: product.source ?? "digikala",
      updatedAt: data.updatedAt,
      usdRate: data.usdRate?.usdToman ?? usdRate,
      usdHistory: data.usdRate?.history ?? [],
      minPrice: product.minPrice ?? Math.min(...prices),
      maxPrice: product.maxPrice ?? Math.max(...prices),
      avgPrice: product.avgPrice ?? Math.round(prices.reduce((a, b) => a + b, 0) / prices.length),
      history: dbHistory,
      history30d: snapshotHistory,
    });
  }

  if (refresh) {
    const added = await addUrlToWatchlist(env, id, productUrl, "");
    if (added || product?.error || !product) {
      await triggerScrapeWorkflow(env);
    }
  }

  return json({
    status: "pending",
    id,
    dkp: productId,
    message: "محصول به صف قیمت‌گیری زنده اضافه شد؛ معمولاً کمتر از یک دقیقه آماده می‌شود.",
  });
}

async function handleCatalog(env: Env) {
  const [data, dbUsd] = await Promise.all([
    fetchLatestPrices(env),
    getLatestUsdRate(env).catch(() => null),
  ]);
  return json(
    {
      ...data,
      workerUsdRateToman: dbUsd ?? data.usdRate?.usdToman ?? null,
    },
    200,
    60
  );
}

interface SubscribeBody {
  endpoint?: string;
  keys?: { p256dh?: string; auth?: string };
}

interface WatchBody {
  endpoint?: string;
  productId?: string;
  targetPrice?: number | string | null;
}

interface UnsubscribeBody {
  endpoint?: string;
}

async function subscribe(request: Request, env: Env) {
  const sub = await request.json<SubscribeBody>();
  if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) {
    return json({ error: "Push subscription نامعتبر است" }, 400);
  }
  if (!isPushServiceEndpoint(sub.endpoint)) {
    return json({ error: "آدرس سرویس Push معتبر نیست" }, 400);
  }
  await savePushSubscription(env, {
    endpoint: sub.endpoint,
    keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth },
  });
  return json({ ok: true });
}

async function watch(request: Request, env: Env) {
  const b = await request.json<WatchBody>();
  if (!b?.endpoint || !b?.productId) {
    return json({ error: "endpoint و productId الزامی است" }, 400);
  }
  const target = b.targetPrice == null || b.targetPrice === "" ? null : Number(b.targetPrice);
  if (target !== null && (!Number.isFinite(target) || target < 0)) {
    return json({ error: "قیمت هدف نامعتبر است" }, 400);
  }
  await addWebWatch(env, b.endpoint, b.productId, target);
  return json({ ok: true });
}

async function unsubscribe(request: Request, env: Env) {
  const b = await request.json<UnsubscribeBody>();
  if (!b?.endpoint) return json({ error: "endpoint الزامی است" }, 400);
  await removePushSubscription(env, b.endpoint);
  return json({ ok: true });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const u = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { headers: cors });

    try {
      if (u.pathname === "/webhook" && request.method === "POST") {
        await handleUpdate(env, await request.json());
        return new Response("ok");
      }
      if ((u.pathname === "/health" || u.pathname === "/api/health") && request.method === "GET") {
        const usdRate = await getLatestUsdRate(env).catch(() => null);
        return json({ ok: true, service: "price-radar", usdRateToman: usdRate });
      }
      if (u.pathname === "/api/catalog" && request.method === "GET") {
        return handleCatalog(env);
      }
      if (u.pathname === "/api/price" && request.method === "GET") {
        return handleWebPrice(request, env);
      }
      if (u.pathname === "/api/push/subscribe" && request.method === "POST") {
        return subscribe(request, env);
      }
      if (u.pathname === "/api/push/watch" && request.method === "POST") {
        return watch(request, env);
      }
      if (u.pathname === "/api/push/unsubscribe" && request.method === "POST") {
        return unsubscribe(request, env);
      }
      if (u.pathname === "/api/push/public-key" && request.method === "GET") {
        return json({ publicKey: env.VAPID_PUBLIC_KEY ?? null });
      }
      if (u.pathname === "/") {
        return Response.redirect("https://priceradar.startstar.ir/", 302);
      }
      return json({ error: "not found" }, 404);
    } catch (err: any) {
      return json({ error: err?.message ?? "خطای داخلی" }, 500);
    }
  },

  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runScheduledCheck(env));
  },
};
