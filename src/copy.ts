/** Copy text: the page's clipboard first, and if that refuses (no focus, no permission), macOS's own through the app. */
export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    await fetch("/api/clipboard", { method: "POST", body: text });
  }
}
