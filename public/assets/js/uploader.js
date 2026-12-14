// Uploads one file straight to private storage:
//   1. ask our server for an upload ticket (it checks the type and size),
//   2. send the bytes directly to storage (with progress),
//   3. ask our server to check what arrived (size + real file type, artwork size) before it can be used.
import { api, randomKey } from "/assets/js/app.js";

// A random key that ties this tab's uploads to the form that will use them. Kept for the tab's lifetime.
export function uploadSession(name = "ks-upload-session") {
  let k = sessionStorage.getItem(name);
  if (!k || k.length < 20) { k = randomKey(40); sessionStorage.setItem(name, k); }
  return k;
}

export function checkLocal(file, kind, rules) {
  const r = rules?.[kind];
  if (!r) return null;
  const ext = (file.name.split(".").pop() || "").toLowerCase();
  if (!file.name.includes(".") || !r.extensions.includes(ext)) return `That file type isn't accepted here. Use ${r.extensions.map((e) => e.toUpperCase()).join(", ")}.`;
  if (file.size < 1) return "That file is empty.";
  if (file.size > r.max_bytes) return `That file is too large. The limit is ${Math.round(r.max_bytes / 1024 / 1024)} MB.`;
  return null;
}

// Square and big enough? Checked in the browser first so nobody waits for a large upload that will be refused.
export function imageCheck(file, minPx) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth, h = img.naturalHeight;
      URL.revokeObjectURL(url);
      if (w !== h) resolve(`Cover artwork must be square. This image is ${w} × ${h} pixels.`);
      else if (w < minPx) resolve(`This image is ${w} × ${h} pixels. Use at least ${minPx} × ${minPx}; 3000 × 3000 is recommended.`);
      else resolve(null);
    };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(null); }; // let the server decide
    img.src = url;
  });
}

export function put(upload, file, mime, onProgress, signal) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open(upload.method || "PUT", upload.url);
    for (const [k, v] of Object.entries(upload.headers || {})) x.setRequestHeader(k, v);
    x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(e.loaded / e.total); };
    x.onload = () => (x.status >= 200 && x.status < 300 ? resolve() : reject(new Error(x.status === 413 ? "That file is too large." : "The upload didn't finish. Please try again.")));
    x.onerror = () => reject(new Error("The upload was interrupted. Check your connection and try again."));
    x.onabort = () => reject(Object.assign(new Error("Upload cancelled."), { name: "AbortError" }));
    signal?.addEventListener("abort", () => x.abort());
    x.send(file.slice(0, file.size, mime || file.type));
  });
}

export async function uploadFile(file, kind, sessionKey, { onProgress, signal } = {}) {
  const start = await api("/api/uploads", { method: "POST", body: { kind, name: file.name, size: file.size, type: file.type, session_key: sessionKey } });
  onProgress?.(0);
  await put(start.upload, file, start.file.mime, onProgress, signal);
  onProgress?.(1);
  const done = await api(`/api/uploads/${encodeURIComponent(start.file.id)}/complete`, { method: "POST", body: { session_key: sessionKey } });
  return done.file;
}
