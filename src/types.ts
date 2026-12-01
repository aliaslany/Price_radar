export interface Env {
  DB: D1Database;
  TELEGRAM_BOT_TOKEN: string;
  USD_RATE_API_KEY?: string;
  GITHUB_TOKEN: string;
  GITHUB_REPO: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
}

export interface PriceHistoryPoint {
  t: string;
  p: number; // Rial
  rrp?: number; // Rial
}

export interface ProductRating {
  rate: number;
  count: number;
}

export interface ScrapedProduct {
  id: string;
  dkp?: string;
  title: string;
  titleEn?: string;
  brand?: string;
  category?: string;
  image?: string;
  price: number; // Rial (Digikala native selling_price)
  rrpPrice?: number;
  discountPercent?: number;
  currency: "IRR";
  available: boolean;
  seller?: string;
  warranty?: string;
  badge?: string;
  isIncredible?: boolean;
  rating?: ProductRating | null;
  url: string;
  source: string;
  minPrice?: number;
  maxPrice?: number;
  avgPrice?: number;
  history?: PriceHistoryPoint[];
  error?: string | null;
}

export interface PricesSnapshot {
  updatedAt: string;
  usdRate?: {
    usdToman: number;
    usdBestSellToman?: number;
    source: string;
    updatedAt: string;
    history?: { date: string; rateToman: number }[];
  };
  products: (Partial<ScrapedProduct> & { id: string; url: string; title: string; error: string | null })[];
  trending?: ScrapedProduct[];
}

export interface Scraper {
  source: string;
  matches(url: string): boolean;
  getProduct(url: string): Promise<ScrapedProduct>;
}
