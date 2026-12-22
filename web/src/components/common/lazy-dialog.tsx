"use client";

import * as React from "react";

/**
 * Loads a dialog's code the first time it is opened, instead of with the page (F-30). A dialog with
 * a form pulls in the form library and its validation schema (about 55 KB gzipped on the wire for the
 * "Add candidate" form), which a page that is only read never needs.
 *
 * The wrapper takes the dialog's own props and keeps its controlled `open` API, so a call site
 * changes only the import. Nothing is rendered until the first `open`. While the code arrives, a
 * screen reader hears `label` in a polite status; once loaded, the dialog mounts as it always did,
 * with its focus trap and focus return, and later opens find it already there.
 *
 * Call `.preload()` from the trigger's `onPointerEnter`, `onFocus` and `onTouchStart`: by the time
 * the click lands the code is usually there, and nobody who never opens the dialog pays for it.
 */
export function lazyDialog<P extends { open: boolean }>(
  load: () => Promise<{ default: (props: P) => React.ReactNode }>,
  label: string
) {
  const Dialog = React.lazy(load as () => Promise<{ default: React.ComponentType<P> }>);

  function LazyDialog(props: P) {
    const [wanted, setWanted] = React.useState(false);
    // Once opened, stay mounted: the dialog needs to play its exit, and a reopen must be instant.
    if (props.open && !wanted) setWanted(true);
    if (!wanted) return null;
    return (
      <React.Suspense
        fallback={
          <p role="status" className="sr-only">
            {label}
          </p>
        }
      >
        <Dialog {...(props as React.JSX.IntrinsicAttributes & P)} />
      </React.Suspense>
    );
  }
  LazyDialog.displayName = "LazyDialog";
  LazyDialog.preload = () => {
    void load();
  };
  return LazyDialog;
}
