import type { Env } from "./types";
import { addWatch, getLatestUsdRate } from "./db";
import { toToman } from "./calc";
import { addUrlToWatchlist, fetchLatestPrices, triggerScrapeWorkflow } from "./github";

function extractDigikalaId(url: string): string | null {
  const match = url.match(/dkp-(\d+)/i);
  return match ? match[1] : null;
}

export async function sendMessage(env: Env, chatId: number, text: string) {
  await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, parse_mode: "Markdown" }),
  });
}

function fmt(n: number) {
  return Math.round(n).toLocaleString("fa-IR");
}

export async function handleUpdate(env: Env, update: any) {
  const message = update?.message;
  if (!message) return;

  const chatId: number = message.chat.id;
  const text: string = (message.text ?? "").trim();

  if (text === "/start") {
    await sendMessage(
      env,
      chatId,
      "🔍 *رادار قیمت | Price Radar*\n\n" +
        "لینک یا شناسه `dkp-...` محصول دیجی‌کالا را بفرست تا قیمت تومانی، ارزش دلاری و افت قیمت آن را رصد کنم.\n\n" +
        "دستورها:\n" +
        "• `/target <شناسه> <قیمت به تومان>` — ثبت هشدار قیمت هدف\n" +
        "• `/rate` — مشاهده نرخ لحظه‌ای دلار مبنا\n" +
        "• نسخه وب: https://priceradar.startstar.ir/"
    );
    return;
  }

  if (text === "/rate") {
    const usd = await getLatestUsdRate(env);
    await sendMessage(
      env,
      chatId,
      usd
        ? `💵 نرخ فعلی دلار مبنای رادار قیمت: *${fmt(usd)} تومان*`
        : "نرخ دلار هنوز در دیتابیس ثبت نشده است."
    );
    return;
  }

  if (text.startsWith("/target")) {
    const parts = text.split(/\s+/);
    const shortId = parts[1]?.replace(/^dkp-/i, "");
    const target = Number(String(parts[2] ?? "").replace(/[^0-9]/g, ""));
    if (!shortId || !/^\d+$/.test(shortId) || !target || !Number.isFinite(target)) {
      await sendMessage(env, chatId, "فرمت درست: `/target 646752 800000` (قیمت به تومان)");
      return;
    }
    await addWatch(env, chatId, `digikala:${shortId}`, target);
    await sendMessage(
      env,
      chatId,
      `🎯 ثبت شد! وقتی قیمت محصول *${shortId}* به *${fmt(target)} تومان* یا کمتر برسد، خبرت می‌کنم.`
    );
    return;
  }

  const urlMatch = text.match(/https?:\/\/\S+/);
  const dkpOnly = !urlMatch ? text.match(/dkp-(\d+)/i) : null;
  const url = urlMatch ? urlMatch[0] : dkpOnly ? `https://www.digikala.com/product/dkp-${dkpOnly[1]}/` : null;

  if (!url) {
    await sendMessage(env, chatId, "یک لینک معتبر دیجی‌کالا یا کد `dkp-...` بفرست 🙏 (یا `/start` را بزن)");
    return;
  }

  if (!url.includes("digikala.com")) {
    await sendMessage(env, chatId, "فعلاً فقط لینک محصولات دیجی‌کالا پشتیبانی می‌شود 🙏");
    return;
  }

  const productId = extractDigikalaId(url);
  if (!productId) {
    await sendMessage(env, chatId, "شناسه محصول (`dkp-...`) از لینک پیدا نشد.");
    return;
  }

  const id = `digikala:${productId}`;

  try {
    const latest = await fetchLatestPrices(env).catch(() => null);
    const existing = latest?.products.find((p) => p.id === id && typeof p.price === "number" && !p.error);

    if (existing?.price) {
      await addWatch(env, chatId, id, null);
      await sendMessage(
        env,
        chatId,
        `✅ *${existing.title || id}*\n\n` +
          `💰 قیمت فعلی: *${fmt(toToman(existing.price))} تومان*\n` +
          `📦 وضعیت: ${existing.available === false ? "ناموجود" : "موجود"}\n\n` +
          `برای هشدار قیمت هدف بفرست:\n\`/target ${productId} ${Math.round(toToman(existing.price) * 0.9)}\``
      );
      return;
    }

    await addUrlToWatchlist(env, id, url, "");
    await addWatch(env, chatId, id, null);
    await triggerScrapeWorkflow(env);

    await sendMessage(
      env,
      chatId,
      `✅ به لیست رصد اضافه شد.\n\n` +
        `⏱ قیمت‌گیری آغاز شد (حدود ۱ دقیقه زمان می‌برد) و هر ۳۰ دقیقه پایش می‌شود.\n\n` +
        `برای قیمت هدف:\n\`/target ${productId} 1000000\``
    );
  } catch (err: any) {
    await sendMessage(env, chatId, `⚠️ نشد به لیست رصد اضافه کنم: ${err?.message ?? err}`);
  }
}
