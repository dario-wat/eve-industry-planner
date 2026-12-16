/** The game accepts prices with at most four significant digits, and no less than 0.01. */
function stepAt(price: number): number {
  return Math.max(0.01, 10 ** (Math.floor(Math.log10(price)) - 3));
}

const toCents = (price: number) => Math.round(price * 100) / 100;

/** The lowest valid price above `price`. */
export function priceAbove(price: number): number {
  const step = stepAt(price);
  return toCents((Math.floor(price / step + 1e-6) + 1) * step);
}

/** The highest valid price below `price`, never under 0.01. */
export function priceBelow(price: number): number {
  const step = stepAt(price * (1 - 1e-9));
  return Math.max(0.01, toCents((Math.ceil(price / step - 1e-6) - 1) * step));
}
