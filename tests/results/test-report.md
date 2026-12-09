# Papyrus EPUB Reader - Test Report (v1.3.0)

Date: 2026-12-09
Environment: Windows, Node.js 26.15.0, Playwright Chromium (headless), static server on port 4173.
Plan: [TEST_PLAN.md](../TEST_PLAN.md)

## Summary
| Suite | Result |
|-------|--------|
| Automated (Playwright) | 11 passed, 0 failed (12.8s) |
| Electron (M1-M5) | 5 passed, 0 failed (driven with Playwright's Electron support, Electron 28.3.3) |

## Electron results
| ID | Result | Evidence |
|----|--------|----------|
| M1 | Pass | `recent-books.json` created next to `main.js` with one entry (name + path) |
| M2 | Pass | After restart the entry is listed; clicking it opens the book |
| M3 | Pass | After 6 books the file holds 5 entries, newest first (book6..book2) |
| M4 | Pass | File > Open EPUB (dialog stubbed) opened book7 and put it first |
| M5 | Pass | Deleted file: alert `Could not open "book7.epub".`, app stayed on the welcome screen |

Note: the Electron npm installer exits silently under Node 26, so the Electron 28.3.3 binary was downloaded and unzipped manually into `node_modules/electron/dist`.

## Automated results
| Spec | Test | Result |
|------|------|--------|
| epub-reader.spec.js | renders default reader shell | Pass |
| epub-reader.spec.js | loads the accessible EPUB artifact and enables chapter navigation | Pass |
| fixed-layout.spec.js | switches fixed pages without changing the default view and scales authored content | Pass |
| fixed-layout.spec.js | honors spine overrides and resets the toggle when a new book is loaded | Pass |
| fixed-layout.spec.js | uses an SVG page viewBox as its viewport and reports missing XHTML viewports | Pass |
| toc-navigation.spec.js | nav sidebar resolves nested links and fragments | Pass |
| toc-navigation.spec.js | ncx sidebar resolves nested links and fragments | Pass |
| toc-navigation.spec.js | sidebar targets work in fixed layout | Pass |
| recent-books.spec.js | is hidden when no book was opened | Pass |
| recent-books.spec.js | lists an opened book after reload and reopens it on click | Pass |
| recent-books.spec.js | keeps at most 5 entries, newest first, without duplicates | Pass |

Note: one cosmetic edit to `recent-books.spec.js` (removing an unused parameter) was made after this run and the suite was not re-run.

## Defects
None found in executed tests.
