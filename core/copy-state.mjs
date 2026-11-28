// Local battle state is a tree of plain records, arrays and scalar values.
// Copy mutable children while keeping the efficient shallow copy for soldier records.
export function copyBattleState(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(copyBattleState);
  const copy = { ...value };
  for (const key in copy) {
    const field = copy[key];
    if (field !== null && typeof field === 'object') copy[key] = copyBattleState(field);
  }
  return copy;
}
