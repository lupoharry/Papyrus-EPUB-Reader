// EPUB Reader - Main Application Logic
const MAX_RECENT_BOOKS = 5;

// Browser fallback: list in localStorage, book bytes in IndexedDB (Electron uses recent-books.json instead)
class BrowserRecentStore {
    constructor() { this.key = 'papyrus-recent-books'; }

    openDB() {
        return new Promise((resolve, reject) => {
            const req = indexedDB.open('papyrus', 1);
            req.onupgradeneeded = () => req.result.createObjectStore('books');
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
    }

    async idb(mode, fn) {
        const db = await this.openDB();
        return new Promise((resolve, reject) => {
            const tx = db.transaction('books', mode);
            const req = fn(tx.objectStore('books'));
            tx.oncomplete = () => { db.close(); resolve(req.result); };
            tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
        });
    }

    async list() {
        try { return JSON.parse(localStorage.getItem(this.key)) || []; } catch (e) { return []; }
    }

    async add(source, file) {
        const id = source.name;
        const bytes = file.arrayBuffer ? await file.arrayBuffer() : file;
        await this.idb('readwrite', s => s.put(bytes, id));
        const items = (await this.list()).filter(i => i.id !== id);
        items.unshift({ id, name: source.name });
        for (const old of items.splice(MAX_RECENT_BOOKS)) {
            await this.idb('readwrite', s => s.delete(old.id));
        }
        localStorage.setItem(this.key, JSON.stringify(items));
    }

    async read(item) {
        const data = await this.idb('readonly', s => s.get(item.id));
        if (!data) throw new Error('Book data missing');
        return data;
    }
}
class EPUBReader {
    constructor() {
        this.currentBook = null;
        this.spine = [];
        this.currentSpineIndex = 0;
        this.manifest = {};
        this.metadata = {};
        this.toc = [];
        this.opfPath = '';
        this.rootPath = '';
        this.fixedLayoutAvailable = false;
        this.fixedLayoutEnabled = false;
        this.chapterRequest = 0;
        this.fixedPageSize = null;
        this.autoAdvanceSuppressed = false;
        
        this.recentStore = window.papyrusRecent || new BrowserRecentStore();
        this.initializeUI();
        this.attachEventListeners();
        this.renderRecent();
        if (window.papyrusRecent && window.papyrusRecent.onOpenFile) {
            window.papyrusRecent.onOpenFile(path => this.openRecent({ name: path.split(/[\\/]/).pop(), path }));
        }
    }

    async renderRecent() {
        let items = [];
        try { items = await this.recentStore.list(); } catch (e) { console.warn(e); }
        const list = document.getElementById('recentList');
        list.innerHTML = '';
        for (const item of items) {
            const li = document.createElement('li');
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.textContent = item.name;
            btn.title = item.path || item.name;
            btn.addEventListener('click', () => this.openRecent(item));
            li.appendChild(btn);
            list.appendChild(li);
        }
        document.getElementById('recentBooks').hidden = items.length === 0;
    }

    async openRecent(item) {
        try {
            const data = await this.recentStore.read(item);
            await this.loadEPUB(data, item);
        } catch (e) {
            console.error(e);
            alert('Could not open "' + item.name + '".');
        }
    }

    initializeUI() {
        this.elements = {
            fileInput: document.getElementById('fileInput'),
            openFileBtn: document.getElementById('openFile'),
            layoutToggle: document.getElementById('layoutToggle'),
            readerContent: document.getElementById('readerContent'),
            bookInfo: document.getElementById('bookInfo'),
            emptyState: document.getElementById('emptyState'),
            loading: document.getElementById('loading'),
            sidebar: document.getElementById('sidebar'),
            toggleSidebar: document.getElementById('toggleSidebar'),
            prevChapter: document.getElementById('prevChapter'),
            nextChapter: document.getElementById('nextChapter'),
            bottomPrevChapter: document.getElementById('bottomPrevChapter'),
            bottomNextChapter: document.getElementById('bottomNextChapter'),
            pageInfo: document.getElementById('pageInfo'),
            progressFill: document.getElementById('progressFill'),
            settingsBtn: document.getElementById('settingsBtn'),
            settingsPanel: document.getElementById('settingsPanel'),
            fontSizeSlider: document.getElementById('fontSizeSlider')
        };
    }

    attachEventListeners() {
        // File selection
        this.elements.openFileBtn.addEventListener('click', () => {
            this.elements.fileInput.click();
        });

        this.elements.fileInput.addEventListener('change', (e) => {
            const file = e.target.files[0];
            if (file) {
                this.loadEPUB(file, { name: file.name, path: file.path });
            }
            e.target.value = '';
        });

        this.elements.layoutToggle.addEventListener('click', () => {
            this.fixedLayoutEnabled = !this.fixedLayoutEnabled;
            this.updateLayoutToggle();
            this.loadChapter(this.currentSpineIndex);
        });

        new ResizeObserver(() => this.resizeFixedPage()).observe(this.elements.readerContent);

        // Navigation
        this.elements.prevChapter.addEventListener('click', () => this.previousChapter());
        this.elements.nextChapter.addEventListener('click', () => this.nextChapter());
        this.elements.bottomPrevChapter.addEventListener('click', () => this.previousChapter());
        this.elements.bottomNextChapter.addEventListener('click', () => this.nextChapter());

        // Sidebar toggle
        this.elements.toggleSidebar.addEventListener('click', () => {
            this.elements.sidebar.classList.toggle('collapsed');
        });

        // Settings
        this.elements.settingsBtn.addEventListener('click', () => {
            this.elements.settingsPanel.classList.toggle('active');
        });

        // Close settings when clicking outside
        document.addEventListener('click', (e) => {
            if (!this.elements.settingsPanel.contains(e.target) && 
                !this.elements.settingsBtn.contains(e.target)) {
                this.elements.settingsPanel.classList.remove('active');
            }
        });

        // Font size
        this.elements.fontSizeSlider.addEventListener('input', (e) => {
            this.elements.readerContent.style.fontSize = e.target.value + 'px';
        });

        // Theme buttons
        document.querySelectorAll('[data-theme]').forEach(btn => {
            btn.addEventListener('click', (e) => {
                document.querySelectorAll('[data-theme]').forEach(b => b.classList.remove('active'));
                e.target.classList.add('active');
                this.applyTheme(e.target.dataset.theme);
            });
        });

        // Line height buttons
        document.querySelectorAll('[data-line-height]').forEach(btn => {
            btn.addEventListener('click', (e) => {
                document.querySelectorAll('[data-line-height]').forEach(b => b.classList.remove('active'));
                e.target.classList.add('active');
                this.elements.readerContent.style.lineHeight = e.target.dataset.lineHeight;
            });
        });

        // Keyboard navigation - improved with better key detection
        document.addEventListener('keydown', (e) => {
            // Only handle arrow keys if not typing in an input
            if (document.activeElement.tagName === 'INPUT') return;
            
            if (e.key === 'ArrowLeft' || e.code === 'ArrowLeft') {
                e.preventDefault();
                this.previousChapter();
            }
            if (e.key === 'ArrowRight' || e.code === 'ArrowRight') {
                e.preventDefault();
                this.nextChapter();
            }
        });

        // Drag and drop
        document.addEventListener('dragover', (e) => {
            e.preventDefault();
        });

        document.addEventListener('drop', (e) => {
            e.preventDefault();
            const file = e.dataTransfer.files[0];
            if (file && file.name.endsWith('.epub')) {
                this.loadEPUB(file, { name: file.name, path: file.path });
            }
        });

        // Scroll detection for auto-advance
        this.elements.readerContent.addEventListener('scroll', () => {
            this.handleScroll();
        });
        this.elements.readerContent.addEventListener('wheel', event => {
            this.autoAdvanceSuppressed = false;
            if (event.deltaY > 0) this.handleScroll();
        });
        for (const event of ['touchstart', 'pointerdown', 'keydown']) {
            this.elements.readerContent.addEventListener(event, () => {
                this.autoAdvanceSuppressed = false;
            });
        }
    }

    handleScroll() {
        if (this.autoAdvanceSuppressed || this.elements.readerContent.classList.contains('fixed-layout')) return;
        const container = this.elements.readerContent;
        const scrollPosition = container.scrollTop + container.clientHeight;
        const scrollHeight = container.scrollHeight;
        
        // If scrolled to bottom (within 10px threshold), advance to next chapter
        if (scrollHeight - scrollPosition < 10 && this.currentSpineIndex < this.spine.length - 1) {
            // Add a small delay to prevent accidental rapid scrolling
            if (this.scrollTimeout) clearTimeout(this.scrollTimeout);
            this.scrollTimeout = setTimeout(() => {
                this.nextChapter();
            }, 300);
        } else {
            clearTimeout(this.scrollTimeout);
        }
    }

    showLoading() {
        this.elements.loading.classList.add('active');
        this.elements.emptyState.style.display = 'none';
        this.elements.readerContent.innerHTML = '';
    }

    hideLoading() {
        this.elements.loading.classList.remove('active');
    }

    async loadEPUB(file, source) {
        ++this.chapterRequest;
        clearTimeout(this.scrollTimeout);
        this.fixedLayoutAvailable = false;
        this.fixedLayoutEnabled = false;
        this.updateLayoutToggle();
        this.elements.readerContent.classList.remove('fixed-layout');
        this.manifest = {};
        this.spine = [];
        this.toc = [];
        this.showLoading();

        try {
            const zip = await JSZip.loadAsync(file);
            this.currentBook = zip;
            if (source) {
                this.recentStore.add(source, file).then(() => this.renderRecent()).catch(e => console.warn(e));
            }

            // Find and parse container.xml to get OPF location
            const containerXML = await zip.file('META-INF/container.xml').async('text');
            const containerDoc = new DOMParser().parseFromString(containerXML, 'text/xml');
            const opfPath = containerDoc.querySelector('rootfile').getAttribute('full-path');
            
            this.opfPath = opfPath;
            this.rootPath = opfPath.substring(0, opfPath.lastIndexOf('/') + 1);

            // Parse OPF file
            const opfContent = await zip.file(opfPath).async('text');
            await this.parseOPF(opfContent);

            // Load first chapter
            await this.loadChapter(0);

            this.hideLoading();
            this.updateNavButtons();
        } catch (error) {
            console.error('Error loading EPUB:', error);
            alert('Error loading EPUB file. Please ensure it is a valid EPUB format.');
            this.hideLoading();
            this.elements.emptyState.style.display = 'flex';
        }
    }

    async parseOPF(opfContent) {
        const parser = new DOMParser();
        const opfDoc = parser.parseFromString(opfContent, 'text/xml');

        // Parse metadata
        const metadata = opfDoc.querySelector('metadata');
        const layoutMeta = metadata.querySelector('meta[property="rendition:layout"]');
        const defaultLayout = layoutMeta ? layoutMeta.textContent.trim() : 'reflowable';
        this.metadata = {
            title: this.getMetadataValue(metadata, 'dc\\:title, title'),
            creator: this.getMetadataValue(metadata, 'dc\\:creator, creator'),
            publisher: this.getMetadataValue(metadata, 'dc\\:publisher, publisher'),
            language: this.getMetadataValue(metadata, 'dc\\:language, language'),
            description: this.getMetadataValue(metadata, 'dc\\:description, description')
        };

        // Parse manifest
        const manifestItems = opfDoc.querySelectorAll('manifest > item');
        manifestItems.forEach(item => {
            const id = item.getAttribute('id');
            const href = item.getAttribute('href');
            const mediaType = item.getAttribute('media-type');
            this.manifest[id] = {
                href: this.resolveHref(decodeURIComponent(href), this.opfPath),
                mediaType: mediaType,
                rawHref: href  // Store original href for reference
            };
        });

        // Parse spine (reading order)
        const spineItems = opfDoc.querySelectorAll('spine > itemref');
        this.spine = Array.from(spineItems).map(item => {
            const idref = item.getAttribute('idref');
            const properties = (item.getAttribute('properties') || '').split(/\s+/);
            const layout = properties.includes('rendition:layout-pre-paginated') ? 'pre-paginated' :
                properties.includes('rendition:layout-reflowable') ? 'reflowable' : defaultLayout;
            return { ...this.manifest[idref], layout };
        });

        this.fixedLayoutAvailable = this.spine.some(item => item.layout === 'pre-paginated');
        this.updateLayoutToggle();

        // Try to parse navigation document (EPUB 3) or NCX (EPUB 2)
        await this.parseNavigation(opfDoc);

        // Update UI with book info
        this.updateBookInfo();
    }

    getMetadataValue(metadata, selector) {
        const element = metadata.querySelector(selector);
        return element ? element.textContent.trim() : '';
    }

    async parseNavigation(opfDoc) {
        // Try EPUB 3 navigation document first
        const navItem = opfDoc.querySelector('manifest > item[properties*="nav"]');
        
        if (navItem) {
            const navHref = this.resolveHref(decodeURIComponent(navItem.getAttribute('href')), this.opfPath);
            try {
                const navContent = await this.currentBook.file(navHref).async('text');
                const navDoc = new DOMParser().parseFromString(navContent, 'text/html');
                const tocNav = Array.from(navDoc.querySelectorAll('nav')).find(nav =>
                    (nav.getAttribute('epub:type') || '').split(/\s+/).includes('toc') || nav.id === 'toc'
                );
                
                if (tocNav) {
                    this.toc = this.parseTocFromNav(tocNav, navHref);
                    return;
                }
            } catch (e) {
                console.warn('Could not parse EPUB 3 navigation:', e);
            }
        }

        // Fallback to NCX (EPUB 2)
        const ncxItem = opfDoc.querySelector('manifest > item[media-type="application/x-dtbncx+xml"]');
        if (ncxItem) {
            const ncxHref = this.resolveHref(decodeURIComponent(ncxItem.getAttribute('href')), this.opfPath);
            try {
                const ncxContent = await this.currentBook.file(ncxHref).async('text');
                const ncxDoc = new DOMParser().parseFromString(ncxContent, 'text/xml');
                this.toc = this.parseTocFromNCX(ncxDoc, ncxHref);
            } catch (e) {
                console.warn('Could not parse NCX:', e);
            }
        }
    }

    parseTocFromNav(navElement, baseHref) {
        const toc = [];
        const items = navElement.querySelectorAll('ol > li, ul > li');
        
        items.forEach(item => {
            const link = Array.from(item.children).find(child => child.localName === 'a');
            if (link) {
                const href = link.getAttribute('href');
                const label = link.textContent.trim();
                if (href) toc.push(this.createTocItem(label, href, baseHref));
            }
        });
        
        return toc;
    }

    parseTocFromNCX(ncxDoc, baseHref) {
        const toc = [];
        const navPoints = ncxDoc.querySelectorAll('navPoint');
        
        navPoints.forEach(navPoint => {
            const labelElement = Array.from(navPoint.children).find(child => child.localName === 'navLabel');
            const label = labelElement && labelElement.querySelector('text');
            const content = Array.from(navPoint.children).find(child => child.localName === 'content');
            
            if (label && content) {
                const href = content.getAttribute('src');
                if (href) toc.push(this.createTocItem(label.textContent.trim(), href, baseHref));
            }
        });
        
        return toc;
    }

    createTocItem(label, href, baseHref) {
        const hash = href.indexOf('#');
        const file = hash < 0 ? href : href.slice(0, hash);
        const anchor = hash < 0 ? '' : decodeURIComponent(href.slice(hash + 1));
        const targetPath = this.resolveHref(decodeURIComponent(file.split('?')[0]), baseHref);
        const spineIndex = this.spine.findIndex(item => item.href === targetPath);
        return { label, href, targetPath, anchor, spineIndex };
    }

    updateBookInfo() {
        let html = '';

        // Try to find and display cover image
        const coverItem = Object.values(this.manifest).find(item => 
            item.mediaType && item.mediaType.startsWith('image/') && 
            (item.href.toLowerCase().includes('cover') || item.href.toLowerCase().includes('thumbnail'))
        );

        if (coverItem) {
            html += `<img class="cover-image" id="coverImage" alt="Book cover">`;
        }

        html += `
            <div class="book-title">${this.metadata.title || 'Unknown Title'}</div>
            <div class="book-author">${this.metadata.creator || 'Unknown Author'}</div>
        `;

        if (this.toc.length > 0) {
            html += `
                <div class="toc-section">
                    <div class="toc-title">Table of Contents</div>
                    <ul class="toc-list">
                        ${this.toc.map((item, index) => `
                            <li class="toc-item" data-index="${index}">
                                ${item.label}
                            </li>
                        `).join('')}
                    </ul>
                </div>
            `;
        }

        this.elements.bookInfo.innerHTML = html;

        // Load cover image if found
        if (coverItem) {
            this.loadCoverImage(coverItem.href);
        }

        // Attach TOC click handlers
        document.querySelectorAll('.toc-item').forEach(item => {
            item.addEventListener('click', (e) => {
                const index = Number.parseInt(e.currentTarget.dataset.index, 10);
                const target = this.toc[index];
                if (target.spineIndex < 0) {
                    console.warn('Table of contents target not found in spine:', target.targetPath);
                    return;
                }
                this.loadChapter(target.spineIndex, target.anchor, index);
            });
        });
    }

    async loadCoverImage(href) {
        try {
            const coverData = await this.currentBook.file(href).async('base64');
            const ext = href.split('.').pop().toLowerCase();
            const mimeType = ext === 'png' ? 'image/png' : 
                           ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : 
                           ext === 'gif' ? 'image/gif' : 
                           ext === 'webp' ? 'image/webp' : 'image/jpeg';
            
            const coverImg = document.getElementById('coverImage');
            if (coverImg) {
                coverImg.src = `data:${mimeType};base64,${coverData}`;
            }
        } catch (e) {
            console.warn('Could not load cover image:', e);
        }
    }

    async loadChapter(index, anchor = '', tocIndex = -1) {
        if (index < 0 || index >= this.spine.length) return;

        const request = ++this.chapterRequest;
        clearTimeout(this.scrollTimeout);
        this.autoAdvanceSuppressed = true;
        this.currentSpineIndex = index;
        const chapter = this.spine[index];

        try {
            const content = await this.currentBook.file(chapter.href).async('text');
            if (request !== this.chapterRequest) return;
            const fixed = this.fixedLayoutEnabled && chapter.layout === 'pre-paginated';
            if (fixed) {
                await this.renderFixedContent(content, chapter, request);
            } else {
                this.elements.readerContent.classList.remove('fixed-layout');
                await this.renderContent(content, chapter.href, request);
            }
            if (request !== this.chapterRequest) return;
            this.updateNavButtons();
            this.updateProgress();
            this.updateActiveTocItem(tocIndex);
            
            this.elements.readerContent.scrollTop = 0;
            if (anchor) {
                const element = this.findContentAnchor(anchor);
                if (element) {
                    this.scrollToContentAnchor(element);
                } else {
                    console.warn('Anchor not found:', anchor, 'in', chapter.href);
                }
            }
        } catch (error) {
            if (request !== this.chapterRequest) return;
            console.error('Error loading chapter:', error);
            this.elements.readerContent.classList.remove('fixed-layout');
            this.elements.readerContent.innerHTML = '<p>Error loading chapter content.</p>';
        }
    }

    updateLayoutToggle() {
        const button = this.elements.layoutToggle;
        button.hidden = !this.fixedLayoutAvailable;
        button.textContent = this.fixedLayoutEnabled ? 'Fixed Layout' : 'Reflowable Layout';
        button.setAttribute('aria-pressed', String(this.fixedLayoutEnabled));
        button.title = this.fixedLayoutEnabled ? 'Switch to Reflowable Layout' : 'Switch to Fixed Layout';
    }

    async renderFixedContent(content, chapter, request) {
        const isSvg = chapter.mediaType === 'image/svg+xml';
        const parser = new DOMParser();
        const doc = parser.parseFromString(content, isSvg ? 'image/svg+xml' : 'text/html');
        const root = isSvg ? doc.documentElement : doc.querySelector('html');
        if (!root || doc.querySelector('parsererror')) {
            throw new Error('Invalid fixed-layout document: ' + chapter.href);
        }

        let width;
        let height;
        if (isSvg) {
            const viewBox = (root.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
            const svgWidth = root.getAttribute('width') || '';
            const svgHeight = root.getAttribute('height') || '';
            width = (svgWidth.includes('%') ? 0 : parseFloat(svgWidth)) || viewBox[2];
            height = (svgHeight.includes('%') ? 0 : parseFloat(svgHeight)) || viewBox[3];
        } else {
            const viewport = doc.querySelector('meta[name="viewport" i]');
            const value = viewport ? viewport.getAttribute('content') || '' : '';
            const widthMatch = value.match(/(?:^|[,;\s])width\s*=\s*(\d+(?:\.\d+)?)/i);
            const heightMatch = value.match(/(?:^|[,;\s])height\s*=\s*(\d+(?:\.\d+)?)/i);
            width = widthMatch && Number(widthMatch[1]);
            height = heightMatch && Number(heightMatch[1]);
        }
        if (!(width > 0 && height > 0)) {
            throw new Error('Fixed-layout page has no valid viewport: ' + chapter.href);
        }

        const cache = new Map();
        const resolveResource = async (url, base, stack = new Set()) => {
            if (!url || /^(?:data:|blob:|https?:|\/\/|#)/i.test(url)) return url;
            const parts = url.split('#');
            const path = this.resolveHref(decodeURIComponent(parts[0].split('?')[0]), base);
            const fragment = parts.length > 1 ? '#' + parts.slice(1).join('#') : '';
            if (stack.has(path)) throw new Error('Circular stylesheet reference: ' + path);
            if (!cache.has(path)) {
                const file = this.currentBook.file(path);
                if (!file) throw new Error('Missing EPUB resource: ' + path);
                const manifestItem = Object.values(this.manifest).find(item => item.href === path);
                const type = manifestItem ? manifestItem.mediaType : '';
                if (type === 'text/css' || /\.css$/i.test(path)) {
                    const css = await file.async('text');
                    const nextStack = new Set(stack);
                    nextStack.add(path);
                    const rewritten = await rewriteCss(css, path, nextStack);
                    cache.set(path, 'data:text/css;charset=utf-8,' + encodeURIComponent(rewritten));
                } else {
                    const data = await file.async('base64');
                    cache.set(path, `data:${type || 'application/octet-stream'};base64,${data}`);
                }
            }
            return cache.get(path) + fragment;
        };
        const rewriteCss = async (css, base, stack = new Set()) => {
            const pattern = /url\(\s*(['"]?)([^'")]+)\1\s*\)|@import\s+(['"])([^'"]+)\3/gi;
            const matches = Array.from(css.matchAll(pattern));
            for (const match of matches.reverse()) {
                const url = await resolveResource((match[2] || match[4]).trim(), base, stack);
                const replacement = match[4] ? `@import url("${url}")` : `url("${url}")`;
                css = css.slice(0, match.index) + replacement + css.slice(match.index + match[0].length);
            }
            return css;
        };

        doc.querySelectorAll('script, base').forEach(element => element.remove());
        for (const element of [root, ...root.querySelectorAll('*')]) {
            for (const attr of Array.from(element.attributes)) {
                if (/^on/i.test(attr.name)) element.removeAttribute(attr.name);
            }
            if (element.hasAttribute('style')) {
                element.setAttribute('style', await rewriteCss(element.getAttribute('style'), chapter.href));
            }
            if (element.localName === 'style') {
                element.textContent = await rewriteCss(element.textContent, chapter.href);
            }
            if (element.hasAttribute('srcset')) {
                const candidates = element.getAttribute('srcset').match(/(?:data:[^\s]+|[^\s,]+)(?:\s+[^,]+)?/gi) || [];
                const rewritten = await Promise.all(candidates.map(async candidate => {
                    const match = candidate.trim().match(/^(\S+)(.*)$/);
                    return match ? (await resolveResource(match[1], chapter.href)) + match[2] : '';
                }));
                element.setAttribute('srcset', rewritten.join(', '));
            }
            for (const attr of ['src', 'poster', 'data', 'href', 'xlink:href']) {
                if (!element.hasAttribute(attr)) continue;
                if ((attr === 'href' || attr === 'xlink:href') &&
                    (element.localName === 'a' || (element.localName === 'link' &&
                        !(element.getAttribute('rel') || '').toLowerCase().split(/\s+/).includes('stylesheet')))) continue;
                element.setAttribute(attr, await resolveResource(element.getAttribute(attr), chapter.href));
            }
        }
        if (request !== this.chapterRequest) return;

        const frame = document.createElement('iframe');
        frame.className = 'fixed-page';
        frame.title = 'Fixed layout page';
        frame.setAttribute('sandbox', 'allow-same-origin');
        frame.style.width = width + 'px';
        frame.style.height = height + 'px';
        const frameLoaded = new Promise(resolve => frame.addEventListener('load', () => {
            resolve();
            if (request !== this.chapterRequest) return;
            const frameDoc = frame.contentDocument;
            frameDoc.addEventListener('click', event => {
                const link = event.target.closest('a[href], a[xlink\\:href]');
                if (!link) return;
                const href = link.getAttribute('href') || link.getAttribute('xlink:href');
                if (/^(?:https?:|mailto:|\/\/)/i.test(href)) return;
                event.preventDefault();
                this.handleInternalLink(href);
            });
            frameDoc.addEventListener('keydown', event => {
                if (event.key === 'ArrowLeft') {
                    event.preventDefault();
                    this.previousChapter();
                } else if (event.key === 'ArrowRight') {
                    event.preventDefault();
                    this.nextChapter();
                }
            });
        }, { once: true }));
        const serialized = new XMLSerializer().serializeToString(root);
        frame.srcdoc = isSvg ? `<!DOCTYPE html><html><head><style>html,body{margin:0;width:100%;height:100%;overflow:hidden}svg{width:100%;height:100%}</style></head><body>${serialized}</body></html>` :
            '<!DOCTYPE html>' + serialized;
        this.fixedPageSize = { width, height };
        this.elements.readerContent.classList.add('fixed-layout');
        this.elements.readerContent.replaceChildren(frame);
        this.resizeFixedPage();
        await frameLoaded;
    }

    resizeFixedPage() {
        const container = this.elements.readerContent;
        const frame = container.querySelector('.fixed-page');
        if (!frame || !this.fixedPageSize) return;
        const { width, height } = this.fixedPageSize;
        const scale = Math.min(container.clientWidth / width, container.clientHeight / height);
        frame.style.transform = `scale(${scale})`;
        frame.style.left = (container.clientWidth - width * scale) / 2 + 'px';
        frame.style.top = (container.clientHeight - height * scale) / 2 + 'px';
    }

    async renderContent(htmlContent, baseHref, request = this.chapterRequest) {
        const parser = new DOMParser();
        const doc = parser.parseFromString(htmlContent, 'text/html');
        const body = doc.querySelector('body');

        if (body) {
            // Process images
            const images = body.querySelectorAll('img');
            for (const img of images) {
                const src = img.getAttribute('src');
                if (src && !src.startsWith('http') && !src.startsWith('data:')) {
                    try {
                        // Resolve relative path
                        const imgPath = this.resolveHref(src, baseHref);
                        const imgData = await this.currentBook.file(imgPath).async('base64');
                        const ext = src.split('.').pop().toLowerCase();
                        const mimeType = ext === 'png' ? 'image/png' : 
                                       ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : 
                                       ext === 'gif' ? 'image/gif' : 
                                       ext === 'svg' ? 'image/svg+xml' :
                                       ext === 'webp' ? 'image/webp' : 'image/jpeg';
                        
                        img.src = `data:${mimeType};base64,${imgData}`;
                    } catch (e) {
                        console.warn('Could not load image:', src, e);
                    }
                }
            }

            if (request !== this.chapterRequest) return;
            // Set the content
            this.contentBodyId = body.id;
            this.elements.readerContent.innerHTML = body.innerHTML;
            
            // Process internal links AFTER content is set
            const links = this.elements.readerContent.querySelectorAll('a[href]');
            links.forEach(link => {
                const href = link.getAttribute('href');
                if (href && !href.startsWith('http://') && !href.startsWith('https://') && !href.startsWith('mailto:')) {
                    link.addEventListener('click', (e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        this.handleInternalLink(href);
                    });
                    // Add visual indicator for internal links
                    link.style.cursor = 'pointer';
                }
            });
        } else {
            if (request !== this.chapterRequest) return;
            this.contentBodyId = '';
            this.elements.readerContent.innerHTML = htmlContent;
        }
    }

    resolveHref(href, baseHref) {
        // Remove any fragment identifier for path resolution
        const cleanHref = href.split('#')[0];
        if (!cleanHref) return baseHref; // Just an anchor in current file
        
        // Handle absolute paths
        if (cleanHref.startsWith('/')) {
            return cleanHref.substring(1);
        }
        
        // Get base directory
        const baseParts = baseHref.split('/');
        baseParts.pop(); // Remove filename
        
        // Process relative path
        const hrefParts = cleanHref.split('/');
        
        for (const part of hrefParts) {
            if (part === '..') {
                baseParts.pop();
            } else if (part !== '.' && part !== '') {
                baseParts.push(part);
            }
        }
        
        return baseParts.join('/');
    }

    handleInternalLink(href) {
        console.log('Navigating to:', href);
        
        const [file, anchor] = href.split('#');
        
        if (file) {
            // Navigate to different file
            const currentHref = this.spine[this.currentSpineIndex].href;
            const targetPath = this.resolveHref(decodeURIComponent(file.split('?')[0]), currentHref);
            
            console.log('Current href:', currentHref);
            console.log('Target path:', targetPath);
            
            // Try exact match first
            let spineIndex = this.spine.findIndex(s => s.href === targetPath);
            
            // If not found, try matching by filename only
            if (spineIndex < 0) {
                const targetFilename = targetPath.split('/').pop();
                spineIndex = this.spine.findIndex(s => {
                    const spineFilename = s.href.split('/').pop();
                    return spineFilename === targetFilename;
                });
            }
            
            console.log('Found spine index:', spineIndex);
            
            if (spineIndex >= 0) {
                this.loadChapter(spineIndex, anchor ? decodeURIComponent(anchor) : '');
            } else {
                console.warn('Target file not found in spine:', targetPath);
                // Try to load it anyway if it exists in manifest
                const manifestItem = Object.values(this.manifest).find(m => 
                    m.href === targetPath || m.href.endsWith(file)
                );
                
                if (manifestItem) {
                    console.log('Found in manifest, attempting direct load:', manifestItem.href);
                    this.currentBook.file(manifestItem.href).async('text').then(content => {
                        this.renderContent(content, manifestItem.href);
                    });
                }
            }
        } else if (anchor) {
            clearTimeout(this.scrollTimeout);
            this.autoAdvanceSuppressed = true;
            const element = this.findContentAnchor(decodeURIComponent(anchor));
            if (element) {
                this.scrollToContentAnchor(element);
            } else {
                console.warn('Anchor not found:', anchor);
            }
        }
    }

    findContentAnchor(anchor) {
        const frame = this.elements.readerContent.querySelector('.fixed-page');
        const root = frame ? frame.contentDocument : this.elements.readerContent;
        if (!root) return null;
        if (!frame && this.contentBodyId === anchor) return root;
        return Array.from(root.querySelectorAll('[id], a[name]')).find(element =>
            element.id === anchor || (element.localName === 'a' && element.getAttribute('name') === anchor)
        );
    }

    scrollToContentAnchor(element) {
        if (element === this.elements.readerContent) {
            element.scrollTop = 0;
        } else {
            element.scrollIntoView({ block: 'start' });
        }
    }

    previousChapter() {
        if (this.currentSpineIndex > 0) {
            this.loadChapter(this.currentSpineIndex - 1);
        }
    }

    nextChapter() {
        if (this.currentSpineIndex < this.spine.length - 1) {
            this.loadChapter(this.currentSpineIndex + 1);
        }
    }

    updateNavButtons() {
        this.elements.prevChapter.disabled = this.currentSpineIndex === 0;
        this.elements.nextChapter.disabled = this.currentSpineIndex === this.spine.length - 1;
        this.elements.bottomPrevChapter.disabled = this.currentSpineIndex === 0;
        this.elements.bottomNextChapter.disabled = this.currentSpineIndex === this.spine.length - 1;
    }

    updateProgress() {
        const progress = ((this.currentSpineIndex + 1) / this.spine.length) * 100;
        this.elements.progressFill.style.width = progress + '%';
        this.elements.pageInfo.textContent = `${this.currentSpineIndex + 1} / ${this.spine.length}`;
    }

    updateActiveTocItem(tocIndex = -1) {
        if (tocIndex < 0) {
            tocIndex = this.toc.findIndex(item => item.spineIndex === this.currentSpineIndex && !item.anchor);
            if (tocIndex < 0) tocIndex = this.toc.findIndex(item => item.spineIndex === this.currentSpineIndex);
        }
        document.querySelectorAll('.toc-item').forEach(item => {
            item.classList.toggle('active', Number.parseInt(item.dataset.index, 10) === tocIndex);
        });
    }

    applyTheme(theme) {
        const reader = this.elements.readerContent;
        const container = document.querySelector('.reader-container');
        
        switch(theme) {
            case 'light':
                container.style.background = 'white';
                reader.style.color = '#2C2C2C';
                break;
            case 'sepia':
                container.style.background = '#F4ECD8';
                reader.style.color = '#5C4A2F';
                break;
            case 'dark':
                container.style.background = '#1a1a1a';
                reader.style.color = '#E8E3DC';
                break;
        }
    }
}

// Initialize the reader when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
    window.epubReader = new EPUBReader();
});
