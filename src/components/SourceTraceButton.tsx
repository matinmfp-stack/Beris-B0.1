import { Info } from 'lucide-react';
import type { SourceTrace } from '../engine/types.ts';

interface SourceTraceButtonProps {
  trace: SourceTrace;
  onInspect: (trace: SourceTrace) => void;
  label?: string;
}

export function SourceTraceButton({ trace, onInspect, label = 'منبع' }: SourceTraceButtonProps) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onInspect(trace);
      }}
      title="مشاهده منبع و فرمول محاسبه این عدد"
      aria-label={`مشاهده منبع ${trace.label}`}
      className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--brand-primary)] hover:underline px-1.5 py-0.5 rounded-md hover:bg-[var(--brand-primary-soft)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
    >
      <Info className="w-3.5 h-3.5" />
      <span>{label}</span>
    </button>
  );
}
