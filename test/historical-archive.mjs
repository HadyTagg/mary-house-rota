// Emit the exact requested revision from the checkout or the original release bundle.
import {execFileSync, spawnSync} from "node:child_process";
import {existsSync} from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

const [commit, scratch] = process.argv.slice(2);
const root = fileURLToPath(new URL("../", import.meta.url));
let repository = root;
if (spawnSync("git", ["-C", root, "cat-file", "-e", commit + "^{commit}"]).status !== 0) {
  const bundle = path.resolve(root, "../Mary_House_Rota_TEST.bundle");
  if (!existsSync(bundle)) {
    throw new Error("Historical migration requires commit " + commit + " in the checkout or the original release bundle at " + bundle);
  }
  repository = path.join(scratch, "history.git");
  if (!existsSync(repository)) execFileSync("git", ["clone", "--quiet", "--bare", bundle, repository]);
}
process.stdout.write(execFileSync("git", ["-C", repository, "archive", commit], {maxBuffer: 5e6}));
