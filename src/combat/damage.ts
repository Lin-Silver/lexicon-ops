export type HitZone = 'head' | 'body' | 'limb';

export const ZONE_MUL: Record<HitZone, number> = { head: 2.1, body: 1, limb: 0.65 };

export interface Protection {
  level: number;
  dur: number;
}

/** Fraction of damage that passes through armor, by (penetration − armor level). */
export function penFactor(pen: number, level: number): number {
  const d = pen - level;
  if (d <= -2) return 0.15;
  if (d === -1) return 0.35;
  if (d === 0) return 0.6;
  if (d === 1) return 0.85;
  return 1;
}

/**
 * Resolves one bullet hit. Helmet protects the head, armor the body; limbs are unprotected.
 * Returns health damage and armor durability loss.
 */
export function resolveHit(
  dmg: number, pen: number, zone: HitZone, helmet: Protection | null, armor: Protection | null,
): { hp: number; armorLoss: number; protectedBy: 'helmet' | 'armor' | null } {
  const raw = dmg * ZONE_MUL[zone];
  const prot = zone === 'head' ? helmet : zone === 'body' ? armor : null;
  if (!prot || prot.dur <= 0) return { hp: raw, armorLoss: 0, protectedBy: null };
  const f = penFactor(pen, prot.level);
  const loss = Math.min(prot.dur, dmg * 0.45 * (1 + Math.max(0, prot.level - pen) * 0.15));
  return { hp: raw * f, armorLoss: loss, protectedBy: zone === 'head' ? 'helmet' : 'armor' };
}
