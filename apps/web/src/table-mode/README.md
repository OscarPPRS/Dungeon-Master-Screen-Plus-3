# Table offline preparation

The production web build includes an installable Table app. Deploy `apps/web/dist` at the origin root, serve `/table-worker.js` as JavaScript and `/table.webmanifest` as a manifest, and serve `index.html` for direct SPA routes, including `/table/*`. Forward `/api/*` to Fastify on the same origin. Serve the built assets verbatim. Keep the HTML and worker revalidatable and deploy the output together.

Open the production app in Chrome on the tablet using a trusted HTTPS address. Under **Offline preparation**, select **Prepare Table app**. When the files are verified, install from the app or the browser menu. To verify again, select **Check saved app files**. If the browser evicts files, prepare again while connected. After an application update, close open app tabs and windows to let the new worker take over.

Plain HTTP on the LAN supports connected use. It requires a trusted HTTPS deployment before the tablet can prepare or install the offline app. Loopback HTTP is suitable for testing the production build on the host computer.

The worker caches production HTML, icons, manifest and generated static assets by build. It serves the cached entry point for Table navigations, including deep links. API calls, campaign media, book data and writes are outside its scope of caching. Existing feature requests can therefore show connection errors while their Table routes open offline.

## T1 integration

The Table layout connects the provider in `campaign-data.ts`. Preparing a selection downloads the campaign snapshot to IndexedDB. Notes can read the stored campaign and sessions after losing the server. Select and prepare each campaign while connected before using its notes offline. The other Table features still require the server, including opening world links from saved notes, and the session outbox has no editing UI in Table mode yet.

Wrap the Table layout in `TableDataPreparationContext.Provider` with an implementation from T1. The UI derives the scope from the current `campaign` query parameter or existing selected campaign, and the explicit `session` parameter in Notes when present.

- `inspect(scope, signal)` reads durable local availability and works offline. Report `ready` only if Table feature readers can actually access the required data for that scope offline. Report `missing` if the data is absent or partial.
- `prepare(scope)` downloads the selected scope through T1 while connected. Reject on failure and let the next inspection establish whether the data is usable.
- `subscribe(scope, onChange)` notifies the UI when availability or progress changes. Return a cleanup callback. While preparing, report a percent from 0 to 100 if measurable.

The provider also owns connecting the feature readers to local data. With no provider, the UI explicitly reports that offline campaign and session downloads are unavailable.
