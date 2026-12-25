export const listQueryTimeoutMs = 3_000;

export function literalSearch(value: string) {
  return { $regex: value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
}
