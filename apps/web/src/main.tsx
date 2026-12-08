import { StrictMode } from "react";
import { lazy as lazyMapPage, Suspense as MapSuspense } from "react";
import { createRoot } from "react-dom/client";
import { Link, Navigate, RouterProvider, createBrowserRouter } from "react-router-dom";
import { ManageLayout, Placeholder, TableLayout } from "./core/layouts.js";
import { t } from "./core/i18n.js";
import "./core/theme.css";

const MapPage = lazyMapPage(() => import("./features/map/MapPage.js"));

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
      { path: "campaigns", lazy: async () => ({ Component: (await import("./features/world/CampaignsPage.js")).default }) },
      { path: "world/:entityId?", lazy: async () => ({ Component: (await import("./features/world/WorldPage.js")).default }) },
      { path: "map/*", element: <MapSuspense fallback={<p role="status">{t("map.loading")}</p>}><MapPage /></MapSuspense> },
      { path: "sessions/*", element: <Placeholder title="nav.sessions" /> },
      { path: "generators/world", lazy: async () => ({ Component: (await import("./features/generate/WorldGeneratorPage.js")).default }) },
      { path: "generators/*", lazy: () => import("./features/tables/TablesPage.js").then(({ ManageTables }) => ({ Component: ManageTables })) },
      { path: "reference/*", lazy: () => import("./features/reference/ReferencePage.js").then(({ ManageReference }) => ({ Component: ManageReference })) },
    ],
  },
  {
    path: "/table",
    element: <TableLayout />,
    children: [
      { index: true, element: <Navigate to="map" replace /> },
      { path: "map/*", element: <MapSuspense fallback={<p role="status">{t("map.loading")}</p>}><MapPage table /></MapSuspense> },
      { path: "generators/world", lazy: async () => ({ Component: (await import("./features/generate/WorldGeneratorPage.js")).default }) },
      { path: "generators/*", lazy: () => import("./features/tables/TablesPage.js").then(({ TableTables }) => ({ Component: TableTables })) },
      { path: "combat/*", lazy: async () => ({ Component: (await import("./features/combat/CombatPage.js")).default }) },
      { path: "reference/*", lazy: () => import("./features/reference/ReferencePage.js").then(({ TableReference }) => ({ Component: TableReference })) },
      { path: "notes/*", element: <Placeholder title="nav.notes" /> },
    ],
  },
]);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
