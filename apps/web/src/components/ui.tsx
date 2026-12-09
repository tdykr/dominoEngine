import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { useEffect, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from "react";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const variants = cva("button", {
  variants: {
    variant: { default: "", ghost: "button-ghost", primary: "button-primary", destructive: "button-destructive" },
    size: { default: "", icon: "button-icon", small: "button-small" },
  },
  defaultVariants: { variant: "default", size: "default" },
});

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof variants> & { asChild?: boolean };

export function Button({ variant, size, asChild, className, ...props }: ButtonProps) {
  const Component = asChild ? Slot : "button";
  return <Component className={cn(variants({ variant, size }), className)} {...props} />;
}

export function NumberField({ label, value, onCommit, suffix, min, max, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "type" | "min" | "max"> & {
  label: string; value: number; onCommit: (value: number) => number | void; suffix?: string; min?: number; max?: number;
}) {
  const [draft, setDraft] = useState(String(Number(value.toFixed(5))));
  useEffect(() => { setDraft(String(Number(value.toFixed(5)))); }, [value]);
  function commit() {
    const parsed = Number(draft);
    if (!draft.trim() || !Number.isFinite(parsed)) {
      setDraft(String(Number(value.toFixed(5))));
      return;
    }
    const next = Math.max(min ?? -Infinity, Math.min(max ?? Infinity, parsed));
    const committed = value === next ? value : onCommit(next) ?? next;
    setDraft(String(committed));
  }
  return <label className="field"><span>{label}</span><span className="field-input">
    <input {...props} aria-label={label} type="number" min={min} max={max} value={draft} onChange={event => setDraft(event.target.value)}
      onBlur={commit} onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }} />
    {suffix && <span className="field-suffix">{suffix}</span>}
  </span></label>;
}

export function TextField({ label, value, onCommit }: { label: string; value: string; onCommit: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => { setDraft(value); }, [value]);
  return <label className="field"><span>{label}</span>
    <input aria-label={label} value={draft} maxLength={100} onChange={event => setDraft(event.target.value)}
      onBlur={() => { if (draft.trim() && draft.trim() !== value) onCommit(draft.trim()); else setDraft(value); }}
      onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }} />
  </label>;
}

export function SelectField<T extends string>({ label, value, entries, onChange }: {
  label: string; value: T; entries: ReadonlyArray<readonly [T, string]>; onChange: (value: T) => void;
}) {
  return <label className="field"><span>{label}</span>
    <select aria-label={label} value={value} onChange={event => onChange(event.target.value as T)}>
      {entries.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
    </select>
  </label>;
}

export function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return <label className="toggle"><span>{label}</span><input type="checkbox" checked={checked} onChange={event => onChange(event.target.checked)} /></label>;
}

export function Modal({ title, onClose, children, className }: { title: string; onClose: () => void; children: ReactNode; className?: string }) {
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  return <div className="modal-backdrop" onMouseDown={event => { if (event.currentTarget === event.target) onClose(); }}>
    <section role="dialog" aria-modal="true" aria-label={title} className={cn("modal", className)}>
      <div className="modal-heading"><h2>{title}</h2><Button size="small" variant="ghost" onClick={onClose}>Close</Button></div>
      {children}
    </section>
  </div>;
}
