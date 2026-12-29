// The "Dev" chip of the top bar while a scenario or a forced error is active (demo build only, SDD 7.1).
import { Wrench } from 'lucide-react';
import { useDevStore } from '@/stores/dev';

export function DevNote() {
  const note = useDevStore((s) => s.note);
  const open = useDevStore((s) => s.setOpen);
  if (!note) return null;
  return (
    <button
      type="button"
      onClick={() => open(true)}
      className="inline-flex h-7 items-center gap-1.5 rounded-full border border-dashed border-line-strong px-3 text-caption font-semibold text-ink transition-[background-color,transform] duration-150 ease-vz hover:bg-navy-tint active:scale-[0.98]"
    >
      <Wrench aria-hidden className="size-3.5" />
      Dev: {note}
    </button>
  );
}
