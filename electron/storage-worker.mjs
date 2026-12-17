// Settings > Storage and add-ons measures here, on its own thread (see storageState in electron/storage.mjs).
import { parentPort, workerData } from "node:worker_threads";
import { measure } from "./storage.mjs";

measure(workerData.data).then(
  (m) => parentPort.postMessage(m),
  (e) => parentPort.postMessage({ error: String(e?.message ?? e) }),
);
