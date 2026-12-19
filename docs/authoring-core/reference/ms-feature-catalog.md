# Microsoft App Feature Catalog (Parity Reference)

**Purpose.** A capability inventory of Microsoft Whiteboard, Word, Excel, and PowerPoint, used as a parity reference when deciding what the Authoring Core must support, defer, or refuse.

**Scope.** Four applications, capability level only: toolbar/ribbon surfaces, editing interactions, file open/save formats, view modes, and keyboard behavior. This is not a specification, not a UI copy plan, and not a commitment to ship every item. Items are described without version numbers or release-specific claims.

**Method.** Fetched Microsoft Support and Wikipedia pages on 2026-12-19 (list in [Sources](#sources)). Feature names and behaviors covered by those pages are cited there; the remainder is model knowledge, labeled as such. Groups:

- **Core** — what roughly 80% of daily users touch.
- **Advanced** — regularly used, but specialized.
- **Expert** — power-user surface, listed briefly.
- **Out of scope** — deliberately excluded from this project, with the reason implied by the exclusion (see `AGENTS.md`: no macro execution, no hidden cloud egress, no prompt-overridable policy).

IDs (`WB-`, `WD-`, `XL-`, `PP-`) are stable and intended for gap analysis against `gap-map.md`.

---

## 1. Microsoft Whiteboard

An infinite-canvas collaboration surface. Feature set below is drawn from Microsoft's own getting-started, inking, tips, and "what's new" pages; canvas behaviors not documented there are marked in Sources.

### Core

| ID | Feature | Description |
|---|---|---|
| WB-01 | Board picker | Landing surface listing recent/owned boards, with a **Create new Whiteboard** tile. |
| WB-02 | Infinite canvas | Unbounded pan and zoom; no page edges or fixed page count. |
| WB-03 | Pen toolset | Three selectable pens; per-pen color and thickness; 15 ink colors in the palette. |
| WB-04 | Highlighter | Translucent stroke that marks over objects, lines, and text (15 highlighter colors). |
| WB-05 | Eraser | Erase by stroke or by pen eraser button; works with mouse, finger, or stylus. |
| WB-06 | Lasso select | Rubber-band selection of multiple objects for move, format, or delete. |
| WB-07 | Sticky notes | Colored notes with editable text; resize and reposition freely. |
| WB-08 | Text boxes | Typed text objects with font, size, and color; independent of ink. |
| WB-09 | Shapes | Insert basic shapes (rectangle, circle, triangle, line, arrow) as objects. |
| WB-10 | Images | Insert from device or Bing image search; move, resize, rotate. |
| WB-11 | Object manipulation | Drag, resize handles, rotate, plus snapping and alignment guides. |
| WB-12 | Undo / redo | Multi-step history over all board edits, not only ink. |
| WB-13 | Autosave and rename | Board persists automatically; title editable from the top-left bar. |
| WB-14 | Export as image | Settings → export the board to an image file. |

### Advanced

| ID | Feature | Description |
|---|---|---|
| WB-15 | Ink beautification | "Enhance inked shapes" converts hand-drawn strokes into clean shapes. |
| WB-16 | Arrow pen | Single- and double-arrow modes turn strokes into directional arrows. |
| WB-17 | Laser pointer | Temporarily highlights an area without leaving ink on the board. |
| WB-18 | Templates gallery | Pre-made, customizable boards: brainstorming, lesson plan, compare/contrast, and similar. |
| WB-19 | Background format | Grid, lines, or dot background plus color; one background can be set as default. |
| WB-20 | Reactions | Emoji reactions used to vote on or respond to items on a shared board. |
| WB-21 | Follow mode | Participants' viewports track the presenter's as they move across the canvas. |
| WB-22 | Lock / unlock objects | Lock an object to the canvas so it cannot be moved; unlock all in one action. |
| WB-23 | Links and online video | Clickable links with previews; supported video links play inline on the board. |
| WB-24 | Loop components / polls | Pasted Loop component or Forms poll link renders as an interactive object. |
| WB-25 | Z-order control | Right-click → bring to front / send to back for overlapping objects. |
| WB-26 | Collaborative cursors | Live cursors and presence for each participant on the canvas. |
| WB-27 | Read-only board | "Other participants can edit" toggle; available for boards created in Teams. |

### Expert / power-user

| ID | Feature | Description |
|---|---|---|
| WB-28 | Keyboard shortcut map | `Alt+W` ink mode, `Alt+W+1/2/3` pens, `Alt+H` highlighter, `Alt+X` eraser, `Alt+A` arrow, `Alt+B` beautify. |
| WB-29 | Teams-embedded boards | Boards as tabs in channels and chats, or shared from a meeting's share tray. |
| WB-30 | Pen and touch input | Pressure-sensitive pen drawing, finger pan/zoom, Surface Hub pen surfaces. |
| WB-31 | External-user sharing | Share link backed by OneDrive for Business storage, subject to admin policy. |

### Out of scope

| ID | Feature | Why excluded |
|---|---|---|
| WB-32 | Microsoft-hosted real-time collaboration service | We use CRDT sync; no dependency on Microsoft's relay or identity. |
| WB-33 | Copilot in Whiteboard | Cloud frontier ideation; not a document-model feature. |
| WB-34 | Teams meeting integration and screen-share annotation | Product shell integration, not canvas capability. |
| WB-35 | Microsoft account / OneDrive / SharePoint permission model | Replaced by our own storage and policy engine. |

---

## 2. Microsoft Word

Paged, styled document editing with review workflow. Ribbon surface and review features are long-standing and stable; format details are grounded by the Wikipedia file-format section.

### Core

| ID | Feature | Description |
|---|---|---|
| WD-01 | Backstage (File) | New, Open, Save, Save As, Print, Share, Export, Info, Options. |
| WD-02 | Ribbon surface | Home, Insert, Draw, Design, Layout, References, Mailings, Review, View. |
| WD-03 | Document formats | Open/save `.docx`; import `.doc`, `.rtf`, `.txt`; export PDF. |
| WD-04 | Text entry and selection | Caret placement, click/shift-click, word and paragraph selection, select-all. |
| WD-05 | Character formatting | Bold, italic, underline, strikethrough, font family/size, color, highlight, super/subscript, clear formatting. |
| WD-06 | Paragraph formatting | Alignment, line spacing, indents, space before/after, keep-with-next, borders and shading. |
| WD-07 | Styles gallery | Apply and modify Normal, Title, Heading 1–9, and custom paragraph/character styles. |
| WD-08 | Bullets and numbering | Bulleted and numbered lists, multilevel lists, restart/continue numbering. |
| WD-09 | Find and Replace | Text search, replace, Find All, wildcard and format-limited search. |
| WD-10 | Spelling and grammar | Inline squiggles, suggestion menu, ignore once/all, add to dictionary. |
| WD-11 | Undo / redo and repeat | Multi-level undo stack plus F4 repeat-last-action. |
| WD-12 | Clipboard and paste options | Cut/copy/paste with keep-source, merge-formatting, keep-text-only variants. |
| WD-13 | Page setup | Paper size, orientation, margins, gutter, columns. |
| WD-14 | Headers and footers | Header/footer editing, page numbers, different first page, odd/even variants. |
| WD-15 | Tables | Insert table, add/remove rows and columns, merge/split cells, borders, shading. |
| WD-16 | Images and text wrapping | Insert picture, resize, crop, wrap (inline, square, tight, behind/in front), alt text. |
| WD-17 | Print preview and print | Page range, copies, duplex and printer properties, print layout fidelity. |
| WD-18 | Right-to-left and bidi | Paragraph direction, bidi runs inside a paragraph, RTL list and table behavior. |
| WD-19 | Keyboard model | `Ctrl+B/I/U`, `Ctrl+Enter` page break, `Ctrl+Shift+C/V` copy/paste formatting, `Ctrl+F`. |

### Advanced

| ID | Feature | Description |
|---|---|---|
| WD-20 | Track changes | Mark insertions/deletions/format changes, per-reviewer colors, accept/reject individually or all. |
| WD-21 | Comments | Threaded comments anchored to a range, replies, resolve/reopen. |
| WD-22 | Table of contents | Auto TOC from heading styles, levels, page numbers, update field. |
| WD-23 | Footnotes and endnotes | Insert, renumber automatically, separator and continuation settings. |
| WD-24 | Citations and bibliography | Source manager, in-text citations, bibliography styles, placeholder sources. |
| WD-25 | Captions and cross-references | Auto-numbered figure/table captions and references that update with content. |
| WD-26 | Mail merge | Data source connection, merge fields, preview, finish to document/email/labels. |
| WD-27 | Watermark and page background | Text/image watermark, page color, page borders. |
| WD-28 | Text boxes, shapes, WordArt | Floating objects with fill/outline/effects, wrap, z-order, grouping. |
| WD-29 | SmartArt | Insert diagram layouts with a text pane; convert to shapes. |
| WD-30 | Equation editor | Native math objects (OMML), linear and professional entry, fractions, integrals, matrices. |
| WD-31 | Compare and combine | Compare two documents into a marked-up third; combine revisions from multiple copies. |
| WD-32 | Protect and restrict | Restrict editing (comments/forms/read-only), password to open or modify, mark as final. |
| WD-33 | Accessibility checker | Flags missing alt text, table headers, heading order, contrast, and reading order. |
| WD-34 | Navigation pane and view modes | Headings/pages/search navigation; Print Layout, Web Layout, Read Mode, Outline, Draft. |
| WD-35 | Themes and style sets | Document theme fonts/colors/effects and coordinated style sets. |

### Expert / power-user

| ID | Feature | Description |
|---|---|---|
| WD-36 | Field codes | `PAGE`, `NUMPAGES`, `REF`, `SEQ`, `DATE`; insert, edit, toggle code view, update fields. |
| WD-37 | Reveal formatting and tab stops | Style inspector, formatting marks, ruler tab stops with leaders, hanging indents. |
| WD-38 | Content controls and forms | Rich-text, plain-text, checkbox, dropdown, date picker controls; legacy form fields. |
| WD-39 | Document inspector | Strip metadata/comments/revisions; compatibility mode; embed fonts. |
| WD-40 | Section breaks | Independent headers, page numbering restarts, orientation and column changes per section. |

### Out of scope

| ID | Feature | Why excluded |
|---|---|---|
| WD-41 | VBA macros, `.docm` execution, ActiveX/OLE | Explicitly forbidden by `AGENTS.md` security rules. |
| WD-42 | Copilot drafting and summarization | Cloud AI; must go through our AI Gateway as `EditOp[]`, not as a product feature. |
| WD-43 | Microsoft 365 co-authoring and sharing | Replaced by CRDT sync and our own sharing model. |
| WD-44 | Office add-ins, DDE, external content execution | Untrusted execution surface; not permitted. |

---

## 3. Microsoft Excel

Grid computation and analysis. Function names, pivot/chart concepts, and dynamic-array behavior are grounded by the Wikipedia feature and release sections; exact ribbon groupings are model knowledge.

### Core

| ID | Feature | Description |
|---|---|---|
| XL-01 | Backstage (File) | New, Open, Save, Save As, Print, Share, Export, Info, Options. |
| XL-02 | Ribbon surface | Home, Insert, Draw, Page Layout, Formulas, Data, Review, View, Developer. |
| XL-03 | Sheet tabs | Add, rename, reorder, color, duplicate, hide/unhide, delete worksheets. |
| XL-04 | Grid navigation | Name Box, row/column headers, `Ctrl+arrow` edge jumps, `Ctrl+Home`. |
| XL-05 | Cell entry and formula bar | In-cell typing, F2 edit mode, formula bar editing, value autocomplete. |
| XL-06 | Selection model | Range drag, shift-click extend, `Ctrl` non-contiguous selection, whole row/column, `Ctrl+A`. |
| XL-07 | Clipboard, Paste Special, fill handle | Values/formats/formulas/transpose paste; drag-fill series and patterns. |
| XL-08 | Number formats | General, number, currency, accounting, percent, date/time, fraction, scientific, custom codes. |
| XL-09 | Cell formatting | Font, size, color, fill, borders, alignment, wrap text, merge cells, indent. |
| XL-10 | Formulas and references | `=`, operators, parentheses, cell/range refs, absolute `$` refs (F4 toggles). |
| XL-11 | Core functions | `SUM`, `AVERAGE`, `COUNT`, `COUNTA`, `MIN`, `MAX`, `IF`, `AND`, `OR`, text (`LEFT`, `MID`, `LEN`, `TRIM`), lookup (`VLOOKUP`, `XLOOKUP`, `INDEX`, `MATCH`). |
| XL-12 | AutoSum and function wizard | `Alt+=` sum; Insert Function dialog with argument prompts. |
| XL-13 | Sorting | Single and multi-level sort, ascending/descending, custom lists, sort by color. |
| XL-14 | AutoFilter | Column filter dropdowns, text/number/date criteria, clear filters. |
| XL-15 | Charts | Column, bar, line, pie, area, scatter; titles, legend, axes, data labels, styles. |
| XL-16 | Freeze panes | Freeze top rows and/or leading columns; split view. |
| XL-17 | Find and Replace | Search values and formulas, match case/entire cell, within sheet or workbook. |
| XL-18 | Print setup | Print area, page breaks, orientation, scaling to fit, repeat title rows, headers/footers. |
| XL-19 | Undo/redo and recovery | Undo stack, autosave, autorecover of unsaved workbooks. |
| XL-20 | File formats | `.xlsx` open/save; `.xls`, `.csv`, `.txt` import/export; PDF export. |
| XL-21 | Keyboard model | `Ctrl+arrows`, `Ctrl+Enter` fill selection, `F4` ref toggle, `Ctrl+T` table, `Ctrl+Shift+L` filter. |

### Advanced

| ID | Feature | Description |
|---|---|---|
| XL-22 | Conditional formatting | Highlight rules, top/bottom, data bars, color scales, icon sets, formula-driven rules. |
| XL-23 | Data validation | Dropdown lists, whole-number/decimal/date/text-length rules, input and error messages. |
| XL-24 | PivotTables | Field wells (rows/columns/values/filters), aggregation choice, grouping, refresh. |
| XL-25 | PivotCharts, slicers, timelines | Chart bound to a pivot; slicer and timeline controls that filter it. |
| XL-26 | Named ranges | Define names, Name Manager, use names in formulas and navigation. |
| XL-27 | Table objects | Structured references, banded rows, header/total rows, auto-expansion. |
| XL-28 | Formula auditing | Trace precedents/dependents, Evaluate Formula, Watch Window, error checking. |
| XL-29 | Dynamic arrays | `FILTER`, `SORT`, `UNIQUE`, `SEQUENCE`; spill ranges and the `#` operator. |
| XL-30 | What-If Analysis | Goal Seek, one/two-variable Data Tables, Scenario Manager. |
| XL-31 | Text to Columns and Flash Fill | Split delimited/fixed-width text; pattern-based column completion. |
| XL-32 | Data cleanup | Remove duplicates, subtotals with outline grouping, consolidate ranges. |
| XL-33 | Comments and notes | Threaded comments with replies/resolve; legacy cell notes. |
| XL-34 | Protection | Lock cells, protect sheet (allow ranges), protect workbook structure, passwords. |
| XL-35 | Styles, themes, sparklines | Cell styles, workbook themes, in-cell sparkline charts. |
| XL-36 | Data import | CSV/text import, Power Query basic extract/transform/load. |

### Expert / power-user

| ID | Feature | Description |
|---|---|---|
| XL-37 | LAMBDA, LET, legacy arrays | User-defined functions via `LAMBDA`, `LET` bindings, `Ctrl+Shift+Enter` array formulas. |
| XL-38 | Data Model and DAX | Power Pivot tables, relationships, measures, calculated columns. |
| XL-39 | External connections | ODBC/OData/web queries, connection properties, refresh and background refresh. |
| XL-40 | Solver and Analysis ToolPak | Constraint-based optimization; regression, histogram, descriptive statistics. |
| XL-41 | Custom formats and views | Custom format sections/conditions, custom views, window arrangement. |

### Out of scope

| ID | Feature | Why excluded |
|---|---|---|
| XL-42 | VBA/XLM macros, ActiveX controls | Forbidden execution surface; formula engine is native and deterministic. |
| XL-43 | Copilot in Excel, Python in Excel | Cloud execution; our compute graph is local-first and manifest-backed. |
| XL-44 | Power BI / Power Platform publish, SharePoint co-authoring | External service dependency. |
| XL-45 | Office Scripts, 3D Maps | Cloud automation and niche visualization outside parity scope. |

---

## 4. Microsoft PowerPoint

Framed-scene presentation editing. Transition, Morph, Presenter view, Designer, and video-insertion items are grounded by Microsoft's own article titles; ribbon and pane behavior is model knowledge.

### Core

| ID | Feature | Description |
|---|---|---|
| PP-01 | Backstage (File) | New, Open, Save, Save As, Print, Share, Export, Info, Options. |
| PP-02 | Ribbon surface | Home, Insert, Draw, Design, Transitions, Animations, Slide Show, Review, View, Record. |
| PP-03 | Slide thumbnail pane | Add, duplicate, delete, reorder by drag, multi-select slides. |
| PP-04 | Layouts and placeholders | Title, title+content, two-content, blank; apply layout, reset placeholder positions. |
| PP-05 | Text and bullets | Title/body text, bullet levels, font formatting, autofit (shrink text on overflow). |
| PP-06 | Shapes and lines | Shape gallery, fill/outline/effects, connectors, freeform. |
| PP-07 | Pictures | Insert from file, crop, resize, rotate, picture styles, alt text. |
| PP-08 | Tables | Insert table, add/remove rows and columns, merge cells, table styles. |
| PP-09 | Charts | Chart types with an embedded data sheet, chart elements and styles. |
| PP-10 | SmartArt | Diagram layouts with text pane, layout switching, convert to shapes. |
| PP-11 | Icons and SVG | Insert built-in icons and SVG graphics, recolor as shapes. |
| PP-12 | Themes and variants | Theme colors, fonts, effects; variant selection per theme. |
| PP-13 | Slide size | 16:9, 4:3, custom dimensions with scale-to-fit prompt. |
| PP-14 | Notes pane | Speaker notes per slide, editable in normal view. |
| PP-15 | Slide show navigation | `F5` from start, `Shift+F5` from current, next/previous, jump to slide, black/white screen, end. |
| PP-16 | Presenter view | Current slide, next slide, notes, timer, presenter controls on a second display. |
| PP-17 | Print | Slides, handouts (1–9 per page), notes pages, outline. |
| PP-18 | Undo/redo, autosave, find | Multi-level undo, autosave, Find and Replace across slides. |
| PP-19 | File formats | `.pptx` open/save; `.ppt`, `.potx` templates; PDF and image export. |
| PP-20 | Keyboard model | `Ctrl+M` new slide, `Ctrl+D` duplicate, `Tab` cycle placeholders, `Esc` exit text edit. |

### Advanced

| ID | Feature | Description |
|---|---|---|
| PP-21 | Transitions | Per-slide transition effects, duration, advance on click or after time, apply to all. |
| PP-22 | Animations | Entrance/emphasis/exit/motion-path effects, Animation Pane, start mode, delay, reorder. |
| PP-23 | Morph transition | Shape/text position interpolation between consecutive slides. |
| PP-24 | Slide Master | Master slides and layouts, placeholder hierarchy, per-layout overrides. |
| PP-25 | Rehearse and record | Rehearse timings; record narration, ink, and slide timings into the deck. |
| PP-26 | Custom shows and hide slide | Named subsets of slides; hide individual slides from the show. |
| PP-27 | Hyperlinks and actions | Link to slides, files, URLs; action buttons and mouse-over triggers. |
| PP-28 | Audio and video | Insert local or online video, trim, poster frame, start automatically/on click. |
| PP-29 | Layout aids | Align/distribute, gridlines, guides, snapping, Selection Pane, z-order. |
| PP-30 | Group and format painter | Group/ungroup objects; copy formatting between objects. |
| PP-31 | Comments | Threaded review comments anchored to slides or objects. |
| PP-32 | Accessibility checker | Alt text, reading order, table headers, contrast warnings. |
| PP-33 | Export variants | Per-slide PNG/JPEG, PDF, MP4 video, handouts. |
| PP-34 | Outline view | Build and reorder the deck as an indented outline; import outline text. |
| PP-35 | Compare and merge | Compare two decks; merge revisions from a reviewer's copy. |

### Expert / power-user

| ID | Feature | Description |
|---|---|---|
| PP-36 | Animation triggers and bookmarks | Start effects on click of a specific object; video/bookmark-driven timing. |
| PP-37 | Slide show setup | Kiosk/self-running loop, browse at kiosk, multi-monitor choice, resolution. |
| PP-38 | Templates and theme reuse | `.potx` templates, theme XML editing, reuse slides from other decks. |
| PP-39 | Live annotation | Pen/highlighter during a show, laser pointer, zoom, See All Slides. |
| PP-40 | Package presentation | Bundle fonts and linked media for transfer to another machine. |

### Out of scope

| ID | Feature | Why excluded |
|---|---|---|
| PP-41 | VBA macros, add-ins, OLE/ActiveX embedding | Forbidden execution surface; embedding would bypass our model. |
| PP-42 | Copilot in PowerPoint, Designer cloud suggestions | Cloud generative layout; would violate `EditOp`-only mutation if pasted directly. |
| PP-43 | Microsoft 365 co-authoring, live captions, broadcast | Service-dependent collaboration and speech features. |
| PP-44 | Speaker Coach | Cloud coaching service, not a document capability. |

---

## Sources

**Fetched successfully (2026-12-19):**

| URL | Used for |
|---|---|
| https://support.microsoft.com/en-us/office/getting-started-with-microsoft-whiteboard-48cab0ee-90b3-483a-9a48-ff17fe476c6b | Whiteboard layout (Create panel, ink toolbar, Home, Share, Settings), platforms, collaboration, input methods, ink beautification. |
| https://support.microsoft.com/en-us/topic/43bd83c0-4a0f-498b-824c-3c5bb480d787 | Whiteboard "Draw and Ink": 15 ink colors, 15 highlighters, arrows, thickness, laser pointer, eraser, Shift straight lines, Enhance inked shapes, `Alt+W/H/X/A/B` shortcuts. |
| https://support.microsoft.com/en-us/topic/eba14325-51f2-41d1-8cec-ff8cb56d31b1 | Whiteboard "Tips and Tricks": templates, read-only mode, reactions, shape recognition, snapping/alignment guides, right-click z-order, shortcut table. |
| https://support.microsoft.com/en-us/topic/f43f4cea-cf42-47ea-9636-0494fe24b549 | Whiteboard sharing/collaboration topics, export a whiteboard. |
| https://support.microsoft.com/en-us/topic/30d871eb-6983-4876-9624-51b36fcf0bd3 | Whiteboard "What's new": default background, Loop components/Forms polls, Follow mode, annotation, external users, links and online video, lock/unlock, Bing images. |
| https://support.microsoft.com/en-us/whiteboard/ | Whiteboard article index (confirms the guide set above). |
| https://en.wikipedia.org/wiki/Microsoft_Word | Word file formats (`.doc`/`.docx`/`.dotx`/`.docm`), templates, image/SVG support, WordArt, macros, bullets and numbering, layout limits. |
| https://en.wikipedia.org/wiki/Microsoft_Excel | Excel grid model, function count/categories, pivot tables and charts, VBA/VBE, Python in Excel, Power Query/Power Pivot, dynamic arrays, Flash Fill, sparklines. |
| https://en.wikipedia.org/wiki/Microsoft_PowerPoint | PowerPoint purpose, animations/transitions, Presenter view, presentation delivery modes, file formats. |
| https://en.wikipedia.org/wiki/Microsoft_Whiteboard | Whiteboard platforms, ink toolbar contents, sticky notes/text/stickers/images, templates, reactions, read-only boards. |
| https://support.microsoft.com/en-us/word/ · /excel/ · /powerpoint/ | Article indexes; confirmed Microsoft's own emphasis: Word (print, dictate, create, track changes, TOC, mail merge, PDF export), Excel (VLOOKUP, XLOOKUP, IF, dropdown lists, PivotTable, freeze panes, column width, circular references), PowerPoint (create presentation, Designer, Presenter view, transitions, Morph, video insert, cameo, Speaker Coach). |
| https://support.microsoft.com/en-us/topic/… (12 Excel + 12 PowerPoint topic pages) | Titles used only to confirm feature names listed above. |

**From model knowledge (not covered by the fetched pages):**

- Whiteboard: the unbounded-canvas model itself, object selection/transform semantics, and lasso behavior over mixed object types.
- Ribbon tab sets and group layout for Word, Excel, and PowerPoint; Backstage/File menu contents.
- Word: styles gallery, track-changes UI details, comments threading, citations/bibliography, captions and cross-references, mail merge steps, compare/combine, content controls, field codes, document inspector, section breaks, accessibility checker, navigation pane and view modes.
- Excel: number-format categories and custom format codes, cell-format dialog contents, Paste Special options, data validation, named ranges, table structured references, formula auditing tools, What-If tools, protection model, external connections, Solver/ToolPak, custom views.
- PowerPoint: Animation Pane semantics, Morph behavior, Slide Master editing, rehearse/record, custom shows, action buttons, audio/video playback options, Selection Pane, export variants, outline view, package presentation, live annotation.
- Keyboard shortcuts beyond those cited for Whiteboard.
- The claim that Word/Excel/PowerPoint share a common ribbon/backstage interaction model.

**Noted but not relied on:** Wikipedia states Microsoft Whiteboard was retired for personal Microsoft accounts on 2026-10-16 while remaining available to work/school accounts; that sentence is flagged as unsourced on the page, so no catalog item depends on it. No version numbers or build-specific behavior are asserted anywhere in this document.
