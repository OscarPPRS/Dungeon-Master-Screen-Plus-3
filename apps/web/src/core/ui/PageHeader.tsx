/**
 * Page title block. Use exactly one per page, as the first child of the page.
 *
 *   <PageHeader icon="world" title={t("nav.world")} subtitle={t("world.hint")}
 *     back={<Link to="..">…</Link>} actions={<Button icon="plus">{t("world.new")}</Button>} />
 *
 * The title is centred between the optional `back` slot (start) and `actions` (end) on wide screens and stacks
 * on narrow ones, so every page lines up the same way in Manage and Table. `align="start"` left-aligns it for
 * dense tool pages. `level={2}` when the page already has an h1 (e.g. a panel inside a page).
 */
import type { ReactNode } from "react";
import { Icon, type IconName } from "./Icon.js";

export interface PageHeaderProps {
  title: ReactNode;
  subtitle?: ReactNode;
  /** Small caps line above the title (context such as the campaign or mode). */
  eyebrow?: ReactNode;
  icon?: IconName;
  back?: ReactNode;
  actions?: ReactNode;
  align?: "center" | "start";
  level?: 1 | 2;
  /** id for the heading, to reference from aria-labelledby. */
  id?: string;
  className?: string;
}

export function PageHeader({
  title, subtitle, eyebrow, icon, back, actions, align = "center", level = 1, id, className,
}: PageHeaderProps) {
  const Heading = level === 1 ? "h1" : "h2";
  return <header className={"ui-page-header" + (align === "start" ? " is-start" : "") + (className ? " " + className : "")}>
    <div className="ui-page-header-back">{back}</div>
    <div className="ui-page-header-title">
      {eyebrow && <p className="ui-eyebrow">{eyebrow}</p>}
      <Heading id={id}>{icon && <Icon name={icon} className="ui-page-header-icon" />}<span>{title}</span></Heading>
      {subtitle && <p className="ui-page-header-subtitle">{subtitle}</p>}
    </div>
    <div className="ui-page-header-actions">{actions}</div>
  </header>;
}
