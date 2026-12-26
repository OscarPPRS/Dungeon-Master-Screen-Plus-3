/**
 * Cards and the responsive grid that lays them out.
 *
 *   const [view, setView] = useViewMode("world.directory");
 *   <ViewToggle value={view} onChange={setView} />
 *   <CardGrid view={view} as="ul">
 *     {entries.map(entry => <Card key={entry.id} as="li" interactive entity={entry.type}
 *       icon={entityIcon(entry.type)} image={photoUrl} cover={view === "cards"}
 *       title={<Link className="ui-card-link" to={…}>{entry.name}</Link>} meta={entry.parentName} />)}
 *   </CardGrid>
 *
 * Put the card's main link in `title` with className="ui-card-link": it stretches over the whole card, so the
 * card is one big target while other buttons inside stay clickable (they sit above it). Don't nest links.
 * `icon` and `image` share one slot (see Mark): the photo stands in for the icon, it is never added to it.
 * `entity` tints that slot with the entity colour; `selected` marks the current item.
 */
import type { CSSProperties, HTMLAttributes, ReactNode } from "react";
import type { EntityType } from "@dmsp/shared";
import type { IconName } from "./Icon.js";
import { Mark } from "./Mark.js";
import type { ViewMode } from "./ViewToggle.js";

export interface CardProps extends Omit<HTMLAttributes<HTMLElement>, "title"> {
  as?: "article" | "section" | "div" | "li";
  title?: ReactNode;
  /** Secondary line under the title (type, source, date…). */
  meta?: ReactNode;
  icon?: IconName;
  /** Photo that takes the icon's place; the icon comes back if it fails to load. */
  image?: string;
  /** Shows the photo or icon large, across the top of the card. */
  cover?: boolean;
  entity?: EntityType;
  /** Bottom row for actions or chips. */
  footer?: ReactNode;
  interactive?: boolean;
  selected?: boolean;
  headingLevel?: 2 | 3 | 4;
}

export function Card({
  as: Tag = "article", title, meta, icon, image, cover, entity, footer, interactive, selected, headingLevel = 3,
  className, children, ...rest
}: CardProps) {
  const Heading = `h${headingLevel}` as const;
  const mark = icon && <Mark icon={icon} image={image} entity={entity} />;
  return <Tag className={["ui-card", interactive && "is-interactive", selected && "is-selected", className]
    .filter(Boolean).join(" ")} aria-current={selected ? "true" : undefined} {...rest}>
    {cover && mark}
    <div className="ui-card-content">
      {(title || mark) && <div className="ui-card-head">
        {!cover && mark}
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
  /** list = one per row, compact; cards = as many columns as fit. Default "cards". */
  view?: ViewMode;
  /** Minimum column width in cards view (default 17rem). */
  min?: string;
  /** Animate children in with a stagger (children need style --i). Default true. */
  animate?: boolean;
}

export function CardGrid({ as: Tag = "div", view = "cards", min, animate = true, className, style, ...rest }: CardGridProps) {
  return <Tag className={"ui-card-grid" + (animate ? " anim-list" : "") + (className ? " " + className : "")}
    data-view={view} style={min ? { "--card-min": min, ...style } as CSSProperties : style} {...rest} />;
}
