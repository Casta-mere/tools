// Run with: node --test hrm/hrmVersion.test.js
// Pure-logic tests only; the live GitHub lookups are exercised by running the
// CLI itself (node hrmVersion.js) against gh.
const { test } = require("node:test");
const assert = require("node:assert/strict");

const {
  SUPPORTED_TARGETS,
  GITOPS_SERVICES,
  PUBLISH_WORKFLOWS,
  resolveTarget,
  gitopsManifestPath,
  parseImageTag,
  fetchGitopsImageTag,
} = require("./hrmVersion");

test("audit-service and fm-hrm are supported targets", () => {
  assert.equal(resolveTarget("audit-service"), "audit-service");
  assert.equal(resolveTarget("fm-hrm"), "fm-hrm");
});

test("hrm-mcp (app dir / ECR name) is an alias for fm-hrm", () => {
  assert.equal(resolveTarget("hrm-mcp"), "fm-hrm");
});

test("gitops services sit between hr-backend and the Go modules in display order", () => {
  assert.deepEqual(GITOPS_SERVICES, ["hr-backend", "audit-service", "fm-hrm"]);
  const hrBackendIdx = SUPPORTED_TARGETS.indexOf("hr-backend");
  const auditIdx = SUPPORTED_TARGETS.indexOf("audit-service");
  const fmHrmIdx = SUPPORTED_TARGETS.indexOf("fm-hrm");
  const goIdx = SUPPORTED_TARGETS.indexOf("go-permission");
  assert.ok(hrBackendIdx < auditIdx && auditIdx < fmHrmIdx && fmHrmIdx < goIdx);
});

test("gitops manifest path maps prod to the production cluster folder", () => {
  assert.equal(
    gitopsManifestPath("audit-service", "dev"),
    "services/audit-service/dev/deploy.yaml",
  );
  assert.equal(
    gitopsManifestPath("fm-hrm", "prod"),
    "services/fm-hrm/production/deploy.yaml",
  );
  assert.equal(
    gitopsManifestPath("hr-backend", "prod"),
    "services/hr-backend/production/deploy.yaml",
  );
});

test("gitops manifest path rejects an unknown env", () => {
  assert.throws(() => gitopsManifestPath("fm-hrm", "staging"), /Unsupported environment/);
});

test("image tag is read from the manifest with or without quotes", () => {
  const quoted = 'image:\n  repository: x/hrm-mcp\n  pullPolicy: Always\n  tag: "0.1.0-dev"\n';
  const bare = "image:\n  repository: x/audit-service\n  tag: 0.1.0-dev.5\n";
  assert.equal(parseImageTag(quoted, "p"), "0.1.0-dev");
  assert.equal(parseImageTag(bare, "p"), "0.1.0-dev.5");
});

const EMPTY_TAG = "image:\n  tag:\n  pullPolicy: Always\n";

test("an empty tag is not read from the next YAML field", () => {
  assert.throws(() => parseImageTag(EMPTY_TAG, "p"), /Could not find image tag/);
  assert.throws(() => parseImageTag('tag: ""\n', "p"), /Could not find image tag/);
  assert.throws(() => parseImageTag("tag: # set by CI\n", "p"), /Could not find image tag/);
});

test("a trailing comment is not part of the image tag", () => {
  assert.equal(parseImageTag('tag: "1.2.3" # pinned\n', "p"), "1.2.3");
  assert.equal(parseImageTag("tag: 1.2.3 # pinned\n", "p"), "1.2.3");
});

test("image tag parse fails loudly when the manifest has no tag line", () => {
  assert.throws(() => parseImageTag("image:\n  repository: x\n", "services/x/dev/deploy.yaml"), /services\/x\/dev\/deploy.yaml/);
});

test("a missing gitops manifest (service not deployed to that env) yields null, not an error", async () => {
  const notFound = Object.assign(new Error("gh: Not Found (HTTP 404)"), { status: 404 });
  const fetchFile = async () => {
    throw notFound;
  };
  const tag = await fetchGitopsImageTag("audit-service", "prod", fetchFile);
  assert.equal(tag, null);
});

test("other gitops fetch failures still propagate", async () => {
  const fetchFile = async () => {
    throw Object.assign(new Error("gh: boom (HTTP 500)"), { status: undefined });
  };
  await assert.rejects(fetchGitopsImageTag("fm-hrm", "dev", fetchFile), /boom/);
});

test("gitops services search the RFC-044 <service>.yml deploy workflow first, old deploy-* as fallback", () => {
  assert.deepEqual(PUBLISH_WORKFLOWS["hr-backend"].slice(0, 2), [
    "hr-backend.yml",
    "deploy-hr-backend.yml",
  ]);
  assert.deepEqual(PUBLISH_WORKFLOWS["audit-service"], [
    "audit-service.yml",
    "deploy-audit-service.yml",
  ]);
  assert.deepEqual(PUBLISH_WORKFLOWS["fm-hrm"], [
    "fm-hrm.yml",
    "deploy-hrm-mcp.yml",
    "deploy-hrm-mcp-dev.yml",
  ]);
});

// Fake gitops repo: paths not listed answer 404.
const gitopsFiles = (files) => async ({ path }) => {
  if (!(path in files)) {
    throw Object.assign(new Error("gh: Not Found (HTTP 404)"), { status: 404 });
  }
  return files[path];
};
const PIN = "services/audit-service/dev/MY/deploy.yaml";
const DEFAULT = "services/audit-service/dev/deploy.yaml";
const tagged = (tag) => `image:\n  tag: ${tag}\n`;
const devTag = (files) =>
  fetchGitopsImageTag("audit-service", "dev", gitopsFiles(files));

test("a MY pin tag wins over the env default", async () => {
  assert.equal(await devTag({ [PIN]: tagged("pinned"), [DEFAULT]: tagged("base") }), "pinned");
});

test("a MY pin without a tag falls back to the env default", async () => {
  assert.equal(await devTag({ [PIN]: "image: {}\n", [DEFAULT]: tagged("base") }), "base");
});

test("a MY pin with an empty tag falls back to the env default", async () => {
  const pin = "image:\n  tag:\n  pullPolicy: Always\n";
  assert.equal(await devTag({ [PIN]: pin, [DEFAULT]: tagged("base") }), "base");
});

test("a missing MY pin falls back to the env default", async () => {
  assert.equal(await devTag({ [DEFAULT]: tagged("base") }), "base");
});

test("no MY pin and no env default yields null", async () => {
  assert.equal(await devTag({}), null);
});
