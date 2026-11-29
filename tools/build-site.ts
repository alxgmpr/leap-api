import {
  cpSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { marked } from "marked";
import { parse } from "yaml";
import { templatePath } from "../lib/route-to-path.ts";

// biome-ignore lint/suspicious/noExplicitAny: walks arbitrary OpenAPI nodes
type Node = Record<string, any>;

const OUT = "site";

marked.use({
  renderer: {
    heading({ tokens, depth, text }) {
      const id = text
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
      return `<h${depth} id="${id}">${this.parser.parseInline(tokens)}</h${depth}>\n`;
    },
  },
});
const doc = parse(readFileSync("dist/openapi.yaml", "utf8")) as Node;
const schemas = doc.components.schemas as Record<string, Node>;

const VERBS: Record<string, string> = {
  get: "Read",
  post: "Create",
  put: "Update",
  delete: "Delete",
};
const PLATFORM: Record<string, string> = { ra3: "RA3", caseta: "Caseta" };

const esc = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
const anchor = (path: string) =>
  path
    .replace(/[{}]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
const refName = (ref: string) => ref.split("/").pop() as string;
const schemaLink = (name: string, root: string) =>
  `<a href="${root}schema/${name}.html"><code>${name}</code></a>`;

// One example 200 body per path template, from the read probes.
const examples: Record<string, unknown> = {};
for (const file of [
  "ra3",
  "spec-read",
  "sweep-read",
  "caseta",
  "spec-read-caseta",
  "spec-read-caseta-bare",
]) {
  const probes = JSON.parse(
    readFileSync(`fixtures/${file}.json`, "utf8"),
  ) as Record<string, { status: string; body?: unknown }>;
  for (const [url, { status, body }] of Object.entries(probes)) {
    const key = templatePath(url);
    if (status.startsWith("200") && body && !(key in examples))
      examples[key] = body;
  }
}
const trim = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.slice(0, 2).map(trim)
    : v && typeof v === "object"
      ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, trim(x)]))
      : v;

function typeHtml(node: Node | undefined, root: string): string {
  if (!node || Object.keys(node).length === 0) return "any";
  if (node.$ref) {
    const target = schemas[refName(node.$ref)];
    const values =
      target?.enum?.length <= 8
        ? ` <span class="eg">${target.enum.join(" | ")}</span>`
        : "";
    return schemaLink(refName(node.$ref), root) + values;
  }
  const alts = node.oneOf ?? node.anyOf;
  if (alts) return alts.map((n: Node) => typeHtml(n, root)).join(" | ");
  if (node.allOf)
    return node.allOf.map((n: Node) => typeHtml(n, root)).join(" &amp; ");
  if (node.enum)
    return node.enum
      .map((v: string) => `<code>${esc(String(v))}</code>`)
      .join(" | ");
  if (node.type === "array") return `${typeHtml(node.items, root)}[]`;
  if (node.type === "object" && !node.properties) return "<code>{}</code>";
  let t = esc(String(node.type ?? "any"));
  if (node.minimum !== undefined && node.maximum !== undefined)
    t += ` (${node.minimum}–${node.maximum})`;
  const eg = node.example ?? node.examples?.slice(0, 4).join(", ");
  if (eg !== undefined) t += ` <span class="eg">e.g. ${esc(String(eg))}</span>`;
  return t;
}

function fieldsHtml(node: Node, root: string): string {
  const props: Record<string, Node> = {};
  const required = new Set<string>(node.required ?? []);
  const bases: string[] = [];
  for (const part of node.allOf ?? []) {
    if (part.$ref) bases.push(schemaLink(refName(part.$ref), root));
    Object.assign(props, part.properties);
    for (const r of part.required ?? []) required.add(r);
  }
  Object.assign(props, node.properties);
  const rows = Object.entries(props)
    .map(
      ([k, v]) =>
        `<tr><td><code>${k}</code>${required.has(k) ? ' <span class="req">required</span>' : ""}</td><td>${typeHtml(v, root)}</td></tr>`,
    )
    .join("");
  return (
    (bases.length ? `<p>Includes ${bases.join(", ")}.</p>` : "") +
    (rows
      ? `<table><thead><tr><th>Field</th><th>Type</th></tr></thead><tbody>${rows}</tbody></table>`
      : "")
  );
}

// Group paths by first segment.
const families: Record<string, [string, Node][]> = {};
for (const [path, item] of Object.entries(
  doc.paths as Record<string, Node>,
).sort(([a], [b]) => a.localeCompare(b))) {
  const name = path.split("/")[1] as string;
  families[name] = [...(families[name] ?? []), [path, item]];
}
const familyNames = Object.keys(families).sort();

function page(title: string, root: string, body: string): string {
  const nav = familyNames
    .map(
      (f) =>
        `<li data-k="${esc((families[f] ?? []).map(([p]) => p).join(" "))}"><a href="${root}resource/${f}.html">${f}</a></li>`,
    )
    .join("");
  const schemaNav = Object.keys(schemas)
    .sort()
    .map((s) => `<li><a href="${root}schema/${s}.html">${s}</a></li>`)
    .join("");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} — LEAP</title><link rel="stylesheet" href="${root}style.css"></head>
