/**
 * Shown when a list or page has nothing yet. Say what is missing and offer the next step.
 *
 *   <EmptyState icon="map" title={t("map.noMaps")} action={<Button variant="primary" icon="plus">{t("map.create")}</Button>}>
 *     {t("map.noMapsHint")}
 *   </EmptyState>
 *
 * `compact` for use inside panels and sidebars. `titleAs="h1"`/"h2" when the empty state is the page's heading.
 */
import type { ReactNode } from "react";
import { Icon, type IconName } from "./Icon.js";

export interface EmptyStateProps {
  title: ReactNode;
  icon?: IconName;
  children?: ReactNode;
  action?: ReactNode;
  compact?: boolean;
  titleAs?: "p" | "h1" | "h2" | "h3";
  className?: string;
}

export function EmptyState({ title, icon = "compass", children, action, compact, titleAs: Title = "p", className }: EmptyStateProps) {
  return <div className={"ui-empty anim-rise" + (compact ? " is-compact" : "") + (className ? " " + className : "")}>
    <span className="ui-empty-seal"><Icon name={icon} /></span>
    <Title className="ui-empty-title">{title}</Title>
    {children && <div className="ui-empty-text">{children}</div>}
    {action && <div className="ui-empty-action">{action}</div>}
  </div>;
}
