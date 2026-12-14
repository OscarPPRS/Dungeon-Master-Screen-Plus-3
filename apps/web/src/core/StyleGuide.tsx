/**
 * Living style guide at /manage/style (lazy, not in the navigation). Feature work uses it as the reference for
 * tokens, both themes, icons and every shared primitive. Keep it in sync when core/ui changes.
 */
import { useState, type CSSProperties, type ReactNode } from "react";
import { ENTITY_TYPES, type EntityType } from "@dmsp/shared";
import { t } from "./i18n.js";
import {
  Badge, Button, Card, CardGrid, Chip, DragHandle, EmptyState, Icon, IconButton, PageHeader, Skeleton, SkeletonCard,
  Sortable, ThemeToggle, ViewToggle, arrayMove, entityIcon, iconNames, useConfirm, useTheme, useToast, useViewMode,
} from "./ui/index.js";
import "./style-guide.css";

const surfaceTokens = ["--bg", "--rail", "--surface", "--surface-2", "--surface-3", "--border", "--border-strong",
  "--border-control", "--text", "--text-muted", "--text-faint", "--accent", "--accent-hover", "--on-accent", "--focus"];
const stateTokens = ["--danger", "--danger-solid", "--ok", "--warning", "--info", "--crimson", "--verdigris", "--brass", "--leather"];
const textureTokens = ["--texture-page", "--texture-rail", "--texture-surface", "--texture-raised"];
const motionTokens = ["--ease-out", "--ease-in", "--ease-in-out", "--ease-spring", "--dur-fast", "--dur-normal", "--dur-slow", "--stagger"];
const animations = ["anim-fade", "anim-rise", "anim-slide-end", "anim-slide-up", "anim-pop"];

function Section({ id, title, icon, children }: { id: string; title: string; icon: Parameters<typeof Icon>[0]["name"]; children: ReactNode }) {
  return <section className="style-section" aria-labelledby={"style-" + id}>
    <h2 id={"style-" + id}><Icon name={icon} />{title}</h2>
    {children}
  </section>;
}

function Swatch({ token }: { token: string }) {
  return <li className="style-swatch">
    <span style={{ background: `var(${token})` }} />
    <code>{token}</code>
  </li>;
}

