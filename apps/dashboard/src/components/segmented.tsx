import type { ComponentType } from 'react';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';

type Option<T extends string> = { value: T; label: string; icon?: ComponentType };

/**
 * A single-choice toggle group. Use this instead of ToggleGroup directly: the shadcn group only rounds its ends
 * (and keeps joined items flush) when `data-horizontal` is set, which is easy to forget.
 * Give it `label` or `labelledBy` so it has an accessible name.
 */
export function Segmented<T extends string>({ label, labelledBy, value, options, onChange }: { label?: string; labelledBy?: string; value: T; options: Option<T>[]; onChange: (value: T) => void }) {
  return <ToggleGroup data-horizontal="" aria-label={label} aria-labelledby={labelledBy} variant="outline" size="sm" spacing={0} value={[value]} onValueChange={(next) => { if (next[0]) onChange(next[0] as T); }}>
    {options.map(({ icon: Icon, ...option }) => <ToggleGroupItem key={option.value} value={option.value} className="px-3">{Icon && <Icon />}{option.label}</ToggleGroupItem>)}
  </ToggleGroup>;
}
