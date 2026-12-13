// Gleiche Schnittstelle wie im GTK-Fenster: window.webkit.messageHandlers.docinaZoom.postMessage(prozent)
// (die Oberfläche meldet darüber die Ansichtsgröße, siehe public/js/zoom.js)
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('webkit', {
  messageHandlers: {
    docinaZoom: { postMessage: (percent) => ipcRenderer.send('docina:zoom', Number(percent)) },
  },
});
