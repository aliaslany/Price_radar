// دریافت نرخ دلار بازار آزاد (تومان) با fallback رایگان Nobitex در صورت نبود یا خطای navasan

async function fetchNavasanUsd(apiKey: string): Promise<number> {
  const res = await fetch(`https://api.navasan.tech/latest/?api_key=${encodeURIComponent(apiKey)}`, {
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    throw new Error(`navasan HTTP ${res.status}`);
  }
  const data = await res.json<{ usd_sell?: { value?: string | number }; usd?: { value?: string | number } }>();
  const rate = Number(data?.usd_sell?.value ?? data?.usd?.value);
  if (!rate || Number.isNaN(rate)) {
    throw new Error("نرخ دلار در پاسخ navasan پیدا نشد");
  }
  return rate;
}

async function fetchNobitexUsdToman(): Promise<number> {
  const res = await fetch("https://apiv2.nobitex.ir/market/stats?srcCurrency=usdt&dstCurrency=rls", {
    headers: { Accept: "application/json", "User-Agent": "PriceRadarWorker/2.0" },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    throw new Error(`nobitex HTTP ${res.status}`);
  }
  const data = await res.json<{
    status?: string;
    stats?: { "usdt-rls"?: { latest?: string; mark?: string; bestSell?: string } };
  }>();
  const s = data?.stats?.["usdt-rls"];
  const rawRial = Number(s?.mark ?? s?.latest ?? s?.bestSell);
  if (!rawRial || Number.isNaN(rawRial)) {
    throw new Error("نرخ USDT در پاسخ نوبیتکس پیدا نشد");
  }
  return Math.round(rawRial / 10);
}

export async function fetchUsdIrrRate(apiKey?: string): Promise<number> {
  if (apiKey) {
    try {
      return await fetchNavasanUsd(apiKey);
    } catch (err) {
      console.log("navasan failed, trying nobitex fallback:", err);
    }
  }
  return fetchNobitexUsdToman();
}
