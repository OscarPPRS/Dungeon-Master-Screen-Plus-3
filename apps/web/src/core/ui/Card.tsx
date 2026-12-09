/**
 * Cards and the responsive grid that lays them out.
 *
 *   const [view, setView] = useViewMode("world.directory");
 *   <ViewToggle value={view} onChange={setView} />
 *   <CardGrid view={view} as="ul">
 *     {entries.map((entry, i) => <Card key={entry.id} as="li" interactive entity={entry.type}
 *       icon={entityIcon(entry.type)} title={<Link className="ui-card-link" to={…}>{entry.name}</Link>}
 *       meta={t(`world.type.${entry.type}`)} style={{ "--i": i } as CSSProperties}>
 *       {entry.summary}
 *     </Card>)}
 *   </CardGrid>
 *
 * Put the card's main link in `title` with className="ui-card-link": it stretches over the whole card, so the
 * card is one big target while other buttons inside stay clickable (they sit above it). Don't nest links.
 * `entity` tints the icon and top edge with the entity colour; `selected` marks the current item.
 */
import type { CSSProperties, HTMLAttributes, ReactNode } from "react";
import type { EntityType } from "@dmsp/shared";
import { Icon, type IconName } from "./Icon.js";
import type { ViewMode } from "./ViewToggle.js";

export interface CardProps extends Omit<HTMLAttributes<HTMLElement>, "title"> {
  as?: "article" | "section" | "div" | "li";
  title?: ReactNode;
  /** Secondary line under the title (type, source, date…). */
  meta?: ReactNode;
  icon?: IconName;
  entity?: EntityType;
  /** Image or other media shown at the top (cards/grid) or start (list). */
  media?: ReactNode;
  /** Bottom row for actions or chips. */
  footer?: ReactNode;
  interactive?: boolean;
  selected?: boolean;
  headingLevel?: 2 | 3 | 4;
}

export function Card({
  as: Tag = "article", title, meta, icon, entity, media, footer, interactive, selected, headingLevel = 3,
  className, children, style, ...rest
}: CardProps) {
  const Heading = `h${headingLevel}` as const;
  const entityStyle = entity ? { "--card-tone": `var(--entity-${entity})`, ...style } as CSSProperties : style;
  return <Tag className={["ui-card", interactive && "is-interactive", selected && "is-selected", entity && "has-tone", className]
    .filter(Boolean).join(" ")} style={entityStyle} aria-current={selected ? "true" : undefined} {...rest}>
    {media && <div className="ui-card-media">{media}</div>}
    <div className="ui-card-content">
      {(title || icon) && <div className="ui-card-head">
        {icon && <span className="ui-card-icon"><Icon name={icon} /></span>}
        <div className="ui-card-titles">
          {title && <Heading className="ui-card-title">{title}</Heading>}
          {meta && <p className="ui-card-meta">{meta}</p>}
        </div>
      </div>}
      {children && <div className="ui-card-body">{children}</div>}
      {footer && <div className="ui-card-footer">{footer}</div>}
    </div>
  </Tag>;
}

export interface CardGridProps extends HTMLAttributes<HTMLElement> {
  as?: "div" | "ul" | "ol" | "section";
  /** list = one per row, compact; cards = large cards; grid = small tiles. Default "cards". */
  view?: ViewMode;
  /** Minimum column width in cards view (default 17rem) — grid view uses half of it. */
  min?: string;
  /** Animate children in with a stagger (children need style --i). Default true. */
  animate?: boolean;
}

export function CardGrid({ as: Tag = "div", view = "cards", min, animate = true, className, style, ...rest }: CardGridProps) {
  return <Tag className={"ui-card-grid" + (animate ? " anim-list" : "") + (className ? " " + className : "")}
    data-view={view} style={min ? { "--card-min": min, ...style } as CSSProperties : style} {...rest} />;
}
