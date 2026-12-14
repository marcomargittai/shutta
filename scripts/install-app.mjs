// Copies the built app (release/mac-*/<name>.app) into /Applications, replacing an older copy.
import { execFileSync } from "node:child_process";
import { accessSync, constants, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const root = path.join(import.meta.dirname, "..");
const name = `${JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).productName}.app`;
const dir = readdirSync(path.join(root, "release")).find((d) => d.startsWith("mac") && existsSync(path.join(root, "release", d, name)));
if (!dir) throw new Error(`No ${name} in release/. Run pnpm app first.`);
const from = path.join(root, "release", dir, name);
// /Applications is writable only for admin users. A standard user gets ~/Applications (Finder, Spotlight and
// `open -a` find it there too). An older copy in the other place is left alone.
const writable = (d) => {
  try {
    accessSync(d, constants.W_OK);
    return true;
  } catch {
    return false;
  }
};
const apps = writable("/Applications") ? "/Applications" : path.join(os.homedir(), "Applications");
mkdirSync(apps, { recursive: true });
const to = path.join(apps, name);
// "Film Board" is the app's old name: quit and remove that copy too, so only one is left.
for (const old of [name, "Film Board.app"]) {
  try {
    execFileSync("osascript", ["-e", `quit app "${old.replace(/\.app$/, "")}"`], { stdio: "ignore" });
  } catch {}
}
execFileSync("rm", ["-rf", to, path.join(apps, "Film Board.app")]);
execFileSync("ditto", [from, to]);
// Signed with the same local certificate every time (scripts/make-signing-cert.sh), macOS keeps trusting the app
// across updates: no new prompts for the Documents folder or the Keychain. Without the certificate it stays ad hoc.
const IDENTITY = "Film Board Local Signing";
let signed = false;
try {
  execFileSync("security", ["find-certificate", "-c", IDENTITY], { stdio: "ignore" });
  execFileSync("codesign", ["--force", "--deep", "--sign", IDENTITY, to], { stdio: "inherit" });
  signed = true;
} catch {}
console.log(`Installed ${to}${signed ? `, signed with "${IDENTITY}"` : " (ad hoc: run zsh scripts/make-signing-cert.sh once to stop the prompts after updates)"}`);
