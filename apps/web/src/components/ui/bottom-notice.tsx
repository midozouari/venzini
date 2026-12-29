import type { ReactNode } from 'react';

/** A short message at the bottom of the window, over any page or dialog; only the message takes clicks. */
export function BottomNotice({ children }: { children: ReactNode }) {
  return (
    <div
      role="status"
      className="pointer-events-none fixed inset-x-0 bottom-6 z-[1100] flex justify-center px-6"
    >
      <div className="pointer-events-auto flex items-center gap-3 rounded-full border border-line bg-panel px-5 py-2.5 text-body text-ink shadow-dialog animate-in fade-in-0 duration-200">
        {children}
      </div>
    </div>
  );
}
