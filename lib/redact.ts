/**
 * Keys whose values are sensitive regardless of their shape.
 *
 * Beyond the baseline set, the following were added after an adversarial
 * sweep of real captured probe data turned up leaks the pattern-only checks
 * missed:
 *   - "Display": the installer contact record nests the real name under
 *     `Name: { Display: "..." }` — an object, so the plain `Name` string
 *     check never reaches it.
 *   - "Phone" / "Email": the actual LEAP key names used by contact records
 *     (the brief's baseline only listed "PhoneNumber" / "EmailAddress",
 *     which do not appear in this data).
 *   - "NetworkMasterKey" / "ExtendedPANID": Zigbee network credentials,
 *     base64-encoded, so they don't match any IP/MAC/GUID pattern.
 *   - "JWT": the cloud-pairing token under `/clientsetting`. Its payload is
 *     base64url and decodes to the processor's own SerialNumber plus a
 *     whitelisted public key — a credential and a hardware identifier in one
 *     string, matching no scalar pattern (no @, no dotted quad, not 32+ hex).
 *   - "zoneName": harness-authored metadata in the push-probe frame log,
 *     holding the same real zone name that "Name" redacts inside the frame
 *     bodies. Lowercase, so the "Name" check never reaches it.
 *   - "Text": keypad button engravings — the labels physically printed on a
 *     real household's keypads, naming its scenes and its rooms. Same class
 *     of user-authored content as "Name"; redacting one while publishing the
 *     other was an inconsistency, not a decision. (Deliberately described
 *     here rather than illustrated: quoting real engravings as examples
 *     would reintroduce in a comment exactly what this key removes from the
 *     fixtures.) Unlike `FullyQualifiedName`, which deliberately reuses the
 *     "name" pool to keep cross-references legible, `Text` gets its own
 *     "text" pool — see `kindForKey`. That is intentional and is the
 *     opposite trade for a reason: a keypad engraving is often byte-equal
 *     to the name of the zone or room it drives, and sharing a pool would
 *     publish that linkage. Separate pools leak strictly less. Do not
 *     "fix" this to match `FullyQualifiedName`; `test/redact.test.ts`
 *     asserts the pools stay separate.
 *   - "TimeZone": a coarse regional locator for the installation. Latitude
 *     and Longitude are already zeroed by ZEROED_NUMERIC_KEYS for exactly
 *     that reason, and leaving the IANA zone behind undid part of it.
 *
 * The last two deliberately rewrite already-committed fixtures. That is
 * intended: the byte-identity check on regeneration exists to catch
 * UNINTENDED drift, and is not a reason to keep publishing a real
 * household's data. Neither key is constrained by pattern or enum in any
 * schema, so the placeholders validate wherever the real values did.
 */
const SENSITIVE_STRING_KEYS = new Set([
  "Name",
  "Display",
  "zoneName",
  "JWT",
  "Text",
  "TimeZone",
  "ProjectName",
  "HouseholdName",
  "BonjourServiceName",
  "PhoneNumber",
  "Phone",
  "EmailAddress",
  "Email",
  "Organization",
  "ContactName",
  "TransferGUID",
  "XID",
  "NetworkMasterKey",
  "ExtendedPANID",
  // Opaque paging cursor. Not a secret, but secret-shaped: redacted to a
  // stable token so a response's cursor still matches the next request's.
  "ContinuationToken",
]);

/**
 * Placeholder "kind" tag to use for each sensitive string key, so the
 * redacted output reads meaningfully (e.g. `<email-1>` not `<name-7>`).
 * Keys not listed here fall back to "name".
 */
function kindForKey(key: string): string {
  switch (key) {
    case "XID":
      return "xid";
    case "TransferGUID":
      return "guid";
    case "PhoneNumber":
    case "Phone":
      return "phone";
    case "EmailAddress":
    case "Email":
      return "email";
    case "NetworkMasterKey":
      return "networkkey";
    case "ExtendedPANID":
      return "panid";
    case "JWT":
      return "jwt";
    case "ContinuationToken":
      return "token";
    case "Text":
      return "text";
    case "TimeZone":
      return "timezone";
    default:
      return "name";
  }
}

const ZEROED_NUMERIC_KEYS = new Set(["SerialNumber", "Latitude", "Longitude"]);

