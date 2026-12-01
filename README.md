# 🔍 رادار قیمت | Price Radar

پلتفرم هوشمند پایش قیمت، محاسبه ارزش واقعی دلاری (تورم واقعی کالا) و هشدار خودکار افت قیمت روی زیرساخت بدون سرور **Cloudflare Workers + D1 + GitHub Actions + GitHub Pages**.

- **وب‌اپ رسمی (startStar):** [https://priceradar.startstar.ir/](https://priceradar.startstar.ir/)
- **آدرس GitHub Pages:** [https://aliaslany.github.io/Price_radar/](https://aliaslany.github.io/Price_radar/)
- **اندپوینت API سرور:** [https://price-radar.a77aslani.workers.dev](https://price-radar.a77aslani.workers.dev)

---

## ✨ قابلیت‌های کلیدی

1. **تحلیل عمیق لینک و شناسه کالا (`dkp-...`)**: استخراج زنده قیمت تومانی، قیمت بدون تخفیف، درصد تخفیف، فروشنده، گارانتی، امتیاز خریداران و تصویر کالا.
2. **شاخص ارزش واقعی دلاری (ضد تخفیف جعلی)**: تطبیق تاریخی قیمت ۳۰ روزه دیجی‌کالا با نرخ لحظه‌ای و تاریخی دلار آزاد از Nobitex + TGJU روی تاریخ شمسی متناظر.
3. **رصدخانه زنده بازار و خروجی CSV**: نمایش کالاهای تحت پایش به همراه پرفروش‌ترین تخفیف‌های روز، فیلتر دسته‌بندی و خروجی اکسل (CSV).
4. **دیده‌بان چندکاناله (مرورگر، Web Push و ربات تلگرام)**:
   - ذخیره لیست پیگیری و قیمت هدف روی مرورگر به همراه presetهای `-۵٪`، `-۱۰٪` و `-۲۰٪`
   - ارسال هشدار به ربات تلگرام با دستور `/target <dkp> <قیمت به تومان>` و مشاهده نرخ با `/rate`
   - پشتیبانی از Web Push پس‌زمینه در صورت تنظیم کلیدهای `VAPID`
5. **آزمایشگاه سنجش حباب دلاری**: محاسبه‌گر تعاملی برای تشخیص ارزان‌شدن واقعی یا رشد حبابی قیمت کالا.

---

## 🏗 معماری دو لایه و اتصال دامنه startStar

```
کاربر وب / تلگرام ──▶ priceradar.startstar.ir (پروکسی‌شده توسط startstar-sites از GitHub Pages)
                              │
                              ▼ API / Webhook
                   price-radar Worker + D1 (price-radar-db)
                              │
               ┌──────────────┴──────────────┐
               ▼                             ▼
   GitHub Actions (scrape.yml)     Cron هر ۵ دقیقه (src/cron.ts)
   هر ۳۰ دقیقه + اجرای فوری         مقایسه Rial/Toman + USD و ارسال هشدار
               │
               ▼
    prices.json & docs/prices.json
```

### متغیرها و اسرار Worker (`wrangler.toml`)

```bash
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put GITHUB_TOKEN
npx wrangler secret put USD_RATE_API_KEY   # اختیاری؛ در نبود آن Nobitex به‌عنوان fallback رایگان فعال است
npx wrangler secret put VAPID_PUBLIC_KEY   # اختیاری برای Web Push پس‌زمینه
npx wrangler secret put VAPID_PRIVATE_KEY
npx wrangler secret put VAPID_SUBJECT
```

---

## 💻 اجرا و بررسی محلی

```bash
npm install
npx tsc --noEmit
node scripts/scrape.js
npx wrangler deploy --dry-run
```
