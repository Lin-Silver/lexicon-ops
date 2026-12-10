import { hashStr, mulberry32 } from '../core/rng';

/** Daily market modifier per item (0.85–1.15), deterministic for a given day. */
export function marketMod(defId: string, day = Math.floor(Date.now() / 86_400_000)): number {
  return 0.85 + mulberry32(hashStr(defId) ^ day)() * 0.3;
}
export const QUICK_CHECK_BONUS = 0.2;
export const sellPrice = (value: number, mod: number, quickCheck = false) => Math.round(value * mod * (quickCheck ? 1 + QUICK_CHECK_BONUS : 1));
export const buyPrice = (value: number, mod: number) => Math.round(value * mod * 1.35);
