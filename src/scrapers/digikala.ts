import type { Scraper, ScrapedProduct } from "../types";

const DIGIKALA_HOST = "digikala.com";
const API_BASE = "https://api.digikala.com/product/v1/products";

function extractProductId(url: string): string | null {
  const match = url.match(/dkp-(\d+)/i);
  return match ? match[1] : null;
}

export const digikalaScraper: Scraper = {
  source: "digikala",

  matches(url: string): boolean {
    return url.includes(DIGIKALA_HOST);
  },

  async getProduct(url: string): Promise<ScrapedProduct> {
    const productId = extractProductId(url);
    if (!productId) {
      throw new Error("لینک دیجی‌کالا قابل تشخیص نیست (dkp-XXXXX پیدا نشد)");
    }

    const res = await fetch(`${API_BASE}/${productId}/`, {
      redirect: "manual",
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        Accept: "application/json, text/plain, */*",
        "Accept-Language": "fa-IR,fa;q=0.9",
        Origin: "https://www.digikala.com",
        Referer: "https://www.digikala.com/",
      },
    });

    if (res.status === 0 || (res.status >= 300 && res.status < 400)) {
      const loc = res.headers.get("location");
      throw new Error(`دیجی‌کالا ریدایرکت کرد به: ${loc}`);
    }

    if (!res.ok) {
      throw new Error(`دیجی‌کالا وضعیت ${res.status} برگرداند`);
    }

    const data: any = await res.json();
    const product = data?.data?.product;
    if (!product) {
      throw new Error("ساختار پاسخ دیجی‌کالا تغییر کرده یا محصول یافت نشد");
    }

    const variant = product.default_variant ?? product.variants?.[0];
    const price: number | undefined = variant?.price?.selling_price;
    const available: boolean =
      product.status !== "out_of_stock" &&
      (Boolean(variant?.price?.order_limit) || variant?.stock?.status !== "out_of_stock") &&
      typeof price === "number";

    if (typeof price !== "number") {
      throw new Error("قیمت در پاسخ دیجی‌کالا پیدا نشد");
    }

    return {
      id: `digikala:${productId}`,
      dkp: productId,
      title: product.title_fa ?? product.title_en ?? `dkp-${productId}`,
      titleEn: product.title_en ?? "",
      brand: product.brand?.title_fa ?? product.data_layer?.brand ?? "",
      category: product.category?.title_fa ?? product.data_layer?.item_category2 ?? "",
      image: product.images?.main?.url?.[0] ?? "",
      price, // Rial
      rrpPrice: variant?.price?.rrp_price ?? price,
      discountPercent: variant?.price?.discount_percent ?? 0,
      currency: "IRR",
      available,
      seller: variant?.seller?.title ?? "",
      warranty: variant?.warranty?.title_fa ?? "",
      url,
      source: "digikala",
    };
  },
};
