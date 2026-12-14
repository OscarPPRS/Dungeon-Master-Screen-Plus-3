import { useEffect, useRef } from "react";
import { t, type MessageKey } from "./i18n.js";
import { Icon, IconButton } from "./ui/index.js";

const GLOBAL_KEYS: readonly [string[], MessageKey][] = [
  [["Ctrl+K", "/"], "shortcuts.commandPalette"],
  [["d"], "shortcuts.diceTray"],
  [["?"], "shortcuts.help"],
];

const NAV_CHORDS: readonly [string[], MessageKey][] = [
  [["g", "h"], "nav.home"],
  [["g", "m"], "nav.map"],
  [["g", "s"], "shortcuts.sessionsOrNotes"],
  [["g", "c"], "nav.combat"],
  [["g", "t"], "nav.tree"],
  [["g", "w"], "nav.world"],
  [["g", "r"], "nav.reference"],
];

export default function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => { element.close(); };
  }, []);

  return <dialog ref={dialog} className="shell-search shell-shortcuts anim-dialog" aria-labelledby="shell-shortcuts-title"
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => { if (event.target === dialog.current) onClose(); }}
    onKeyDown={event => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onClose();
    }}>
    <header>
      <h2 id="shell-shortcuts-title"><Icon name="keyboard" />{t("shortcuts.title")}</h2>
      <IconButton icon="close" label={t("combat.close")} onClick={onClose} />
    </header>
    <div className="shell-shortcuts-body">
      <section>
        <h3>{t("shortcuts.general")}</h3>
        <dl className="shell-shortcuts-list">
          {GLOBAL_KEYS.map(([keys, label]) => <div key={label}>
            <dt>{t(label)}</dt>
            <dd>{keys.map(key => <kbd key={key}>{key}</kbd>)}</dd>
          </div>)}
        </dl>
      </section>
      <section>
        <h3>{t("shortcuts.navigation")}</h3>
        <dl className="shell-shortcuts-list">
          {NAV_CHORDS.map(([keys, label]) => <div key={label}>
            <dt>{t(label)}</dt>
            <dd>{keys.map((key, index) => <span key={key}>{index > 0 && " "}<kbd>{key}</kbd></span>)}</dd>
          </div>)}
        </dl>
      </section>
    </div>
  </dialog>;
}
