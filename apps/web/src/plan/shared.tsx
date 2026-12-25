import { locale } from '../i18n';
import { type ReactNode, useEffect, useRef } from 'react';

export const date = (d: string | null | undefined) =>
  d ? new Date(d.length === 10 ? `${d}T00:00:00` : d).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' }) : '';

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A dialog that closes on Escape or a click outside. */
export function Dialog({ title, onClose, onSubmit, wide, children }: { title: string; onClose: () => void; onSubmit?: () => void; wide?: boolean; children: ReactNode }) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && close.current();
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, []);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className={`modal plan-dialog${wide ? ' wide' : ''}`} role="dialog" aria-label={title} onSubmit={(e) => (e.preventDefault(), onSubmit?.())}>
        <h2>{title}</h2>
        {children}
      </form>
    </div>
  );
}
