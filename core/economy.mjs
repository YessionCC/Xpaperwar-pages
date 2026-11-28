export const UPKEEP_START = 3;
export const LAND_UPKEEP = 0.16;
export const UPKEEP_STEP = 0.04;
export const OVER_SHARE_STEP = 0.12;
export const MAX_SITE_UPKEEP = 0.8;

export function landShare(state) {
  return (state.nativeSiteCount ?? state.nodes.filter(n => !n.satellite).length) / state.players.length;
}

// Charge by rank, so transferring any plot gives exactly the same relief.
// A fractional fair share splits the crossing step between the two slopes.
export function marginalUpkeep(rank, share) {
  if (rank < 1) return 0;
  const steps = rank - 1;
  const ordinary = Math.min(steps, Math.max(0, share - 1));
  return Math.min(MAX_SITE_UPKEEP, LAND_UPKEEP + ordinary * UPKEEP_STEP + (steps - ordinary) * OVER_SHARE_STEP);
}

export function productionPercent(n) {
  return 100 * (n.maxCapture - n.captureValue) / n.maxCapture;
}

export function administration(nativeSites, share) {
  let surcharge = 0;
  for (let rank = 2; rank <= nativeSites; rank++) surcharge += marginalUpkeep(rank, share) - LAND_UPKEEP;
  return surcharge;
}

// The holding threshold applies to the whole faction, including its satellites.
export function landFees(nativeSites, satellites, share) {
  if (nativeSites < UPKEEP_START) return { upkeep: 0, administration: 0 };
  const extra = administration(nativeSites, share);
  return { upkeep: (nativeSites + satellites) * LAND_UPKEEP + extra, administration: extra };
}

export function upkeepChange(row, share, satellite = false, change = 1) {
  const native = Math.max(0, row.nativeSites + (satellite ? 0 : change));
  const small = Math.max(0, row.land - row.nativeSites + (satellite ? change : 0));
  return landFees(native, small, share).upkeep - row.upkeep;
}
