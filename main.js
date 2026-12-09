const { app, BrowserWindow, Menu, dialog, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');

const MAX_RECENT_BOOKS = 5;

// recent-books.json lives next to the app; falls back to userData when the app folder is read-only (packaged)
function recentFilePath() {
    return app.isPackaged
        ? path.join(app.getPath('userData'), 'recent-books.json')
        : path.join(__dirname, 'recent-books.json');
}

function readRecent() {
    try {
        const items = JSON.parse(fs.readFileSync(recentFilePath(), 'utf8'));
        return Array.isArray(items) ? items.filter(i => i && i.path).slice(0, MAX_RECENT_BOOKS) : [];
    } catch (e) {
        return [];
    }
}

ipcMain.handle('recent:list', () => readRecent());
ipcMain.handle('recent:add', (event, item) => {
    if (!item || !item.path) return;
    const items = readRecent().filter(i => i.path !== item.path);
    items.unshift({ name: item.name || path.basename(item.path), path: item.path });
    fs.writeFileSync(recentFilePath(), JSON.stringify(items.slice(0, MAX_RECENT_BOOKS), null, 2));
});
ipcMain.handle('recent:read', (event, filePath) => fs.readFileSync(filePath));

let mainWindow;

function createWindow() {
    mainWindow = new BrowserWindow({
        width: 1400,
        height: 900,
        minWidth: 800,
        minHeight: 600,
        backgroundColor: '#FBF8F3',
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            webSecurity: true,
            preload: path.join(__dirname, 'preload.js')
        },
        title: 'Papyrus - EPUB Reader',
        autoHideMenuBar: true
    });

    mainWindow.loadFile('epub-reader.html');

    // Create application menu
    const template = [
        {
            label: 'File',
            submenu: [
                {
                    label: 'Open EPUB...',
                    accelerator: 'CmdOrCtrl+O',
                    click: async () => {
                        const result = await dialog.showOpenDialog(mainWindow, {
                            properties: ['openFile'],
                            filters: [
                                { name: 'EPUB Files', extensions: ['epub'] },
                                { name: 'All Files', extensions: ['*'] }
                            ]
                        });

                        if (!result.canceled && result.filePaths.length > 0) {
                            // Send file path to renderer
                            mainWindow.webContents.send('open-file', result.filePaths[0]);
                        }
                    }
                },
                { type: 'separator' },
                {
                    label: 'Exit',
                    accelerator: 'Alt+F4',
                    click: () => app.quit()
                }
            ]
        },
        {
            label: 'View',
            submenu: [
                {
                    label: 'Toggle Sidebar',
                    accelerator: 'CmdOrCtrl+B',
                    click: () => {
                        mainWindow.webContents.send('toggle-sidebar');
                    }
                },
                { type: 'separator' },
                {
                    label: 'Zoom In',
                    accelerator: 'CmdOrCtrl+Plus',
                    role: 'zoomIn'
                },
                {
                    label: 'Zoom Out',
                    accelerator: 'CmdOrCtrl+-',
                    role: 'zoomOut'
                },
                {
                    label: 'Reset Zoom',
                    accelerator: 'CmdOrCtrl+0',
                    role: 'resetZoom'
                },
                { type: 'separator' },
                {
                    label: 'Toggle Developer Tools',
                    accelerator: 'F12',
                    click: () => mainWindow.webContents.toggleDevTools()
                }
            ]
        },
        {
            label: 'Navigation',
            submenu: [
                {
                    label: 'Previous Chapter',
                    accelerator: 'Left',
                    click: () => {
                        mainWindow.webContents.send('nav-prev');
                    }
                },
                {
                    label: 'Next Chapter',
                    accelerator: 'Right',
                    click: () => {
                        mainWindow.webContents.send('nav-next');
                    }
                }
            ]
        },
        {
            label: 'Help',
            submenu: [
                {
                    label: 'About Papyrus',
                    click: () => {
                        dialog.showMessageBox(mainWindow, {
                            type: 'info',
                            title: 'About Papyrus',
                            message: 'Papyrus EPUB Reader',
                            detail: 'Version 1.3.0\n\nA modern EPUB reader for Windows 11.\n\nSupports EPUB 2 and EPUB 3 formats.'
                        });
                    }
                },
                {
                    label: 'Documentation',
                    click: async () => {
                        const { shell } = require('electron');
                        await shell.openExternal('https://www.w3.org/publishing/epub3/');
                    }
                }
            ]
        }
    ];

    const menu = Menu.buildFromTemplate(template);
    Menu.setApplicationMenu(menu);

    mainWindow.on('closed', () => {
        mainWindow = null;
    });
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
        app.quit();
    }
});

app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
    }
});

// Handle file associations (when user double-clicks .epub file)
app.on('open-file', (event, filePath) => {
    event.preventDefault();
    if (mainWindow) {
        mainWindow.webContents.send('open-file', filePath);
    }
});
