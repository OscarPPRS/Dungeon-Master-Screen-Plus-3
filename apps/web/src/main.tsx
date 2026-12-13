import { lazy, StrictMode, Suspense, useState } from "react";
import { createRoot } from "react-dom/client";
import { Link, Navigate, RouterProvider, createBrowserRouter, useLocation, useSearchParams } from "react-router-dom";
import { ManageLayout } from "./core/layouts.js";
import { getLanguage, loadLanguage, setLanguage, t, type Language } from "./core/i18n.js";
import { LanguageChange, LanguagePicker } from "./core/LanguagePicker.js";
import { scopedLink } from "./core/campaign-scope.js";
import "./core/theme.css";

const MapPage = lazy(() => import("./features/map/MapPage.js"));

const CampaignHome = lazy(() => import("./core/CampaignHome.js"));

function Loading({ map = false }: { map?: boolean }) {
  return <p role="status">{t(map ? "map.loading" : "world.loading")}</p>;
}

function Home({ table = false }: { table?: boolean }) {
  return <Suspense fallback={<Loading />}>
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
      <LanguagePicker />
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
      { path: "tree", lazy: () => import("./features/world/tree/TreePage.js").then(({ ManageTree }) => ({ Component: ManageTree })) },
      { path: "map/*", element: <Suspense fallback={<Loading map />}><MapPage /></Suspense> },
      { path: "combat/*", lazy: async () => ({ Component: (await import("./features/combat/CombatPage.js")).default }) },
      { path: "generators/*", lazy: () => import("./features/encounters/GeneratorPages.js").then(({ ManageGenerators }) => ({ Component: ManageGenerators })) },
      { path: "sessions/*", lazy: () => import("./features/sessions/SessionsPage.js").then(({ ManageSessions }) => ({ Component: ManageSessions })) },
      { path: "reference/*", lazy: () => import("./features/reference/ReferencePage.js").then(({ ManageReference }) => ({ Component: ManageReference })) },
      { path: "party", lazy: () => import("./features/party/PartyPage.js").then(({ ManageParty }) => ({ Component: ManageParty })) },
      { path: "journal", lazy: () => import("./features/sessions/JournalPage.js").then(({ ManageJournal }) => ({ Component: ManageJournal })) },
      { path: "ai", lazy: async () => ({ Component: (await import("./features/ai/PromptsPage.js")).default }) },
      { path: "style", lazy: async () => ({ Component: (await import("./core/StyleGuide.js")).default }) },
    ],
  },
  {
    path: "/table",
    lazy: () => import("./table-mode/OfflineTableLayout.js").then(({ OfflineTableLayout }) => ({ Component: OfflineTableLayout })),
    children: [
      { index: true, element: <TableIndex /> },
      { path: "home", lazy: async () => ({ Component: (await import("./table-mode/TableHome.js")).default }) },
      { path: "map/*", element: <Suspense fallback={<Loading map />}><MapPage table /></Suspense> },
      { path: "world/:entityId?", lazy: async () => ({ Component: (await import("./features/ai/TableWorldWithAI.js")).default }) },
      { path: "tree", lazy: () => import("./features/world/tree/TreePage.js").then(({ TableTree }) => ({ Component: TableTree })) },
      { path: "generators/*", lazy: () => import("./features/encounters/GeneratorPages.js").then(({ TableGenerators }) => ({ Component: TableGenerators })) },
      { path: "ai", lazy: async () => ({ Component: (await import("./features/ai/PromptsPage.js")).default }) },
      { path: "combat/*", lazy: async () => ({ Component: (await import("./features/combat/CombatPage.js")).default }) },
      { path: "reference/*", lazy: () => import("./features/reference/ReferencePage.js").then(({ TableReference }) => ({ Component: TableReference })) },
      { path: "notes/*", lazy: () => import("./features/sessions/SessionsPage.js").then(({ TableSessions }) => ({ Component: TableSessions })) },
      { path: "party", lazy: () => import("./features/party/PartyPage.js").then(({ TableParty }) => ({ Component: TableParty })) },
      { path: "journal", lazy: () => import("./features/sessions/JournalPage.js").then(({ TableJournal }) => ({ Component: TableJournal })) },
    ],
  },
]);

function App() {
  const [language, updateLanguage] = useState(getLanguage);

  function changeLanguage(next: Language) {
    void loadLanguage(next).then(() => {
      setLanguage(next);
      updateLanguage(next);
    });
  }

  // Recreate the route views together because their catalog reads are synchronous.
  return <LanguageChange.Provider value={changeLanguage}>
    <RouterProvider key={language} router={router} />
  </LanguageChange.Provider>;
}

document.documentElement.lang = getLanguage();
void loadLanguage(getLanguage()).finally(() => createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
));
