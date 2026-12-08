import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { Link, Navigate, RouterProvider, createBrowserRouter, useLocation, useSearchParams } from "react-router-dom";
import { ManageLayout } from "./core/layouts.js";
import { OfflineTableLayout } from "./table-mode/OfflineTableLayout.js";
import { t } from "./core/i18n.js";
import { scopedLink } from "./core/campaign-scope.js";
import "./core/theme.css";

const MapPage = lazy(() => import("./features/map/MapPage.js"));

const CampaignHome = lazy(() => import("./core/CampaignHome.js"));

function Home({ table = false }: { table?: boolean }) {
  return <Suspense fallback={<p role="status">{t("world.loading")}</p>}>
    <CampaignHome mode={table ? "table" : "manage"} />
  </Suspense>;
}

function TableIndex() {
  const { search, hash } = useLocation();
  return <Navigate to={{ pathname: "/table/map", search, hash }} replace />;
}

function ModeChooser() {
  const [params] = useSearchParams();
  const scope = { campaignId: params.get("campaign"), sessionId: params.get("session") };
  return (
    <div className="chooser">
      <h1>{t("app.title")}</h1>
      <div className="modes">
        <Link to={scopedLink("/manage", scope)}><strong>{t("mode.manage")}</strong>{t("mode.manage.hint")}</Link>
        <Link to={scopedLink("/table/home", scope)}><strong>{t("mode.table")}</strong>{t("mode.table.hint")}</Link>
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
      { index: true, element: <Home /> },
      { path: "campaigns", lazy: async () => ({ Component: (await import("./features/world/CampaignsPage.js")).default }) },
      { path: "world/:entityId?", lazy: async () => ({ Component: (await import("./features/world/WorldPage.js")).default }) },
      { path: "map/*", element: <Suspense fallback={<p role="status">{t("map.loading")}</p>}><MapPage /></Suspense> },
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
      { index: true, element: <TableIndex /> },
      { path: "home", element: <Home table /> },
      { path: "map/*", element: <Suspense fallback={<p role="status">{t("map.loading")}</p>}><MapPage table /></Suspense> },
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
