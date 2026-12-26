import { useContext } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { t } from "../core/i18n.js";
import { TableConnection } from "./shell-client.js";

/** Where the installed app starts: the map, or Home when the server the map needs is out of reach. */
export default function TableIndex() {
  const { search, hash } = useLocation();
  const connection = useContext(TableConnection);
  if (connection === "checking") return <p role="status">{t("tableOffline.connection.checking")}</p>;
  return <Navigate to={{ pathname: connection === "online" ? "/table/map" : "/table/home", search, hash }} replace />;
}
