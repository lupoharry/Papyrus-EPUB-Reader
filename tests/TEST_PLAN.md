# Papyrus EPUB Reader - Test Plan (v1.3.0)

## 1. Scope
Verify the reader shell, EPUB loading, TOC navigation, fixed-layout handling and the new **Recent Books** feature (up to 5 recently opened EPUBs listed on the welcome screen, persisted across reloads, clickable to reopen).

## 2. Approach
- Automated end-to-end tests with Playwright (Chromium) in `tests/e2e`, served by `tests/scripts/static-server.js` on `http://127.0.0.1:4173`.
- Run with `npm test` (downloads `tests/fixtures/accessible_epub_3.epub` if missing, then runs Playwright).
- Manual checks for the Electron desktop app, which the Playwright suite does not cover.

## 3. Test data
| File | Purpose |
|------|---------|
| `tests/fixtures/accessible_epub_3.epub` (downloaded) | Reflowable book for load/navigation |
| `tests/resources/fixed_layout_epub_dummy.epub` | 3-page fixed-layout book; used for recent books |
| Synthetic zips built in the specs | Fixed-layout and TOC edge cases |

## 4. Automated test cases
| ID | Spec | Description | Expected |
|----|------|-------------|----------|
| A1 | epub-reader.spec.js | Default shell render | Logo, empty state visible; nav buttons disabled |
| A2 | epub-reader.spec.js | Load accessible EPUB | Content rendered, `1 / N` indicator, navigation works, TOC visible |
| A3-A5 | fixed-layout.spec.js | Fixed-layout toggle, spine overrides, SVG viewBox | Scaling and overrides as specified |
| A6-A8 | toc-navigation.spec.js | Nav/NCX nested links, fixed-layout targets | Links resolve relative to nav document |
| R1 | recent-books.spec.js | No book opened | Recent list hidden |
| R2 | recent-books.spec.js | Open fixed_layout_epub_dummy.epub, reload, click entry | Entry listed below button; clicking opens the book (1 / 3) |
| R3 | recent-books.spec.js | Add 6 books plus a duplicate | Max 5 entries, newest first, no duplicates |

## 5. Manual test cases (Electron)
| ID | Steps | Expected |
|----|-------|----------|
| M1 | `npm start`, open `fixed_layout_epub_dummy.epub` via picker | `recent-books.json` created next to `main.js` with one entry (name, path) |
| M2 | Restart app | Entry shown below "Choose EPUB File"; click opens the book |
| M3 | Open 6 different books | JSON holds 5 entries, newest first |
| M4 | File > Open EPUB... | Book opens and is added to the list |
| M5 | Delete/move a listed file, click its entry | Error alert, app stays usable |

## 6. Entry / exit criteria
- Entry: dependencies installed (`npm install`, `npx playwright install chromium`).
- Exit: all automated tests pass; manual Electron cases M1-M5 executed and recorded.

## 7. Known limitations
- In a plain browser, `recent-books.json` cannot be written; the list uses localStorage/IndexedDB instead.
