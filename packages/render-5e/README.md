# 5e book renderer

Add `@dmsp/render-5e` to the consuming workspace and import its stylesheet
alongside the app theme.

```tsx
import { BookEntry } from "@dmsp/render-5e";
import "@dmsp/render-5e/style.css";

<BookEntry record={record} onRef={openReference} onRoll={rollDice} />
```

- `BookEntry` renders a normalized book record using its original JSON.
- `Entries` renders generic 5e.tools entries.
- `CreatureStatBlock` accepts a raw creature object. Use the data package's
  `getResolvedCreature` for copied creature records.
- `tagToBookRef` maps an inline tag and its payload to the shared ref format.
- `RenderOptions` supplies optional reference and roll callbacks. The renderer
  delegates navigation and dice execution to the caller. Buttons include
  `data-book-ref` or `data-roll` attributes for inspection.

Class and subclass feature references use the enclosing class or subclass
ref. A subclass UID can contain only the short name, so it may need an alias
lookup. Book and adventure tags generate publication refs. The current
importer stores individual sections, so the caller needs publication routing
or a section lookup for those tags. An embedded stat block only works as a
navigation target when its ref can be resolved by the caller.

Scaled dice tags display the increment or custom label and send the base
expression. Chance and recharge tags send the underlying percentile or d6
roll. The callback has no scale prompt or success threshold parameter.
Multiple expressions in a single tag are passed through as supplied.

Tests reuse the importer fixtures and include abridged text and mechanics
from the Dungeons & Dragons Systems Reference Document 5.1 by Wizards of the
Coast LLC, available at https://dnd.wizards.com/resources/systems-reference-document
and licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/).