/**
 * Keys whose values are arrays of sensitive strings. Found in real data:
 * `FullyQualifiedName` (e.g. `["<room>", "<device>"]`) duplicates the
 * same room/device names that the "Name" key redacts elsewhere in the tree,
 * so each element must be redacted individually — reusing the "name"
 * placeholder pool keeps cross-references (Name vs. FullyQualifiedName for
 * the same room) consistent.
 */
const SENSITIVE_STRING_ARRAY_KEYS = new Set(["FullyQualifiedName"]);

// Order matters: a MAC address also matches the loose IPv6 shape, so it must
// be tested first.
//
// The IPv6 pattern also matched H:MM:SS / MM:SS time-of-day and duration
// shapes (e.g. CountdownTimer.Timeout: "1:00:00"), which are digits-only
// and colon-delimited just like a hex IPv6 group sequence -- 8
// CountdownTimer.Timeout values on Caseta were wrongly rewritten to
// <ipv6-N> before this fix. The negative lookahead excludes exactly that
// clock/duration shape (1-2 digit leading field, then 1-2 groups of exactly
// two digits in 00-59) while still matching real IPv6 addresses, which
// either contain a hex letter, have more than 3 groups, or aren't
// two-digit-padded -- confirmed against the one genuine IPv6 address in
// this project's corpus (an 8-group address under
// NetworkInterfaces[].IPv6Properties.UniqueLocalUnicastAddresses).
const PATTERNS: [RegExp, string][] = [
  [/^\d{1,3}(\.\d{1,3}){3}$/, "ipv4"],
  [/^([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$/, "mac"],
  [
    /^(?!\d{1,2}(?::[0-5]\d){1,2}$)[0-9a-fA-F]{1,4}(:[0-9a-fA-F]{0,4}){2,7}$/,
    "ipv6",
  ],
  [
    /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/,
    "guid",
  ],
  [/^[0-9A-F]{32,}$/, "guid"],
  // Defense in depth: catch email-shaped values even under an unlisted key.
  [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "email"],
];

const counters = new Map<string, number>();
const memo = new Map<string, string>();

function placeholder(kind: string, original: string): string {
  const memoKey = `${kind}:${original}`;
  const existing = memo.get(memoKey);
  if (existing) return existing;

  const next = (counters.get(kind) ?? 0) + 1;
  counters.set(kind, next);
  const token = `<${kind}-${next}>`;
  memo.set(memoKey, token);
  return token;
}

/** Redact a scalar by pattern. Non-matching scalars pass through unchanged. */
export function redactValue(value: unknown): unknown {
  if (typeof value !== "string") return value;
  for (const [re, kind] of PATTERNS) {
    if (re.test(value)) return placeholder(kind, value);
  }
  // An XID can also sit inside a string: a resource addressed by XID has an
  // href like `/rentablespace/xid:<XID>`. Same pool as the `XID` key, so the
  // href and the object's own `XID` field share one token.
  return value.replace(
    /xid:([A-Za-z0-9_-]+)/g,
    (_, xid: string) => `xid:${placeholder("xid", xid)}`,
  );
}

/** Recursively redact a parsed JSON tree, preserving its exact structure. */
export function redactTree<T>(tree: T): T {
  if (Array.isArray(tree)) {
    return tree.map((v) => redactTree(v)) as unknown as T;
  }
  if (tree !== null && typeof tree === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(tree)) {
      if (ZEROED_NUMERIC_KEYS.has(key)) {
        if (typeof value === "number") {
          out[key] = 0;
        } else if (typeof value === "string") {
          // Found in real data: HomeKitProperties.BridgeAccessory.SerialNumber
          // is a short hex-ish string (e.g. "AB12CD34EF56") that doesn't
          // match the 32+ char GUID pattern, so pattern-only matching missed
          // it. Any non-numeric value under a zeroed-numeric key is still
          // sensitive and gets its own stable placeholder rather than
          // passing through.
          out[key] = placeholder(
            key === "SerialNumber" ? "serial" : "coord",
            value,
          );
        } else {
          out[key] = redactTree(value);
        }
      } else if (SENSITIVE_STRING_KEYS.has(key) && typeof value === "string") {
        out[key] = placeholder(kindForKey(key), value);
      } else if (SENSITIVE_STRING_ARRAY_KEYS.has(key) && Array.isArray(value)) {
        out[key] = value.map((v) =>
          typeof v === "string" ? placeholder("name", v) : redactTree(v),
        );
      } else {
        out[key] = redactTree(value);
      }
    }
    return out as T;
  }
  return redactValue(tree) as T;
}
