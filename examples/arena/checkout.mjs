export function total({ price, eligible, coupon }) {
  if (!eligible) return price;
  return Math.max(0, price - coupon);
}
