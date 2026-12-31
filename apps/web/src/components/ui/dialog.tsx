import * as DialogPrimitive from '@radix-ui/react-dialog';
import { type ComponentProps, type ReactNode, useRef } from 'react';
import { cn } from '@/lib/utils';

// Dialogs (layer 3): everything behind is blurred and dimmed so the app feels paused until the
// user finishes. Focus is trapped and returned on close (SDD 5.12.6).
export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

/**
 * Gives the focus back to what opened the dialog. Radix does it only for its own Trigger, and most dialogs
 * here open from the state of a page.
 */
export function useReturnFocus(): Pick<
  ComponentProps<typeof DialogPrimitive.Content>,
  'onOpenAutoFocus' | 'onCloseAutoFocus'
> {
  const opener = useRef<Element | null>(null);
  return {
    onOpenAutoFocus: () => {
      opener.current = document.activeElement;
    },
    onCloseAutoFocus: (e) => {
      if (!(opener.current instanceof HTMLElement) || !opener.current.isConnected) return;
      e.preventDefault();
      opener.current.focus();
    },
  };
}

/** What stands behind a dialog or a side panel. */
export function DialogOverlay() {
  return (
    <DialogPrimitive.Overlay
      className={cn(
        'vz-blur fixed inset-0 z-50 bg-navy-900/25 backdrop-blur-[6px]',
        'data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:duration-200',
        'data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:duration-150',
      )}
    />
  );
}

export function DialogContent({
  className,
  children,
  ...props
}: ComponentProps<typeof DialogPrimitive.Content>) {
  const returnFocus = useReturnFocus();
  return (
    <DialogPrimitive.Portal>
      <DialogOverlay />
      <DialogPrimitive.Content
        className={cn(
          'fixed left-1/2 top-1/2 z-50 w-[460px] max-w-[calc(100vw-48px)] -translate-x-1/2 -translate-y-1/2',
          'rounded-dialog border border-line bg-panel p-8 shadow-dialog',
          'data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-[0.98] data-[state=open]:duration-200',
          'data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-[0.98] data-[state=closed]:duration-150',
          className,
        )}
        {...returnFocus}
        {...props}
      >
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

export function DialogTitle({ className, ...props }: ComponentProps<typeof DialogPrimitive.Title>) {
  return <DialogPrimitive.Title className={cn('text-section text-ink', className)} {...props} />;
}

export function DialogDescription({
  className,
  ...props
}: ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      className={cn('mt-2 text-body text-muted', className)}
      {...props}
    />
  );
}

export function DialogActions({ children }: { children: ReactNode }) {
  return <div className="mt-8 flex justify-end gap-3">{children}</div>;
}
