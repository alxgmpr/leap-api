import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parse } from "yaml";
import { templatePath } from "../lib/route-to-path.ts";

// RA3 SubscribeRequest results, one live id per template.
const matrix = JSON.parse(
  readFileSync("fixtures/subscribe-matrix.json", "utf8"),
) as Record<string, { status: string }>;
const spec = parse(readFileSync("dist/openapi.yaml", "utf8")) as {
  paths: Record<string, Record<string, Record<string, unknown> | unknown>>;
};

const status = new Map<string, string>();
for (const [url, { status: s }] of Object.entries(matrix)) {
  status.set(templatePath(url), s.split(" ")[0] as string);
}
// Subscribes from the gap probe (button events and the like).
const gap = JSON.parse(readFileSync("fixtures/gap-probe.json", "utf8")) as {
  frames: {
    type: string;
    url: string;
    response: { header?: { StatusCode?: string } };
  }[];
};
for (const f of gap.frames.filter((f) => f.type === "SubscribeRequest")) {
  const code = f.response.header?.StatusCode?.split(" ")[0];
  if (code) status.set(templatePath(f.url), code);
}
const marked = new Set(
  Object.entries(spec.paths)
    .filter(
      ([, item]) =>
        item["x-leap-subscribable"] ||
        (item.get as Record<string, unknown> | undefined)?.[
          "x-leap-subscribable"
        ],
    )
    .map(([path]) => path),
);

test("every route RA3 accepted a subscribe on is marked subscribable", () => {
  const accepted = [...status].filter(([, s]) => s === "200" || s === "204");
  assert.ok(accepted.length > 0);
  assert.deepEqual(
    accepted.map(([p]) => p).filter((p) => spec.paths[p] && !marked.has(p)),
    [],
  );
});

test("no subscribable mark sits on a route RA3 refused with 405", () => {
  assert.deepEqual(
    [...marked].filter((p) => status.get(p) === "405"),
    [],
  );
});
