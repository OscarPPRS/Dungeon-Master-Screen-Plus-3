import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Link, Navigate, RouterProvider, createBrowserRouter } from "react-router-dom";
import { ManageLayout, Placeholder, TableLayout } from "./core/layouts.js";
import { t } from "./core/i18n.js";
import "./core/theme.css";

function ModeChooser() {
  return (
    <div className="chooser">
      <h1>{t("app.title")}</h1>
      <div className="modes">
        <Link to="/manage"><strong>{t("mode.manage")}</strong>{t("mode.manage.hint")}</Link>
        <Link to="/table"><strong>{t("mode.table")}</strong>{t("mode.table.hint")}</Link>
      </div>
    </div>
  );
}

/** Route tree. Each feature agent replaces its Placeholder with its own route module. */
const router = createBrowserRouter([
  { path: "/", element: <ModeChooser /> },
  {
    path: "/manage",
    element: <ManageLayout />,
    children: [
      { index: true, element: <Navigate to="campaigns" replace /> },
      { path: "campaigns", element: <Placeholder title="nav.campaigns" /> },
      { path: "world/*", element: <Placeholder title="nav.world" /> },
      { path: "map/*", element: <Placeholder title="nav.map" /> },
      { path: "sessions/*", element: <Placeholder title="nav.sessions" /> },
      { path: "generators/*", element: <Placeholder title="nav.generators" /> },
      { path: "reference/*", element: <Placeholder title="nav.reference" /> },
    ],
  },
  {
    path: "/table",
    element: <TableLayout />,
    children: [
      { index: true, element: <Navigate to="map" replace /> },
      { path: "map/*", element: <Placeholder title="nav.map" /> },
      { path: "combat/*", element: <Placeholder title="nav.combat" /> },
      { path: "generators/*", element: <Placeholder title="nav.generators" /> },
      { path: "reference/*", element: <Placeholder title="nav.reference" /> },
      { path: "notes/*", element: <Placeholder title="nav.notes" /> },
    ],
  },
]);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
