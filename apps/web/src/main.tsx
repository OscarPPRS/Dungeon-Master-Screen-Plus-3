import { StrictMode } from "react";
import { lazy as lazyMapPage, Suspense as MapSuspense } from "react";
import { createRoot } from "react-dom/client";
import { Link, Navigate, RouterProvider, createBrowserRouter } from "react-router-dom";
import { ManageLayout } from "./core/layouts.js";
import { OfflineTableLayout } from "./table-mode/OfflineTableLayout.js";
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
      { path: "generators/*", lazy: () => import("./features/encounters/GeneratorPages.js").then(({ ManageGenerators }) => ({ Component: ManageGenerators })) },
      { path: "generators/world", lazy: async () => ({ Component: (await import("./features/generate/WorldGeneratorPage.js")).default }) },
      { path: "sessions/*", lazy: () => import("./features/sessions/SessionsPage.js").then(({ ManageSessions }) => ({ Component: ManageSessions })) },
      { path: "reference/*", lazy: () => import("./features/reference/ReferencePage.js").then(({ ManageReference }) => ({ Component: ManageReference })) },
      { path: "ai", lazy: async () => ({ Component: (await import("./features/ai/PromptsPage.js")).default }) },
    ],
  },
  {
    path: "/table",
    element: <OfflineTableLayout />,
    children: [
      { index: true, element: <Navigate to="map" replace /> },
      { path: "map/*", element: <MapSuspense fallback={<p role="status">{t("map.loading")}</p>}><MapPage table /></MapSuspense> },
      { path: "world/:entityId?", lazy: async () => ({ Component: (await import("./features/world/TableWorldPage.js")).default }) },
      { path: "generators/*", lazy: () => import("./features/encounters/GeneratorPages.js").then(({ TableGenerators }) => ({ Component: TableGenerators })) },
      { path: "generators/world", lazy: () => import("./features/generate/WorldGeneratorPage.js").then(({ TableWorldGenerator }) => ({ Component: TableWorldGenerator })) },
      { path: "combat/*", lazy: async () => ({ Component: (await import("./features/combat/CombatPage.js")).default }) },
      { path: "reference/*", lazy: () => import("./features/reference/ReferencePage.js").then(({ TableReference }) => ({ Component: TableReference })) },
      { path: "notes/*", lazy: () => import("./features/sessions/SessionsPage.js").then(({ TableSessions }) => ({ Component: TableSessions })) },
    ],
  },
]);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
