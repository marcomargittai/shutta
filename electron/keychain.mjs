// Small secrets in the macOS Keychain, each as its own item, read and written through Apple's `security` tool (the
// same way generate.mjs keeps the ElevenLabs key, so the app never asks for the Mac's password). Values are stored
// base64-encoded, so JSON and any character in a key go through `security -i` safely.

import { spawn } from "node:child_process";

function security(args, input) {
  return new Promise((resolve) => {
    const p = spawn("/usr/bin/security", args, { stdio: ["pipe", "pipe", "ignore"] });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.on("error", () => resolve({ ok: false, out: "" }));
    p.on("close", (code) => resolve({ ok: code === 0, out: out.trim() }));
    p.stdin.end(input ?? "");
  });
}

/** The value kept under `service`, or null. */
export async function readSecret(service, account) {
  const r = await security(["find-generic-password", "-s", service, "-a", account, "-w"]);
  if (!r.ok || !r.out) return null;
  try {
    return Buffer.from(r.out, "base64").toString("utf8") || null;
  } catch {
    return null;
  }
}

export async function writeSecret(service, account, value) {
  const b64 = Buffer.from(String(value), "utf8").toString("base64");
  // Interactive mode reads the command from stdin, so the value never shows up in the process list.
  const r = await security(["-i"], `add-generic-password -U -s "${service}" -a ${account} -w ${b64}\n`);
  if (!r.ok || (await readSecret(service, account)) !== String(value)) throw new Error("Could not save it in the Keychain.");
}

export async function removeSecret(service, account) {
  await security(["delete-generic-password", "-s", service, "-a", account]);
}
