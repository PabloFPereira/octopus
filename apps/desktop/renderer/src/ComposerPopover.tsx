import { useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { X } from 'lucide-react';

export function ComposerPopover({ label, title, trigger, children, active = false, placement = 'top' }: {
  label: string; title: string; trigger: ReactNode; children: (close: () => void) => ReactNode; active?: boolean; placement?: 'top' | 'bottom';
}) {
  const id = useId(); const content = useRef<HTMLDivElement>(null); const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<CSSProperties>({ left: 0, bottom: 0, maxHeight: 450 });
  const locate = () => {
    const rect = button.current!.getBoundingClientRect();
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - 392));
    const below = placement === 'bottom' || rect.top < 200;
    setPosition(below ? { left, top: rect.bottom + 8, bottom: 'auto', maxHeight: window.innerHeight - rect.bottom - 24 } : { left, top: 'auto', bottom: window.innerHeight - rect.top + 10, maxHeight: Math.max(180, rect.top - 28) });
  };
  return <div className="composer-control">
    <button ref={button} type="button" className={`composer-chip ${active ? 'enabled' : ''}`} aria-label={label} aria-expanded={open} popoverTarget={id} onClick={locate}>{trigger}</button>
    <div ref={content} id={id} popover="auto" className="composer-popover" style={position} onToggle={event => setOpen(event.newState === 'open')}>
      <div className="popover-heading"><strong>{title}</strong><button type="button" className="icon-button" aria-label={`Fechar ${title}`} popoverTarget={id} popoverTargetAction="hide"><X size={16} /></button></div>
      {open && children(() => content.current?.hidePopover())}
    </div>
  </div>;
}
