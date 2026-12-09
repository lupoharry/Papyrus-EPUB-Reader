const path = require('path');
const { test, expect } = require('@playwright/test');

const resources = path.join(__dirname, '..', 'resources');
const epub = path.join(resources, 'fixed_layout_epub_dummy.epub');

async function openBook(page) {
    await page.setInputFiles('#fileInput', epub);
    await expect(page.locator('#pageInfo')).toHaveText(/1 \/ \d+/);
}

test.describe('Recent books', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/epub-reader.html');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
    });

    test('is hidden when no book was opened', async ({ page }) => {
        await expect(page.locator('#recentBooks')).toBeHidden();
    });

    test('lists an opened book after reload and reopens it on click', async ({ page }) => {
        await openBook(page);
        await page.reload();
        await expect(page.locator('#recentList button')).toHaveText(['fixed_layout_epub_dummy.epub']);
        await expect(page.locator('#recentBooks')).toBeVisible();

        await page.locator('#recentList button').click();
        await expect(page.locator('#emptyState')).toBeHidden();
        await expect(page.locator('#readerContent')).toContainText('EPUB 3 Fixed Layout');
        await expect(page.locator('#pageInfo')).toHaveText(/1 \/ 3/);
    });

    test('keeps at most 5 entries, newest first, without duplicates', async ({ page }) => {
        await openBook(page);
        await page.evaluate(async () => {
            const store = window.epubReader.recentStore;
            for (let i = 1; i <= 6; i++) {
                await store.add({ name: `book${i}.epub` }, new Uint8Array([i]).buffer);
            }
            await store.add({ name: 'book4.epub' }, new Uint8Array([4]).buffer);
        });
        await page.reload();
        await expect(page.locator('#recentList button')).toHaveText([
            'book4.epub', 'book6.epub', 'book5.epub', 'book3.epub', 'book2.epub'
        ]);
    });
});
