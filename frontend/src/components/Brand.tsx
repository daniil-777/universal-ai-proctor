import { Aperture } from "lucide-react";

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className="brand flex items-center gap-2.5 shrink-0">
      <div className="brand-mark h-9 w-9 grid place-items-center rounded-lg bg-primary text-primary-foreground">
        <Aperture className="brand-aperture" aria-hidden="true" strokeWidth={1.7} />
      </div>
      {!compact && (
        <div className="brand-copy min-w-0">
          <div className="brand-wordmark truncate">
            Cueveris
          </div>
          <div className="brand-tagline text-muted-foreground">
            Process guidance &amp; review
          </div>
        </div>
      )}
    </div>
  );
}
