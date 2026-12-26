/**
 * Page title. Use exactly one per page, as the first child of the page.
 *
 *   <PageHeader title={t("nav.world")} back={<Link to="..">…</Link>}
 *     actions={<Button icon="plus">{t("world.newEntry")}</Button>} />
 *
 * One line: `back`, the title, `tabs`, then `actions`. There is no subtitle or line above the title on purpose; put a
 * secondary explanation in a tooltip on the control it explains. `level={2}` when the page already has an h1.
 */
import type { ReactNode } from "react";

export interface PageHeaderProps {
  title: ReactNode;
  /** The page's sections (a .ui-segmented group), beside the title. */
  tabs?: ReactNode;
  back?: ReactNode;
  actions?: ReactNode;
  level?: 1 | 2;
  /** id for the heading, to reference from aria-labelledby. */
  id?: string;
  className?: string;
}

export function PageHeader({ title, tabs, back, actions, level = 1, id, className }: PageHeaderProps) {
  const Heading = level === 1 ? "h1" : "h2";
  return <header className={"ui-page-header" + (className ? " " + className : "")}>
    {back && <div className="ui-page-header-back">{back}</div>}
    <div className="ui-page-header-title"><Heading id={id}>{title}</Heading></div>
    {tabs && <div className="ui-page-header-tabs">{tabs}</div>}
    {actions && <div className="ui-page-header-actions">{actions}</div>}
  </header>;
}