export default function StyleGuide() {
  const [theme, setTheme] = useTheme();
  const [view, setView] = useViewMode("style-guide");
  const [replay, setReplay] = useState(0);
  const [order, setOrder] = useState<EntityType[]>(["location", "npc", "faction", "shop", "item"]);
  const [tiles, setTiles] = useState<IconNameList>(["dice", "sword", "shield", "heart", "skull", "crown", "scroll", "gem"]);
  const [tags, setTags] = useState(["harbour", "smugglers", "night market"]);
  const [filter, setFilter] = useState(true);
  const toast = useToast();
  const [confirmDialog, confirm] = useConfirm();
  const label = (type: EntityType) => t(`world.type.${type}`);

  return <div className="style-guide">
    <PageHeader icon="palette" title={t("style.title")} subtitle={t("style.subtitle")} eyebrow="UI v2"
      actions={<>
        <div className="ui-segmented" role="group" aria-label={t("ui.theme.cycle")}>
          <IconButton icon="moon" label={t("ui.theme.toOled")} pressed={theme === "oled"} onClick={() => setTheme("oled")} />
          <IconButton icon="palette" label={t("ui.theme.toLeather")} pressed={theme === "leather"} onClick={() => setTheme("leather")} />
          <IconButton icon="sun" label={t("ui.theme.toParchment")} pressed={theme === "parchment"} onClick={() => setTheme("parchment")} />
        </div>
        <ThemeToggle />
      </>} />

    <nav className="style-toc" aria-label={t("style.title")}>
      {[["colors", t("style.colors")], ["textures", t("style.textures")], ["type", t("style.type")], ["motion", t("style.motion")],
        ["icons", t("style.icons")], ["buttons", t("style.buttons")], ["cards", t("style.cards")], ["chips", t("style.chips")],
        ["feedback", t("style.feedback")], ["sortable", t("style.sortable")]]
        .map(([id, name]) => <a key={id} href={"#style-" + id}>{name}</a>)}
    </nav>

    <Section id="colors" title={t("style.colors")} icon="palette">
      <h3>{t("style.surfaces")}</h3>
      <ul className="style-swatches">{surfaceTokens.map(token => <Swatch key={token} token={token} />)}</ul>
      <h3>{t("style.states")}</h3>
      <ul className="style-swatches">{stateTokens.map(token => <Swatch key={token} token={token} />)}</ul>
      <div className="style-row">
        {(["danger", "ok", "warning", "info"] as const).map(tone => <p key={tone} className="style-state"
          style={{ "--tone": `var(--${tone})`, "--tone-bg": `var(--${tone}-bg)` } as CSSProperties}>
          <Icon name={tone === "danger" ? "error" : tone === "ok" ? "success" : tone === "warning" ? "warning" : "info"} />
          <code>--{tone} / --{tone}-bg</code>
        </p>)}
      </div>
      <h3>{t("style.entities")}</h3>
      <ul className="style-swatches">{ENTITY_TYPES.map(type => <li key={type} className="style-swatch">
        <span style={{ background: `var(--entity-${type})` }} />
        <code>--entity-{type}</code>
        <Chip entity={type}>{label(type)}</Chip>
        <code>entityIcon → {entityIcon(type)}</code>
      </li>)}</ul>
    </Section>

    <Section id="textures" title={t("style.textures")} icon="mountain">
      <ul className="style-textures">{textureTokens.map(token => <li key={token}
        style={{ background: `var(${token}), var(${token === "--texture-rail" ? "--rail" : token === "--texture-page" ? "--bg" : "--surface"})` }}>
        <code>{token}</code>
      </li>)}</ul>
    </Section>

    <Section id="type" title={t("style.type")} icon="scroll">
      <p className="ui-eyebrow">--font-tiny · eyebrow</p>
      <p className="style-hero">{t("app.title")}</p>
      <p className="style-title">{t("style.typeSample")}</p>
      <p className="style-heading">{t("style.typeSample")}</p>
      <p>{t("style.typeSample")}</p>
      <p className="style-muted">{t("style.typeSample")}</p>
      <code>--font-display · --font-hero · --font-title · --font-heading · --font · --font-small</code>
    </Section>

    <Section id="motion" title={t("style.motion")} icon="ai">
      <ul className="style-tokens">{motionTokens.map(token => <li key={token}><code>{token}</code></li>)}</ul>
      <Button icon="undo" onClick={() => setReplay(value => value + 1)}>{t("style.motionReplay")}</Button>
      <div className="style-row" key={replay}>
        {animations.map(name => <div key={name} className={"style-motion " + name}><code>.{name}</code></div>)}
        <ul className="style-motion-list anim-list">{[0, 1, 2, 3].map(i => <li key={i} style={{ "--i": i } as CSSProperties}><code>.anim-list</code></li>)}</ul>
      </div>
    </Section>

    <Section id="icons" title={t("style.icons")} icon="gem">
      <ul className="style-icons">{iconNames.map(name => <li key={name}><Icon name={name} size={24} /><code>{name}</code></li>)}</ul>
    </Section>

    <Section id="buttons" title={t("style.buttons")} icon="sword">
      <div className="style-row">
        <Button variant="primary" icon="save">{t("style.primary")}</Button>
        <Button icon="edit">{t("style.secondary")}</Button>
        <Button variant="ghost" icon="filter">{t("style.ghost")}</Button>
        <Button variant="danger" icon="delete">{t("style.danger")}</Button>
        <Button disabled icon="lock">{t("style.secondary")}</Button>
      </div>
      <div className="style-row">
        <IconButton icon="edit" label="edit" />
        <IconButton icon="delete" label="delete" variant="secondary" />
        <IconButton icon="plus" label="plus" variant="primary" />
        <IconButton icon="eye" label="eye" pressed />
        <IconButton icon="more" label="more" />
        <ViewToggle value={view} onChange={setView} />
      </div>
    </Section>

    <Section id="cards" title={t("style.cards")} icon="cards">
      <ViewToggle value={view} onChange={setView} />
      <CardGrid view={view} as="ul" key={view}>
        {ENTITY_TYPES.map((type, index) => <Card key={type} as="li" interactive entity={type} icon={entityIcon(type)}
          selected={index === 1} style={{ "--i": index } as CSSProperties}
          title={<a className="ui-card-link" href="#style-cards">{label(type)}</a>} meta={t("style.cardMeta")}
          footer={<><Chip entity={type}>{label(type)}</Chip><IconButton icon="edit" label="edit" /></>}>
          <p>{t("style.cardBody")}</p>
        </Card>)}
        <SkeletonCard />
      </CardGrid>
    </Section>

    <Section id="chips" title={t("style.chips")} icon="flag">
      <div className="style-row">
        {(["neutral", "accent", "danger", "ok", "warning", "info"] as const).map(tone => <Badge key={tone} tone={tone}>{tone}</Badge>)}
        <Badge tone="danger" icon="heart">7 / 22</Badge>
      </div>
      <div className="style-row">
        {ENTITY_TYPES.map(type => <Chip key={type} entity={type}>{label(type)}</Chip>)}
      </div>
      <div className="style-row">
        {tags.map(tag => <Chip key={tag} icon="pin" onRemove={() => setTags(list => list.filter(item => item !== tag))}>{tag}</Chip>)}
        <Chip icon="filter" selected={filter} onClick={() => setFilter(value => !value)}>{t("ui.view.cards")}</Chip>
      </div>
    </Section>

    <Section id="feedback" title={t("style.feedback")} icon="info">
      <div className="style-row">
        <Button icon="success" onClick={() => toast.success(t("style.toastSuccess"))}>success</Button>
        <Button icon="error" onClick={() => toast.error(t("style.toastError"))}>error</Button>
        <Button icon="info" onClick={() => toast.info(t("style.toastInfo"), { action: { label: t("ui.confirm.ok"), onClick: () => undefined } })}>info</Button>
        <Button variant="danger" icon="delete" onClick={async () => {
          const ok = await confirm({ title: t("style.confirm"), message: t("style.confirmText"), tone: "danger", confirmLabel: t("style.danger") });
          toast.info(t(ok ? "style.confirmed" : "style.cancelled"));
        }}>ConfirmDialog</Button>
      </div>
      <EmptyState icon="map" title={t("style.empty")} action={<Button variant="primary" icon="plus">{t("style.primary")}</Button>}>
        <p>{t("style.emptyText")}</p>
      </EmptyState>
      <h3>{t("style.skeleton")}</h3>
      <div className="style-skeletons"><Skeleton width="12rem" height="1.4rem" /><Skeleton lines={3} /><Skeleton width="100%" height="5rem" radius="var(--radius-lg)" /></div>
      {confirmDialog}
    </Section>

    <Section id="sortable" title={t("style.sortable")} icon="drag-handle">
      <p className="style-muted">{t("style.sortableHint")}</p>
      <Sortable items={order} getKey={type => type} getLabel={label} aria-label={t("style.sortable")}
        onReorder={(from, to) => setOrder(list => arrayMove(list, from, to))}
        renderItem={(type, { handle }) => <div className="style-sortable-row">
          <DragHandle {...handle} />
          <Chip entity={type}>{label(type)}</Chip>
        </div>} />
      <Sortable axis="grid" items={tiles} getKey={name => name} aria-label={t("style.icons")} className="style-sortable-grid"
        onReorder={(from, to) => setTiles(list => arrayMove(list, from, to))}
        renderItem={(name, { handle }) => <div className="style-sortable-tile">
          <Icon name={name} size={28} /><code>{name}</code><DragHandle {...handle} />
        </div>} />
    </Section>
  </div>;
}

type IconNameList = Array<Parameters<typeof Icon>[0]["name"]>;
