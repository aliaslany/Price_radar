export interface PriceComparison {
  oldPrice: number; // Rial
  newPrice: number; // Rial
  oldPriceToman: number;
  newPriceToman: number;
  rialChangePercent: number;
  usdOld: number | null;
  usdNew: number | null;
  realChangePercent: number | null; // تغییر قیمت واقعی مستقل از نوسان دلار
  isDrop: boolean;
  isBigDrop: boolean; // >= 10%
}

export function toToman(rial: number): number {
  return Math.round(rial / 10);
}

export function comparePrices(
  oldPriceRial: number,
  newPriceRial: number,
  oldUsdRateToman: number | null,
  newUsdRateToman: number | null
): PriceComparison {
  const oldPriceToman = toToman(oldPriceRial);
  const newPriceToman = toToman(newPriceRial);
  const rialChangePercent = oldPriceRial > 0 ? ((newPriceRial - oldPriceRial) / oldPriceRial) * 100 : 0;

  let usdOld: number | null = null;
  let usdNew: number | null = null;
  let realChangePercent: number | null = null;

  if (oldUsdRateToman && newUsdRateToman && oldUsdRateToman > 0 && newUsdRateToman > 0) {
    usdOld = oldPriceToman / oldUsdRateToman;
    usdNew = newPriceToman / newUsdRateToman;
    realChangePercent = usdOld > 0 ? ((usdNew - usdOld) / usdOld) * 100 : null;
  }

  return {
    oldPrice: oldPriceRial,
    newPrice: newPriceRial,
    oldPriceToman,
    newPriceToman,
    rialChangePercent,
    usdOld,
    usdNew,
    realChangePercent,
    isDrop: newPriceRial < oldPriceRial,
    isBigDrop: rialChangePercent <= -10,
  };
}

export function isGreatDeal(currentPrice: number, sevenDayAveragePrice: number): boolean {
  return sevenDayAveragePrice > 0 && currentPrice < sevenDayAveragePrice * 0.92;
}

export function average(nums: number[]): number {
  if (!nums.length) return 0;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}
