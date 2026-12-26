/**
 * Loading placeholders that keep the layout steady while data arrives.
 * They are decorative (aria-hidden): keep a text status for screen readers next to them, e.g.
 *
 *   <div role="status"><span className="sr-only">{t("world.loading")}</span><Skeleton lines={3} /></div>
 *   <Skeleton width="100%" height="10rem" />          image / card block
 *   <CardGrid>{[0, 1, 2].map(i => <SkeletonCard key={i} />)}</CardGrid>
 */
import type { CSSProperties } from "react";

export interface SkeletonProps {
  width?: string;
  height?: string;
  /** Renders a paragraph of text lines instead of one block; the last line is shorter. */
  lines?: number;
  radius?: string;
  className?: string;
}

export function Skeleton({ width, height, lines, radius, className }: SkeletonProps) {
  if (lines) return <div className={"ui-skeleton-lines" + (className ? " " + className : "")} aria-hidden="true">
    {Array.from({ length: lines }, (_, index) => <span key={index} className="ui-skeleton"
      style={{ width: index === lines - 1 && lines > 1 ? "62%" : "100%" }} />)}
  </div>;
  const style: CSSProperties = { width, height, borderRadius: radius };
  return <span className={"ui-skeleton" + (className ? " " + className : "")} style={style} aria-hidden="true" />;
}

export function SkeletonCard() {
  return <div className="ui-card ui-skeleton-card" aria-hidden="true">
    <div className="ui-card-content">
      <div className="ui-card-head"><Skeleton width="var(--mark)" height="var(--mark)" radius="var(--radius)" />
        <Skeleton width="55%" height="1.1rem" /></div>
      <Skeleton lines={2} />
    </div>
  </div>;
}
