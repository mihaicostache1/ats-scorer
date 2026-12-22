import { cn } from "@/lib/utils";

function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("bg-secondary skeleton-shimmer rounded-md", className)}
      // Decorative: the page or section that shows skeletons carries one role="status" with a
      // label that says what is loading. A status on every block made a screen reader read out
      // "Loading" a dozen times.
      aria-hidden="true"
      {...props}
    />
  );
}

function SkeletonCard({ className }: { className?: string }) {
  return (
    <div className={cn("surface space-y-3 rounded-xl p-4", className)}>
      <Skeleton className="h-5 w-2/5" />
      <Skeleton className="h-4 w-4/5" />
      <div className="flex gap-2 pt-2">
        <Skeleton className="h-7 w-20 rounded-md" />
        <Skeleton className="h-7 w-20 rounded-md" />
      </div>
    </div>
  );
}

function SkeletonTableRow({ columns = 4 }: { columns?: number }) {
  return (
    <tr className="border-border border-b">
      {Array.from({ length: columns }).map((_, i) => (
        <td key={i} className="px-4 py-3.5">
          <Skeleton className={cn("h-4", i === 0 ? "w-32" : i === 1 ? "w-24" : "w-16")} />
        </td>
      ))}
    </tr>
  );
}

export { Skeleton, SkeletonCard, SkeletonTableRow };
