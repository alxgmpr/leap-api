import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { parse, stringify } from "yaml";
import { templatePath } from "../lib/route-to-path.ts";

type Node = Record<string, unknown>;

const readDir = (dir: string) =>
  readdirSync(dir)
    .filter((f) => f.endsWith(".yaml"))
    .map(
      (f) =>
        [
          basename(f, ".yaml"),
          parse(readFileSync(`${dir}/${f}`, "utf8")),
        ] as const,
    );

const doc = parse(readFileSync("spec/openapi.yaml", "utf8")) as {
  paths: Record<string, Node>;
  components: { schemas: Record<string, unknown> };
  tags: { name: string }[];
};

for (const [name, schema] of readDir("spec/components/schemas"))
  doc.components.schemas[name] = schema;
for (const [, items] of readDir("spec/paths")) Object.assign(doc.paths, items);

// x-leap-platforms on each GET: the platforms that answered it 200 OK.
const PROBES = {
  ra3: [
    "ra3",
    "spec-read",
    "sweep-read",
    "spec-read-indoubt",
    "spec-read-expanded",
    "spec-read-presets",
  ],
  caseta: [
    "caseta",
    "spec-read-caseta",
    "spec-read-caseta-bare",
    "spec-read-caseta-configured",
  ],
};
const ok: Record<string, Set<string>> = {};
for (const [platform, files] of Object.entries(PROBES)) {
  for (const file of files) {
    const probes = JSON.parse(
      readFileSync(`fixtures/${file}.json`, "utf8"),
    ) as Record<string, { status: string }>;
    for (const [url, { status }] of Object.entries(probes)) {
      if (!status.startsWith("200")) continue;
      const path = templatePath(url);
      ok[path] = (ok[path] ?? new Set()).add(platform);
    }
  }
}
for (const [path, item] of Object.entries(doc.paths)) {
  const get = item.get as Node | undefined;
  if (get && ok[path]) get["x-leap-platforms"] = [...ok[path]].sort().reverse();
}

doc.tags = [
  ...new Set(Object.keys(doc.paths).map((p) => p.split("/")[1] as string)),
]
  .sort()
  .map((name) => ({ name }));

mkdirSync("dist", { recursive: true });
writeFileSync("dist/openapi.yaml", stringify(doc), "utf8");
console.log(
  `bundled ${Object.keys(doc.paths).length} paths, ${Object.keys(doc.components.schemas).length} schemas`,
);
