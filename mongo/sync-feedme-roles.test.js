// Run: node --test sync-feedme-roles.test.js
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { planCountry, holders, holdsFeedmeRoles, copyFor, parseArgs } = require("./sync-feedme-roles");

const tick = (subject) => ({ label: subject, subject, actions: ["manage"] });

function custom(key, name, group, groupEmail, feedmePermissions = []) {
  return {
    _id: `id-${key}`,
    key,
    name,
    mapping: { provider: "google", group, groupEmail, groupName: name },
    feedmePermissions,
    permissions: [],
    updatedBy: "uid-source",
    updatedAt: "2026-12-07T07:56:44.336Z",
  };
}

function builtIn(key, feedmeOverrides) {
  return {
    _id: `id-${key}`,
    key,
    name: key === "admin" ? "Admin" : "Staff",
    mapping: { provider: "google", group: "" },
    feedmePermissions: [],
    permissions: [],
    feedmeOverrides,
    updatedBy: "uid-source",
    updatedAt: "2026-12-07T07:57:06.032Z",
  };
}

const SOURCE = [
  custom("k-hrm", "HRM", "01hrmgroup00001", "hrm@example.com", [tick("posGrant"), tick("feedmeRole")]),
  builtIn("admin", [
    { subject: "posGrant", granted: false },
    { subject: "feedmeRole", granted: false },
  ]),
  custom("k-payment", "Payment", "03paygroup00001", "payment@example.com"),
  builtIn("staff", [{ subject: "posGrant", granted: false }]),
];

const keys = (roles) => roles.map((role) => role.key);

test("adds every source role to an empty country, custom roles before the built-in documents", () => {
  const plan = planCountry(SOURCE, []);
  assert.deepEqual(keys(plan.adds), ["k-hrm", "k-payment", "admin", "staff"]);
  assert.deepEqual(plan.kept, []);
  assert.deepEqual(plan.clashes, []);
  assert.deepEqual(plan.holdersAfter, ["HRM"]);
  assert.equal(plan.blocked, false);
});

test("leaves a role whose group the target has, matched by id or by email, and says whether it differs", () => {
  const target = [
    custom("t-hrm", "HRM team", " 01HRMGROUP00001 ", undefined, [tick("feedmeRole")]),
    // An older role stores the group's email as its group.
    custom("t-payment", "Payment", "payment@example.com", undefined),
  ];
  const plan = planCountry(SOURCE, target);
  assert.deepEqual(keys(plan.adds), ["admin", "staff"]);
  assert.deepEqual(
    plan.kept.map(({ role, match, differences }) => [role.key, match.key, differences]),
    [
      ["k-hrm", "t-hrm", ["name", "feedmePermissions"]],
      ["k-payment", "t-payment", []],
    ]
  );
});

test("never touches roles only the target has", () => {
  const sre = custom("t-sre", "SRE", "03sregroup00001", "sre@example.com", [tick("feedmeRole")]);
  const plan = planCountry(SOURCE, [sre]);
  assert.equal(plan.adds.includes(sre), false);
  assert.equal(plan.kept.some(({ match }) => match === sre), false);
  assert.deepEqual(plan.holdersAfter, ["SRE", "HRM"]);
});

test("skips a source role whose key the target uses for another group", () => {
  const other = custom("k-hrm", "Other", "99otherotherot1", "other@example.com", [tick("feedmeRole")]);
  const plan = planCountry(SOURCE, [other]);
  assert.deepEqual(
    plan.clashes.map(({ role, keyOwner }) => [role.name, keyOwner.name]),
    [["HRM", "Other"]]
  );
  assert.deepEqual(keys(plan.adds), ["k-payment", "admin", "staff"]);
  assert.deepEqual(plan.holdersAfter, ["Other"]);
});

test("blocks a country where no role would hold FeedMe roles afterwards", () => {
  const plan = planCountry([SOURCE[1]], []);
  assert.deepEqual(keys(plan.adds), ["admin"]);
  assert.deepEqual(plan.holdersAfter, []);
  assert.equal(plan.blocked, true);
});

test("Admin holds FeedMe roles by default, Staff only when ticked, and the last change wins", () => {
  assert.deepEqual(holders([]), ["Admin (default)"]);
  assert.deepEqual(
    holders([builtIn("admin", [
      { subject: "feedmeRole", granted: false },
      { subject: "feedmeRole", granted: true },
    ])]),
    ["Admin"]
  );
  assert.deepEqual(holders([builtIn("staff", [{ subject: "feedmeRole", granted: true }])]), [
    "Admin (default)",
    "Staff",
  ]);
  const role = (rule) => custom("k", "K", "g", "g@example.com", [rule]);
  assert.equal(holdsFeedmeRoles(role({ subject: "feedmeRole", actions: ["read"] })), false);
  assert.equal(holdsFeedmeRoles(role({ subject: "feedmeRole", actions: ["manage"], inverted: true })), false);
  assert.equal(holdsFeedmeRoles(role({ subject: "feedmeRole", actions: ["manage"], conditions: {} })), false);
});

test("copies a role without its _id, stamped now, leaving the source as it was", () => {
  const copy = copyFor(SOURCE[0], "2026-12-07T08:30:00.000Z");
  assert.equal("_id" in copy, false);
  assert.equal(copy.updatedAt, "2026-12-07T08:30:00.000Z");
  assert.equal(copy.key, "k-hrm");
  assert.equal(copy.updatedBy, "uid-source");
  assert.deepEqual(copy.mapping, SOURCE[0].mapping);
  assert.equal(SOURCE[0]._id, "id-k-hrm");
  assert.equal(SOURCE[0].updatedAt, "2026-12-07T07:56:44.336Z");
});

test("refuses prod, local and unknown arguments", () => {
  assert.throws(() => parseArgs(["--prod"]), /Dev only/);
  assert.throws(() => parseArgs(["--local"]), /Dev only/);
  assert.throws(() => parseArgs(["--aply"]), /Unknown argument/);
  assert.throws(() => parseArgs(["--to"]), /needs a value/);
  assert.deepEqual(parseArgs(["--to", " sg,ae ", "--apply"]), { from: "MY", to: ["SG", "AE"], apply: true });
});
