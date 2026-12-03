/** true when position `a` is strictly after position `b` (both are MessageRecord.orderKey values). */
export function isAfter(a: string, b: string): boolean {
  return a > b;
}
