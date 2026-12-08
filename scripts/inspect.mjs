// Look inside the running app (for checks by Claude or by hand).
// Start the app with FILM_BOARD_DEBUG_PORT=9333, then:
//   node scripts/inspect.mjs eval "document.title"
//   node scripts/inspect.mjs shot out.png
const port = process.env.FILM_BOARD_DEBUG_PORT || 9333;
const [cmd, arg] = process.argv.slice(2);

const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const page = targets.find((t) => t.type === "page");
if (!page) throw new Error("No app window found");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((ok) => ws.addEventListener("open", ok));
let id = 0;
const call = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const my = ++id;
    const on = (e) => {
      const m = JSON.parse(e.data);
      if (m.id !== my) return;
      ws.removeEventListener("message", on);
      m.error ? reject(new Error(m.error.message)) : resolve(m.result);
    };
    ws.addEventListener("message", on);
    ws.send(JSON.stringify({ id: my, method, params }));
  });

if (cmd === "eval") {
  const r = await call("Runtime.evaluate", { expression: arg, awaitPromise: true, returnByValue: true });
  console.log(JSON.stringify(r.result.value ?? r.exceptionDetails ?? r.result, null, 2));
} else if (cmd === "shot") {
  const { writeFile } = await import("node:fs/promises");
  const r = await call("Page.captureScreenshot", { format: "png" });
  await writeFile(arg || "shot.png", Buffer.from(r.data, "base64"));
  console.log(arg || "shot.png");
} else {
  console.log('Usage: node scripts/inspect.mjs eval "<js>" | shot <file.png>');
}
ws.close();
