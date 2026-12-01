import type { Env } from "./types";
import {
  upsertProduct,
  insertPrice,
  insertUsdRate,
  getLatestUsdRateWithAge,
  getPriceHistory,
  getWatchersForProduct,
  getWebWatchersForProduct,
  updateLastNotifiedPrice,
  removePushSubscription,
} from "./db";
import { comparePrices, toToman } from "./calc";
import { fetchUsdIrrRate } from "./rate";
import { fetchLatestPrices } from "./github";
import { sendMessage } from "./telegram";
import { hasVapidConfig, sendWebPush } from "./push";

const USD_RATE_MIN_INTERVAL_SECONDS = 3 * 60 * 60; // هر ۳ ساعت یا در نبود رکورد

export async function runScheduledCheck(env: Env) {
  // ۱) نرخ دلار آزاد (navasan یا fallback رایگان نوبیتکس)
  const cached = await getLatestUsdRateWithAge(env);
  let usdForCompare: number | null = cached?.rate ?? null;
  let newUsdRate: number | null = cached?.rate ?? null;

  const shouldRefreshUsd = !cached || cached.ageSeconds >= USD_RATE_MIN_INTERVAL_SECONDS;
  if (shouldRefreshUsd) {
    try {
      const fresh = await fetchUsdIrrRate(env.USD_RATE_API_KEY);
      await insertUsdRate(env, fresh);
      newUsdRate = fresh;
    } catch (err) {
      console.log("usd rate fetch failed:", err);
    }
  }

  // ۲) خواندن آخرین نتایج prices.json از گیت‌هاب
  let data;
  try {
    data = await fetchLatestPrices(env);
  } catch (err) {
    console.log("fetch prices.json failed:", err);
    return;
  }

  const pushReady = hasVapidConfig(env);

  for (const product of data.products) {
    if (product.error || typeof product.price !== "number" || product.price <= 0) {
      console.log(`skip ${product.id}: ${product.error}`);
      continue;
    }

    const history = await getPriceHistory(env, product.id, 1);
    const oldPrice = history[0]?.price ?? null;

    await upsertProduct(env, {
      id: product.id,
      title: product.title,
      url: product.url,
      price: product.price,
      available: product.available ?? true,
      currency: "IRR",
      source: product.source ?? "digikala",
    });

    // فقط در صورت تغییر قیمت یا اولین ثبت، سطر جدید تاریخچه بنویس تا D1 تمیز بماند
    if (oldPrice === null || oldPrice !== product.price) {
      await insertPrice(env, product.id, product.price, product.available ?? true);
    }

    if (oldPrice === null) continue;

    const comparison = comparePrices(oldPrice, product.price, usdForCompare, newUsdRate);
    const priceToman = toToman(product.price);

    // ۳) اطلاع‌رسانی تلگرام
    const watchers = await getWatchersForProduct(env, product.id);
    for (const w of watchers) {
      const hitTarget = w.target_price != null && priceToman <= w.target_price;
      if (!comparison.isDrop && !hitTarget) continue;

      let msg = `📉 *${product.title}*\n\nقیمت جدید: ${priceToman.toLocaleString("fa-IR")} تومان (${comparison.rialChangePercent.toFixed(1)}٪)`;

      if (comparison.usdNew != null) {
        msg += `\n💵 ارزش دلاری: $${comparison.usdNew.toFixed(2)}`;
      }
      if (comparison.realChangePercent != null) {
        msg += `\n📊 تغییر واقعی (مستقل از دلار): ${comparison.realChangePercent.toFixed(1)}٪`;
      }
      if (hitTarget) {
        msg += `\n\n🎯 به قیمت هدف شما رسید!`;
      } else if (comparison.isBigDrop) {
        msg += `\n\n🔥 افت شدید قیمت!`;
      }

      await sendMessage(env, w.chat_id, msg);
    }

    // ۴) اطلاع‌رسانی Web Push (در صورت تنظیم کلیدهای VAPID)
    if (pushReady) {
      const webWatchers = await getWebWatchersForProduct(env, product.id);
      for (const ww of webWatchers) {
        const hitTarget = ww.target_price != null && priceToman <= ww.target_price;
        const shouldNotify =
          (hitTarget || comparison.isBigDrop || comparison.isDrop) &&
          ww.last_notified_price !== product.price;
        if (!shouldNotify) continue;

        try {
          const delivered = await sendWebPush(
            env,
            { endpoint: ww.endpoint, keys: { p256dh: ww.p256dh, auth: ww.auth } },
            hitTarget ? "🎯 قیمت به هدف رسید!" : "📉 کاهش قیمت جدید",
            `${product.title} — ${priceToman.toLocaleString("fa-IR")} تومان`,
            product.url
          );
          if (delivered) {
            await updateLastNotifiedPrice(env, ww.endpoint, product.id, product.price);
          } else {
            await removePushSubscription(env, ww.endpoint);
          }
        } catch (err) {
          console.log("web push failed:", err);
        }
      }
    }
  }
}
