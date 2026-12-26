# Table offline preparation

The production web build includes an installable Table app. Deploy `apps/web/dist` at the origin root, serve `/table-worker.js` as JavaScript and `/table.webmanifest` as a manifest, and serve `index.html` for direct SPA routes, including `/table/*`. Forward `/api/*` to Fastify on the same origin. Serve the built assets verbatim. Keep the HTML and worker revalidatable and deploy the output together.

Open the production app in Chrome on the tablet using a trusted HTTPS address. Under **Offline preparation**, select **Prepare Table app**. When the files are verified, install from the app or the browser menu. To verify again, select **Check saved app files**. If the browser evicts files, prepare again while connected. After an application update, close open app tabs and windows to let the new worker take over.

Plain HTTP on the LAN supports connected use. It requires a trusted HTTPS deployment before the tablet can prepare or install the offline app. Loopback HTTP is suitable for testing the production build on the host computer.

The worker caches production HTML, icons, manifest and generated static assets by build. It serves the cached entry point for Table navigations, including deep links. Campaign media and API writes are outside the shell cache. Campaign preparation separately saves up to 12 MiB of resolved roster and linked prep creatures, conditions, quick rules, and book entries linked with `5e:` mentions or as NPC stat blocks and spells. The 50 most recently opened book records have a separate 4 MiB budget. The Reference view reports saved records and any requested references the preparation could not save.

## Without the server

The installed app opens `/table/`, which goes to the map with the server connected and to Home without it. Home and the campaign selector then list every campaign saved on the device. Combat, sessions, World entries and their search read the saved copy; an entry's relations, zone, clocks and images need the server. Quick note, in the header, adds a line to the last open session from any page. The offline panel shows how many changes are waiting and can send them at once.

## Campaign data provider

The Table layout connects the provider in `campaign-data.ts`. Preparing a selection downloads the campaign snapshot to IndexedDB. Combat and session play read cached records after losing the server. Prepare each campaign while connected. Preparing sends local edits first, so NPCs improvised offline are part of the download. Live edits are stored per record. Keep a Table screen open while reconnecting to retry pending writes. A temporary local journal bridges the IndexedDB commit if the page closes immediately after an edit. Entity sheets can open campaign entries downloaded with the snapshot. Full reference entries and campaign media still need the server.

Wrap the Table layout in `TableDataPreparationContext.Provider` with an implementation of the provider. The UI derives the scope from the current `campaign` query parameter or existing selected campaign, and the explicit `session` parameter in Notes when present.

- `inspect(scope, signal)` reads durable local availability and works offline. Report `ready` only if Table feature readers can actually access the required data for that scope offline. Report `missing` if the data is absent or partial.
- `prepare(scope)` downloads the selected scope through campaign sync while connected. Reject on failure and let the next inspection establish whether the data is usable.
- `subscribe(scope, onChange)` notifies the UI when availability or progress changes. Return a cleanup callback. While preparing, report a percent from 0 to 100 if measurable.

The provider also owns connecting the feature readers to local data. With no provider, the UI explicitly reports that offline campaign and session downloads are unavailable.


## Trusted HTTPS on the LAN

1. On the host, run `mkcert -install`, then generate a certificate for the exact LAN address the tablet will open. For example, `mkcert -cert-file table.pem -key-file table-key.pem 192.168.x.y`. Substitute your host address. Keep the private key outside the repository.
2. Run `mkcert -CAROOT` on the host. Transfer only `rootCA.pem` to the tablet and install it as a CA certificate in Android's security settings. Never transfer `rootCA-key.pem`.
3. Configure your HTTPS reverse proxy with the generated certificate and key. Serve the production web build and proxy `/api/*` to Fastify on the same origin. Allow the chosen proxy port on the private network.
4. Open the LAN HTTPS URL in Chrome. Check that the browser accepts the certificate, select **Prepare Table app** and prepare the selected campaign. Install the app using Chrome's menu.
