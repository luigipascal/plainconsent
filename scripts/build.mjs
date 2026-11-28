import { cpSync, copyFileSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = join(root, "public");

mkdirSync(join(root, "dist"), { recursive: true });
mkdirSync(join(root, "dist", "v2"), { recursive: true });
copyFileSync(join(root, "src", "plainconsent.js"), join(root, "dist", "plainconsent.js"));
copyFileSync(join(root, "src", "plainconsent.css"), join(root, "dist", "plainconsent.css"));
copyFileSync(join(root, "src", "v2", "plainconsent.js"), join(root, "dist", "v2", "plainconsent.js"));
copyFileSync(join(root, "src", "v2", "plainconsent.css"), join(root, "dist", "v2", "plainconsent.css"));

rmSync(publicDir, { recursive: true, force: true });
mkdirSync(publicDir, { recursive: true });
copyFileSync(join(root, "index.html"), join(publicDir, "index.html"));
cpSync(join(root, "dist"), join(publicDir, "dist"), { recursive: true });
cpSync(join(root, "dist", "v2"), join(publicDir, "v2"), { recursive: true });
cpSync(join(root, "brand"), join(publicDir, "brand"), { recursive: true });

console.log("Built dist/ (v1 preserved), dist/v2/ (v2), and public/ (Netlify publish folder)");
