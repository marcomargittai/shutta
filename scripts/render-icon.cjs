// Turns build/icon.svg into build/icon.png (1024 px, transparent corners) for electron-builder.
// Run: pnpm icon
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

app.dock?.hide();
app.whenReady().then(async () => {
  const svg = fs.readFileSync(path.join(__dirname, "../build/icon.svg"), "utf8");
  const win = new BrowserWindow({ width: 1024, height: 1024, show: false, transparent: true, frame: false, webPreferences: { offscreen: true } });
  win.webContents.setZoomFactor(1);
  const html = `<html><body style="margin:0;background:transparent">${svg}</body></html>`;
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  await new Promise((r) => setTimeout(r, 500));
  const image = await win.webContents.capturePage({ x: 0, y: 0, width: 1024, height: 1024 });
  const out = image.getSize().width === 1024 ? image : image.resize({ width: 1024, height: 1024 });
  fs.writeFileSync(path.join(__dirname, "../build/icon.png"), out.toPNG());
  app.quit();
});
