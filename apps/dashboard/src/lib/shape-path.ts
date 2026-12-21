/** Fixed drawing area of the blurred chart on the shared event page. */
export const SHAPE_VIEW = { width: 600, height: 200, pad: 16 } as const;

const round = (value: number) => Math.round(value * 10) / 10;

/**
 * An SVG path through values between 0 (bottom) and 1 (top), spread evenly across the width. It is a monotone cubic curve, the same smoothing as Recharts' `type="monotone"`,
 * so it never overshoots a point. A small inline path keeps Recharts, its tooltip and axes out of a page that is only meant to show an outline under a blur.
 */
export function shapePath(values: number[], { width, height, pad } = SHAPE_VIEW): string {
  const n = values.length;
  if (n < 2) return '';
  const dx = width / (n - 1);
  const ys = values.map((value) => pad + (1 - Math.min(1, Math.max(0, value))) * (height - pad * 2));
  const slopes = ys.slice(1).map((y, i) => (y - ys[i]!) / dx);
  const tangents = ys.map((_, i) => {
    if (i === 0) return slopes[0]!;
    if (i === n - 1) return slopes[n - 2]!;
    const before = slopes[i - 1]!, after = slopes[i]!;
    return before * after <= 0 ? 0 : 2 / (1 / before + 1 / after);
  });
  let path = `M0 ${round(ys[0]!)}`;
  for (let i = 1; i < n; i++) {
    const x0 = (i - 1) * dx, x1 = i * dx;
    path += ` C${round(x0 + dx / 3)} ${round(ys[i - 1]! + tangents[i - 1]! * dx / 3)} ${round(x1 - dx / 3)} ${round(ys[i]! - tangents[i]! * dx / 3)} ${round(x1)} ${round(ys[i]!)}`;
  }
  return path;
}
