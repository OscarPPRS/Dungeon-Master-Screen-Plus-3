import { t } from "../../core/i18n.js";
import { ROUTES, type BookRecord } from "@dmsp/shared";
import { useBookRequest } from "./useBookRequest.js";
import { BookView } from "./BookView.js";
import "./reference.css";

export function LinkedRecord({ reference, onRef }: {
  reference: string;
  onRef: (reference: string, label: string) => void;
}) {
  const request = useBookRequest<BookRecord>(`${ROUTES.book}/record?${new URLSearchParams({ ref: reference })}`);
  if (request?.error) return <p role="alert">{request.error}</p>;
  if (!request?.data) return <p role="status">{t("reference.loading")}</p>;
  return <BookView record={request.data} onRef={onRef} />;
}
