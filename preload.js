const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('papyrusRecent', {
    list: () => ipcRenderer.invoke('recent:list'),
    add: (source) => ipcRenderer.invoke('recent:add', source),
    read: async (item) => {
        const buffer = await ipcRenderer.invoke('recent:read', item.path);
        return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
    },
    onOpenFile: (callback) => ipcRenderer.on('open-file', (event, filePath) => callback(filePath))
});