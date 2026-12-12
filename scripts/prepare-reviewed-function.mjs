import { readFile, writeFile } from "node:fs/promises";
import { resolve, relative, isAbsolute } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const releases = JSON.parse(await readFile(new URL("../supabase/releases/20261211/functions.json", import.meta.url), "utf8"));

export async function prepareFunction(original) {
  const release = releases[original.slug];
  if (!release || original.version !== release.version ||
      original.ezbr_sha256 !== release.bundle_sha256 || original.verify_jwt !== release.verify_jwt) {
    throw Error("The deployed function differs from the reviewed version. Refresh the comparison before continuing.");
  }
  const files = new Map(original.files.map(file => [file.name, file.content]));
  for (const path of release.remove ?? []) files.delete(path);
  for (const [name, source] of Object.entries(release.replace)) {
    const path = resolve(root, source);
    const location = relative(root, path);
    if (isAbsolute(location) || location.startsWith("..")) throw Error("Source outside this checkout.");
    files.set(name, await readFile(path, "utf8"));
  }
  if (!files.has(release.entrypoint)) throw Error("Missing reviewed entry point.");
  return {
    name: original.slug, verify_jwt: release.verify_jwt, entrypoint_path: release.entrypoint,
    files: Array.from(files, ([name, content]) => ({ name, content }))
  };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) throw Error("Usage: node scripts/prepare-reviewed-function.mjs original.json candidate.json");
  const original = JSON.parse(await readFile(input, "utf8"));
  const candidate = await prepareFunction(original);
  await writeFile(output, JSON.stringify(candidate), { flag: "wx" });
}
