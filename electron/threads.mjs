// Imported first by main.mjs, before anything touches the disk. Node reads files on a small pool of worker threads
// (4 by default). A file that macOS has moved to iCloud blocks its worker until it comes back, and four of those used
// to stop every board, picture and video at once. More workers keep the rest of the app answering meanwhile.
process.env.UV_THREADPOOL_SIZE ??= "64";
