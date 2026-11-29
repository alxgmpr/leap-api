import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Ajv } from "ajv";
import addFormats from "ajv-formats";
import { parse } from "yaml";
import { templatePath } from "../lib/route-to-path.ts";

// RA3 office write run: echoes and zone commands, each with its reply.
type Frame = { type: string; url: string; body: unknown };
type Reply = {
  header: { StatusCode?: string };
  body: Record<string, unknown> | null;
};
type Sent = { frame?: Frame; restore?: Frame; reply: Reply };
type Step = { kind: string; target: string; sent: Sent[] };

const { steps } = JSON.parse(
  readFileSync("fixtures/write-probe.json", "utf8"),
) as { steps: Step[] };
const doc = parse(readFileSync("dist/openapi.yaml", "utf8")) as {
  paths: Record<string, Record<string, Record<string, unknown>>>;
  components: { schemas: Record<string, unknown> };
};
const ajv = new Ajv({ strict: false, allErrors: true });
addFormats(ajv);

const METHOD: Record<string, string> = {
  CreateRequest: "post",
  UpdateRequest: "put",
  DeleteRequest: "delete",
};
const sent = steps.flatMap((s) =>
  s.sent.map(({ frame, restore, reply }) => {
    const f = (frame ?? restore) as Frame;
    const code = (reply.header.StatusCode ?? "").split(" ")[0] as string;
    return { f, code, reply, path: templatePath(f.url) };
  }),
);

test("the run covers both outcomes", () => {
  assert.ok(sent.some((s) => s.code.startsWith("2")));
  assert.ok(sent.some((s) => s.code === "400" || s.code === "405"));
});

for (const { f, code, reply, path } of sent) {
  const op = doc.paths[path]?.[METHOD[f.type] as string] as
    | { responses: Record<string, Record<string, unknown>> }
    | undefined;

  if (code === "405") {
    test(`${f.type} ${f.url} 405: the spec has no such operation`, () => {
      assert.equal(op, undefined);
    });
    continue;
  }

  test(`${f.type} ${f.url} ${code}: documented and conforming`, () => {
    assert.ok(op, `${path} has no ${METHOD[f.type]}`);
    const response = op.responses[code];
    assert.ok(response, `${path} ${METHOD[f.type]} does not document ${code}`);
    const ref = (
      response.content as
        | { "application/json"?: { schema?: { $ref?: string } } }
        | undefined
    )?.["application/json"]?.schema?.$ref;
    if (!code.startsWith("2")) return;
    assert.ok(ref, `${code} response has no schema`);
    const name = ref.replace("#/components/schemas/", "");
    const validate = ajv.compile({
      ...(doc.components.schemas[name] as object),
      components: doc.components,
    });
    const key = Object.keys(reply.body ?? {})[0] as string;
    assert.ok(
      validate(reply.body?.[key]),
      ajv.errorsText(validate.errors, { separator: "\n  " }),
    );
  });
}
