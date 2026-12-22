"use client";

import * as React from "react";
import { AlertCircle, CheckCircle2, Info, TriangleAlert, X } from "lucide-react";
import { cn } from "@/lib/utils";

export type ToastVariant = "default" | "success" | "error" | "info" | "warning";

export interface ToastItem {
  id: string;
  title?: string;
  description?: string;
  variant?: ToastVariant;
  duration?: number;
  /** Set while the exit animation plays, just before the toast is removed. */
  leaving?: boolean;
}

/** How long a toast takes to leave. Matches `--motion-base` (220ms), a little under it. */
const TOAST_EXIT_MS = 200;

/**
 * How long a toast stays when the caller doesn't say (0 means until dismissed). Errors and
 * warnings stay longer: they are the ones a person most needs time to read (WCAG 2.2.1).
 */
function defaultDuration(variant: ToastVariant | undefined): number {
  return variant === "error" || variant === "warning" ? 10_000 : 5_000;
}

type ToastContextType = {
  toasts: ToastItem[];
  addToast: (toast: Omit<ToastItem, "id">) => string;
  removeToast: (id: string) => void;
};

const ToastContext = React.createContext<ToastContextType | null>(null);

// Standalone event bus for imperatively calling toast()
type ToastListener = (toast: Omit<ToastItem, "id">) => void;
const listeners = new Set<ToastListener>();

export function toast(options: Omit<ToastItem, "id">) {
  listeners.forEach((listener) => listener(options));
}

toast.success = (description: string, title = "Success") =>
  toast({ title, description, variant: "success" });
toast.error = (description: string, title = "Error") =>
  toast({ title, description, variant: "error" });
toast.info = (description: string, title = "Information") =>
  toast({ title, description, variant: "info" });
toast.warning = (description: string, title = "Warning") =>
  toast({ title, description, variant: "warning" });

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = React.useState<ToastItem[]>([]);

  // Two steps, so a toast slides away instead of vanishing: mark it as leaving, then drop it once the
  // exit animation has played. Auto-dismiss and the close button both come through here.
  const removeToast = React.useCallback((id: string) => {
    setToasts((prev) => prev.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, TOAST_EXIT_MS);
  }, []);

  const addToast = React.useCallback((item: Omit<ToastItem, "id">) => {
    const id = Math.random().toString(36).substring(2, 9);
    const newToast: ToastItem = { ...item, id };
    setToasts((prev) => [...prev, newToast]);
    return id;
  }, []);

  React.useEffect(() => {
    const handleAdd: ToastListener = (item) => {
      addToast(item);
    };
    listeners.add(handleAdd);
    return () => {
      listeners.delete(handleAdd);
    };
  }, [addToast]);

  return (
    <ToastContext.Provider value={{ toasts, addToast, removeToast }}>
      {children}
      <ToastViewport toasts={toasts} onDismiss={removeToast} />
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = React.useContext(ToastContext);
  if (!ctx) {
    return {
      toast,
      toasts: [],
      removeToast: () => {},
    };
  }
  return {
    toast: (opts: Omit<ToastItem, "id">) => ctx.addToast(opts),
    toasts: ctx.toasts,
    removeToast: ctx.removeToast,
  };
}

function ToastViewport({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}) {
  return (
    <aside
      aria-label="Notifications"
      aria-live="polite"
      className="pointer-events-none fixed right-0 bottom-0 z-50 flex max-h-screen w-full flex-col-reverse gap-2 p-4 sm:max-w-[420px] sm:flex-col"
    >
      {toasts.map((item) => (
        <ToastCard key={item.id} item={item} onDismiss={() => onDismiss(item.id)} />
      ))}
    </aside>
  );
}

/**
 * Dismisses a toast after `duration` ms, and holds the clock while the pointer is over it or focus
 * is inside it, so there is time to read it and to reach its button. Time already spent counts:
 * leaving and coming back doesn't start over.
 */
function useAutoDismiss(duration: number, onDismiss: () => void, leaving: boolean) {
  const remaining = React.useRef(duration);
  const startedAt = React.useRef<number | null>(null);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const dismiss = React.useRef(onDismiss);
  React.useEffect(() => {
    dismiss.current = onDismiss;
  });

  const stop = React.useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (startedAt.current !== null) {
      remaining.current = Math.max(0, remaining.current - (Date.now() - startedAt.current));
      startedAt.current = null;
    }
  }, []);

  const start = React.useCallback(() => {
    if (duration <= 0 || timer.current) return;
    startedAt.current = Date.now();
    timer.current = setTimeout(() => dismiss.current(), remaining.current);
  }, [duration]);

  React.useEffect(() => {
    if (!leaving) start();
    return stop;
  }, [leaving, start, stop]);

  return { pause: stop, resume: () => !leaving && start() };
}

function ToastCard({ item, onDismiss }: { item: ToastItem; onDismiss: () => void }) {
  const icons: Record<ToastVariant, React.ReactNode> = {
    default: <Info className="text-foreground size-5" />,
    info: <Info className="text-info size-5" />,
    success: <CheckCircle2 className="text-success size-5" />,
    error: <AlertCircle className="text-destructive size-5" />,
    warning: <TriangleAlert className="text-warning size-5" />,
  };

  const borderVariants: Record<ToastVariant, string> = {
    default: "text-card-foreground before:bg-border-strong",
    info: "text-card-foreground before:bg-info",
    success: "text-card-foreground before:bg-success",
    error: "text-card-foreground before:bg-destructive",
    warning: "text-card-foreground before:bg-warning",
  };

  const variant = item.variant || "default";
  const duration = item.duration ?? defaultDuration(item.variant);
  const { pause, resume } = useAutoDismiss(duration, onDismiss, Boolean(item.leaving));

  return (
    <div
      // Errors and warnings interrupt; everything else waits its turn (the viewport is a polite
      // live region). A success toast should never talk over what a screen reader is saying.
      role={variant === "error" || variant === "warning" ? "alert" : undefined}
      data-slot="toast"
      onMouseEnter={pause}
      onMouseLeave={resume}
      onFocus={pause}
      onBlur={resume}
      data-leaving={item.leaving ? "" : undefined}
      className={cn(
        "surface-overlay relative flex w-full items-start gap-3 overflow-hidden rounded-lg py-3 pr-3 pl-4 before:absolute before:inset-y-0 before:left-0 before:w-[3px]",
        item.leaving
          ? "animate-toast-out pointer-events-none"
          : "animate-in slide-in-from-bottom-5 sm:slide-in-from-right-5 ease-fluid pointer-events-auto duration-(--motion-base)",
        borderVariants[variant]
      )}
    >
      <div className="shrink-0 pt-0.5">{icons[variant]}</div>
      <div className="grid flex-1 gap-1">
        {item.title && <div className="text-sm font-semibold">{item.title}</div>}
        {item.description && (
          <div className="text-muted-foreground text-footnote">{item.description}</div>
        )}
      </div>
      <button
        onClick={onDismiss}
        className="text-muted-foreground hover:bg-secondary hover:text-foreground focus-visible:ring-ring rounded-md p-1 transition-colors focus-visible:ring-2 focus-visible:outline-none"
        aria-label="Dismiss notification"
      >
        <X className="size-4" />
      </button>
    </div>
  );
}
