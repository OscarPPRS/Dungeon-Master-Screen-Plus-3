import { t } from "../../core/i18n.js";
import { Button, Card } from "../../core/ui/index.js";
import { freshRecord } from "../map/requests.js";
import type { Encounter } from "./model.js";

/** Shown when the server no longer has a fight that was edited here: its changes can never be sent. */
export function DeletedEncounter({ encounter, saveCopy, remove }: {
  encounter: Encounter; saveCopy: (copy: Encounter) => void; remove: () => void;
}) {
  return <Card title={t("combat.deletedElsewhere")} icon="warning">
    <div className="combat-row" role="alert">
      <Button icon="copy" onClick={() => saveCopy({ ...encounter, ...freshRecord() })}>{t("combat.saveCopy")}</Button>
      <Button variant="danger" icon="delete" onClick={remove}>{t("combat.delete")}</Button>
    </div>
  </Card>;
}
