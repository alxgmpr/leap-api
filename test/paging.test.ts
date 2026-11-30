import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parse } from "yaml";
import { templatePath } from "../lib/route-to-path.ts";

type Frame = {
  request: { url: string; header?: { Paging?: unknown } };
  response: {
    header?: { StatusCode?: string; Paging?: { ContinuationToken?: string } };
  };
};

const spec = parse(readFileSync("dist/openapi.yaml", "utf8")) as {
  paths: Record<string, { get?: Record<string, unknown> }>;
};
const { frames: pagingFrames } = JSON.parse(
  readFileSync("fixtures/paging.json", "utf8"),
) as { frames: Frame[] };
// The gap probe's frames carry `url` and `response` at the top level.
const { frames: gapFrames } = JSON.parse(
  readFileSync("fixtures/gap-probe.json", "utf8"),
) as { frames: { type: string; url: string; response: Frame["response"] }[] };
const frames: Frame[] = [
  ...pagingFrames,
  ...gapFrames
    .filter((f) => f.type === "ReadRequest")
    .map((f) => ({ request: { url: f.url }, response: f.response })),
];

const pathOf = (url: string) => templatePath(url.split("?")[0] as string);

const pagedPaths = new Set(
  frames
    .filter((f) => f.request.header?.Paging)
    .filter((f) => f.response.header?.Paging?.ContinuationToken)
    .map((f) => pathOf(f.request.url)),
);
const wherePaths = new Set(
  frames
    .filter((f) => f.request.url.includes("?where="))
    .filter((f) => f.response.header?.StatusCode?.startsWith("200"))
    .map((f) => pathOf(f.request.url)),
);

const marked = (pred: (get: Record<string, unknown>) => boolean) =>
  Object.entries(spec.paths)
    .filter(([, item]) => item.get && pred(item.get))
    .map(([path]) => path);

test("every x-leap-pageable GET has a captured page with a ContinuationToken", () => {
  const paged = marked((get) => get["x-leap-pageable"] === true);
  assert.ok(paged.length > 0);
  assert.deepEqual(
    paged.filter((p) => !pagedPaths.has(p)),
    [],
  );
});

test("every GET with a where parameter has a captured filtered 200", () => {
  const withWhere = marked((get) =>
    ((get.parameters ?? []) as { name?: string; in?: string }[]).some(
      (p) => p.in === "query" && p.name === "where",
    ),
  );
  assert.ok(withWhere.length > 0);
  assert.deepEqual(
    withWhere.filter((p) => !wherePaths.has(p)),
    [],
  );
});

test("no path in the spec is a paging or query pseudo-route", () => {
  assert.deepEqual(
    Object.keys(spec.paths).filter(
      (p) =>
        /paging/.test(p) ||
        (/\/query$/.test(p) && spec.paths[p]?.get !== undefined),
    ),
    [],
  );
});

test("every documented where key has a captured filtered 200", () => {
  const ok = new Set(
    frames
      .filter((f) => f.response.header?.StatusCode?.startsWith("200"))
      .flatMap((f) => {
        const [url, query] = f.request.url.split("?where=");
        const key = query?.split(":")[0];
        return key ? [`${pathOf(url as string)} ${key}`] : [];
      }),
  );
  const documented = Object.entries(spec.paths).flatMap(([path, item]) =>
    ((item.get?.parameters ?? []) as { name?: string; description?: string }[])
      .filter((p) => p.name === "where")
      .flatMap((p) => {
        const keys =
          p.description?.split("Keys:")[1]?.split(/\.(?:\s|$)/)[0] ?? "";
        return [...keys.matchAll(/`([\w.]+)`/g)].map((m) => `${path} ${m[1]}`);
      }),
  );
  assert.ok(documented.length > 0);
  assert.deepEqual(
    documented.filter((k) => !ok.has(k)),
    [],
  );
});
