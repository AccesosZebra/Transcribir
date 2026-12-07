import React from 'react';

interface SegmentedProps<T extends string> {
  label: string;
  options: { id: T; label: string }[];
  value: T;
  onChange: (id: NoInfer<T>) => void;
}

/** Selector de pestañas con el mismo estilo que el de ResultPanel. */
export default function Segmented<T extends string>({ label, options, value, onChange }: SegmentedProps<T>) {
  return (
    <div role="tablist" aria-label={label} className="inline-flex items-center gap-1 bg-surface-2 border border-line p-0.5 rounded-control">
      {options.map((o) => (
        <button
          key={o.id}
          role="tab"
          aria-selected={value === o.id}
          onClick={() => onChange(o.id)}
          className={`flex-1 whitespace-nowrap px-3 py-1.5 rounded-chip text-sm transition-colors ${
            value === o.id ? 'bg-surface text-fg font-semibold shadow-sm' : 'text-muted hover:text-fg'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
