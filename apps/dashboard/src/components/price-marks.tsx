import { useContext, useState, type ReactNode } from 'react';
import { DefaultZIndexes, usePlotArea, useYAxisScale, ZIndexLayer } from 'recharts';
import { ShowMarkContext, ShownMarkContext, type PriceMark } from '@/lib/price-marks';

const price = (cents: number) => '$' + (cents / 100).toLocaleString(undefined, { minimumFractionDigits: cents % 100 ? 2 : 0 });

/**
 * The pointed-at line's price, on the price axis, so it covers none of the chart. It is drawn over the axis labels. The width is an estimate, and the
 * text is centred in it.
 */
function Tag({ right, y, label, color }: { right: number; y: number; label: string; color: string }) {
  const width = label.length * 6.8 + 10;
  return <ZIndexLayer zIndex={DefaultZIndexes.label}>
    <g aria-hidden="true" data-slot="price-tag" pointerEvents="none">
      <rect x={right - width} y={y - 9} width={width} height={18} rx={4} fill={color} />
      <text x={right - width / 2} y={y} dy="0.35em" textAnchor="middle" fontSize={11} fontWeight={600} fill="var(--card)">{label}</text>
    </g>
  </ZIndexLayer>;
}

/** Lets the rows under it bring forward their line on the chart under it. */
export function PriceMarkProvider({ children }: { children: ReactNode }) {
  const [shown, show] = useState<string | null>(null);
  return <ShowMarkContext.Provider value={show}><ShownMarkContext.Provider value={shown}>{children}</ShownMarkContext.Provider></ShowMarkContext.Provider>;
}

/**
 * A faint dashed line at each of your prices. The one pointed at is drawn in full, with its price on the axis. One marked `onPoint` is not
 * drawn until then, and is dotted. A price off the chart is a short line on the edge it lies past, so your prices never change the scale.
 */
export function PriceMarks({ marks }: { marks: PriceMark[] }) {
  const area = usePlotArea(), scale = useYAxisScale(), shown = useContext(ShownMarkContext);
  if (!area || !scale) return null;
  const top = area.y, bottom = area.y + area.height, right = area.x + area.width;
  // The one pointed at is drawn last, over the others.
  const ordered = marks.filter((mark) => !mark.onPoint || mark.id === shown).sort((a, b) => Number(a.id === shown) - Number(b.id === shown));
  return <g aria-hidden="true" data-slot="price-marks" pointerEvents="none">
    {ordered.map((mark) => {
      const at = Number(scale(mark.priceCents));
      if (!Number.isFinite(at)) return null;
      const past = at < top ? 'above' : at > bottom ? 'below' : null;
      const y = Math.min(Math.max(at, top), bottom);
      const on = mark.id === shown;
      const color = 'var(--color-' + mark.side + 'Cents)';
      return <g key={mark.id}>
        <line x1={past ? right - 16 : area.x} x2={right} y1={y} y2={y} stroke={color} strokeWidth={past ? 2 : 1} strokeDasharray={past ? undefined : mark.onPoint ? '1 4' : '6 4'} strokeLinecap="round" strokeOpacity={on ? 1 : 0.4} />
        {on && <Tag right={area.x - 2} y={y} color={color} label={(past === 'above' ? '↑ ' : past === 'below' ? '↓ ' : '') + price(mark.priceCents)} />}
      </g>;
    })}
  </g>;
}
