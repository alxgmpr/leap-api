import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import test from "node:test";

test("every internal link and anchor in the built site resolves", () => {
  const files = readdirSync("site", { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".html"))
    .map((f) => join("site", f));
  const html = new Map(files.map((f) => [f, readFileSync(f, "utf8")]));
  const ids = new Map(
    files.map((f) => [
      f,
      new Set(
        [...(html.get(f) ?? "").matchAll(/id="([^"]+)"/g)].map((m) => m[1]),
      ),
    ]),
  );
  const broken: string[] = [];
  for (const [file, text] of html) {
    for (const [, href] of text.matchAll(/href="([^"]+)"/g)) {
      if (!href || /^https?:/.test(href)) continue;
      const [path, hash] = href.split("#");
      const target = path ? normalize(join(dirname(file), path)) : file;
      if (
        !existsSync(target) ||
        (hash && target.endsWith(".html") && !ids.get(target)?.has(hash))
      )
        broken.push(`${file} -> ${href}`);
    }
  }
  assert.deepEqual([...new Set(broken)], []);
});
