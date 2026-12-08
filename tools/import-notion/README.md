# Local Notion campaign import

Use an extracted Notion **Markdown & CSV** export of the campaign with subpages included. Keep the export, mapping and staging database outside the repository. The importer runs offline and uses no Notion credentials.

Create a UTF-8 mapping JSON alongside the export. This example starts a campaign named Aleria. An empty `pages` object imports every Markdown page as a document.

```json
{
  "campaignKey": "aleria",
  "campaignName": "Aleria",
  "pages": {}
}
```

Add entries under `pages` by Notion page ID (compact or hyphenated) or exact export-relative Markdown path using `/`. Specify `{"type":"location","kind":"region"}` for a region, `{"type":"npc"}` for an NPC or `{"type":"shop","businessType":"tavern"}` for a tavern. Other entity types supported by the world model use their default data. Keep `campaignKey` stable between runs. IDs for pages with a Notion ID survive renames and moves. Pages without one use their relative path as identity. The export should contain one copy per page.

From the repository root after `npm ci`, run a dry run. The report shows types, hierarchy and link counts. Add `--details` to see the proposed entity IDs, types, source parents and world parents. Reports omit names, paths and page bodies.

```powershell
npx tsx tools/import-notion/cli.ts --export "C:/private/export" --mapping "C:/private/mapping.json" --details
```

The importer reads the Markdown body and takes the name from the initial H1 or the filename. A subfolder matching a sibling page identifies that page's children. Each entity uses its nearest mapped location ancestor as its world parent. If the immediate export parent differs from that location, a mention in the child body records that relationship. Resolved inline links to imported pages become entity mentions and produce backlinks. Links to missing pages and links with section fragments stay in Markdown and are counted in the report.

When the preview looks right, write to a dedicated scratch directory.

```powershell
npx tsx tools/import-notion/cli.ts --export "C:/private/export" --mapping "C:/private/mapping.json" --apply-to-stage "C:/private/stage"
```

This writes `notion-import.sqlite` in the scratch directory. The app normally opens `app.sqlite`. The staging write uses one transaction with the world repository, sync log and backlink index. Repeating the command inserts newly found pages and skips existing IDs, preserving local edits. To review a revised mapping or export from scratch, use a fresh staging directory. A missing page in a later export never triggers deletion. A matching soft-deleted record aborts the transaction.

CSV files are counted but row data and database properties are outside this import. Row pages with Markdown are imported like other pages. Attachments, HTML exports and Markdown reference-style links are outside this import. Attachment links remain in the Markdown and the assets are not copied. The workflow was validated with synthetic pages. The Aleria export layout, types and coverage still need verification against a local copy.

```powershell
npm test -- tools/import-notion
npx tsc --project tools/import-notion/tsconfig.json
```