<body><nav><a class="home" href="${root}index.html">LEAP</a>
<input id="filter" type="search" placeholder="Filter" aria-label="Filter">
<details id="res"><summary>Resources</summary><ul>${nav}</ul></details>
<details id="sch"><summary>Schemas</summary><ul>${schemaNav}</ul></details>
<p class="links"><a href="${root}openapi.yaml">openapi.yaml</a> · <a href="https://github.com/alxgmpr/leap-api">GitHub</a></p></nav>
<main>${body}</main>
<script>
const nav = document.querySelector("nav"), f = document.getElementById("filter");
const res = document.getElementById("res"), sch = document.getElementById("sch");
const wide = matchMedia("(min-width: 761px)").matches;
const here = [...nav.querySelectorAll("li a")].find((a) => a.href === location.href.split("#")[0]);
res.open = wide;
if (here) {
  here.setAttribute("aria-current", "page");
  if (here.closest("#sch")) sch.open = wide;
  if (wide) nav.scrollTop = here.offsetTop - nav.clientHeight / 2;
}
f.addEventListener("input", () => {
  const q = f.value.trim().toLowerCase();
  for (const li of nav.querySelectorAll("li")) {
    const a = li.firstElementChild;
    const hit = q && !a.textContent.toLowerCase().includes(q) && li.dataset.k?.split(" ").find((p) => p.toLowerCase().includes(q));
    a.hash = hit ? hit.replace(/[{}]/g, "").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "") : "";
    li.hidden = !!q && !a.textContent.toLowerCase().includes(q) && !hit;
  }
  res.open = !!q || wide;
  sch.open = !!q;
});
f.addEventListener("keydown", (e) => {
  const first = nav.querySelector("li:not([hidden]) a");
  if (e.key === "Enter" && f.value && first) location.href = first.href;
});
</script></body></html>`;
}

function operationRows(item: Node, root: string): string {
  const rows: string[] = [];
  for (const [verb, label] of Object.entries(VERBS)) {
    const op = item[verb] as Node | undefined;
    if (!op) continue;
    const req = op.requestBody?.content?.["application/json"]?.schema;
    const resEntry = Object.entries(op.responses ?? {}).find(
      ([, r]) => (r as Node).content,
    );
    const res = (resEntry?.[1] as Node | undefined)?.content["application/json"]
      .schema;
    const key = op["x-leap-body-type"];
    const out = res
      ? `${key && key !== refName(res.$ref ?? "") ? `<code>${key}</code>: ` : ""}${typeHtml(res, root)}`
      : "";
    const sub =
      op["x-leap-subscribable"] ||
      (verb === "get" && item["x-leap-subscribable"])
        ? " · Subscribe"
        : "";
    const paged = op["x-leap-pageable"] ? " · Paged" : "";
    const where = (op.parameters ?? []).some(
      (p: Node) => p.in === "query" && p.name === "where",
    )
      ? " · where"
      : "";
    rows.push(
      `<tr><td>${label}${sub}${paged}${where}</td><td>${req ? `body ${typeHtml(req, root)}` : ""}</td><td>${out ? `→ ${out}` : ""}${resEntry && resEntry[0] !== "200" ? ` <span class="eg">${resEntry[0]}</span>` : ""}</td></tr>`,
    );
  }
  return rows.length
    ? `<table class="ops"><tbody>${rows.join("")}</tbody></table>`
    : "";
}

function resourcePage(name: string): string {
  const sections = (families[name] ?? []).map(([path, item]) => {
    const platforms = ((item.get?.["x-leap-platforms"] ?? []) as string[])
      .map((p) => `<span class="tag">${PLATFORM[p]}</span>`)
      .join("");
    const summary = Object.keys(VERBS)
      .map((v) => item[v]?.summary)
      .find(Boolean);
    const example = examples[path];
    return `<section id="${anchor(path)}"><h2><a href="#${anchor(path)}"><code>${esc(path)}</code></a>${platforms}</h2>
${summary ? `<p>${esc(summary)}</p>` : ""}${operationRows(item, "../")}
${example ? `<details><summary>Example response body</summary><pre>${esc(JSON.stringify(trim(example), null, 2))}</pre></details>` : ""}</section>`;
  });
  return page(name, "../", `<h1>${name}</h1>${sections.join("\n")}`);
}

function schemaPage(name: string): string {
  const node = schemas[name] as Node;
  let body = `<h1>${name}</h1>`;
  if (node.description)
    body += marked.parse(node.description, { async: false });
  if (node.enum)
    body += `<ul>${node.enum.map((v: string) => `<li><code>${esc(String(v))}</code></li>`).join("")}</ul>`;
  else if (node.type === "array" || node.oneOf || node.anyOf)
    body += `<p>${typeHtml(node, "../")}</p>`;
  else if (node.type === "string") body += `<p>${typeHtml(node, "../")}</p>`;
  body += fieldsHtml(node, "../");
  return page(name, "../", body);
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(`${OUT}/resource`, { recursive: true });
mkdirSync(`${OUT}/schema`, { recursive: true });

const guide = marked.parse(readFileSync("docs/guide.md", "utf8"), {
  async: false,
});
writeFileSync(`${OUT}/index.html`, page("Guide", "", guide));
for (const name of familyNames)
  writeFileSync(`${OUT}/resource/${name}.html`, resourcePage(name));
for (const name of Object.keys(schemas))
  writeFileSync(`${OUT}/schema/${name}.html`, schemaPage(name));
cpSync("site-src/style.css", `${OUT}/style.css`);
cpSync("dist/openapi.yaml", `${OUT}/openapi.yaml`);
writeFileSync(`${OUT}/openapi.json`, JSON.stringify(doc, null, 2));
console.log(
  `built ${familyNames.length} resource pages and ${Object.keys(schemas).length} schema pages into ${OUT}/`,
);
