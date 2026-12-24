const { execFile } = require("child_process");
const { promisify } = require("util");

const execFileAsync = promisify(execFile);

const PORTAL_REPO = {
  owner: "feedmepos",
  repo: "portal",
  ref: "ci",
  envPaths: {
    dev: "ci/dev/package_versions.json",
    prod: "ci/prod/package_versions.json",
  },
};

const GITOPS_REPO = {
  owner: "feedmepos",
  repo: "gitops-apps",
  ref: "main",
  // This tool says "prod"; the gitops-apps cluster folder is "production".
  clusterFolders: { dev: "dev", prod: "production" },
  // Per-country override folder; its image tag wins over the env default.
  country: "MY",
};

// Backend services deployed from hrm-service whose running version is the
// image tag in their gitops-apps manifest (services/<service>/<env>/deploy.yaml,
// overridden by <env>/MY/deploy.yaml when that sets a tag).
// The deploy run bumps that tag and commits "<service>: <env>: <tag>". All of
// them go through the shared feedmepos/actions deploy workflow, so they share
// one lookup path. In display order.
//
// - hr-backend     apps/hrm-backend (NestJS)
// - audit-service  apps/audit-service (Go)
// - fm-hrm         apps/hrm-mcp (NestJS) — the HRM MCP server for Remy. Its
//                  ECR image is "hrm-mcp" but the k8s/gitops service name is
//                  "fm-hrm", which is the name this tool uses.
const GITOPS_SERVICES = ["hr-backend", "audit-service", "fm-hrm"];

function gitopsManifestPath(service, env) {
  const folder = GITOPS_REPO.clusterFolders[env];

  if (!folder) {
    throw new Error(`Unsupported environment: ${env}`);
  }

  return `services/${service}/${folder}/deploy.yaml`;
}

// Every path that has carried the service's tag, in precedence order: country
// pin, env default, and the pre-move layout (older bump commits live there).
function gitopsManifestPaths(service, env) {
  const envDefault = gitopsManifestPath(service, env);
  const { country, clusterFolders } = GITOPS_REPO;

  return [
    envDefault.replace(/deploy\.yaml$/, `${country}/deploy.yaml`),
    envDefault,
    `clusters/${clusterFolders[env]}/${country}/${service}.yaml`,
  ];
}

const HRM_SERVICE_REPO = {
  owner: "feedmepos",
  repo: "hrm-service",
};

// Workflow files (in feedmepos/hrm-service) that publish each target.
// Ordered: current workflow first, dormant/legacy ones as fallback so old
// versions can still be resolved.
const PUBLISH_WORKFLOWS = {
  "@feedmepos/mf-hrm-portal": [
    "publish-hrm-portal-trusted.yml",
    "publish-hrm-portal-dev.yml",
    "publish-hrm-portal-prod.yml",
  ],
  "@feedmepos/hrm-permission": [
    "publish-hrm-permission-trusted.yml",
    "publish-hrm-permission.yml",
  ],
  "@feedmepos/hrm-actionguard": ["publish-hrm-actionguard-trusted.yml"],
  // RFC-044 renamed the deploy workflows to <service>.yml (Dec 2026); the
  // deploy-* files remain for versions published before the rename.
  "hr-backend": [
    "hr-backend.yml",
    "deploy-hr-backend.yml",
    "deploy-hr-backend-dev.yml",
    "deploy-hr-backend-prod.yml",
  ],
  "audit-service": ["audit-service.yml", "deploy-audit-service.yml"],
  // deploy-hrm-mcp-reusable.yml is workflow_call only; its runs are attributed
  // to these callers, so it is not listed.
  "fm-hrm": ["fm-hrm.yml", "deploy-hrm-mcp.yml", "deploy-hrm-mcp-dev.yml"],
};

// Go modules in hrm-service, versioned purely by git tags "<prefix>/vX.Y.Z"
// (no env split, no publish workflow — tags are pushed directly).
const GO_MODULES = {
  "go-permission": "packages/permission/go",
  "go-actionguard": "actionguard/lib",
};

// Retired target names kept working so old invocations don't silently resolve
// to a null portal package. hrm-service#155 (v0.1.0) folded permission/lib's
// evaluator into packages/permission/go as its casl subpackage and froze
// permission/lib at v0.0.2, so the surviving module is no longer "portal
// enums" only (it is portal/ + pos/ + casl/) and simply owns the
// "go-permission" name now.
const TARGET_ALIASES = {
  "go-permission-portal-enums": "go-permission",
  // fm-hrm's app directory and ECR repository are both named hrm-mcp.
  "hrm-mcp": "fm-hrm",
};

// Packages published to feedmepos/portal's version manifests.
const PORTAL_TARGETS = ["mf-hrm-portal", "hrm-permission", "hrm-actionguard"];

// In display order; also the default set when no targets are requested.
const SUPPORTED_TARGETS = [
  ...PORTAL_TARGETS,
  ...GITOPS_SERVICES,
  ...Object.keys(GO_MODULES),
];

const DEFAULT_TARGETS = SUPPORTED_TARGETS;

// The portal manifest is shared, so rarely-published packages sink many pages deep.
const COMMIT_SEARCH_MAX_PAGES = 20;
const RUN_SEARCH_MAX_PAGES = 3;
// The version-setting commit is pushed by the workflow run itself, so it must
// fall inside [run.created_at, run.updated_at]; tolerance absorbs clock skew.
const RUN_MATCH_TOLERANCE_MS = 2 * 60 * 1000;
// Runs are listed newest-first; once runs start this much earlier than the
// commit, none of the remaining (even older) runs can contain it.
const RUN_SEARCH_CUTOFF_MS = 6 * 60 * 60 * 1000;

// Map a requested target onto its canonical name, tolerating the "@feedmepos/"
// scope and retired aliases, and reject anything unknown up front — an
// unrecognised name would otherwise be looked up as a portal package and
// reported as a null version rather than as a mistake.
function resolveTarget(target) {
  const bare = String(target).replace(/^@feedmepos\//, "");
  const canonical = TARGET_ALIASES[bare] ?? bare;

  if (!SUPPORTED_TARGETS.includes(canonical)) {
    throw new Error(
      `Unknown target "${target}". Supported targets: ${SUPPORTED_TARGETS.join(", ")}`,
    );
  }

  return canonical;
}

function normalizePortalPackageName(name) {
  if (!name) {
    return name;
  }

  return name.startsWith("@feedmepos/") ? name : `@feedmepos/${name}`;
}

async function ghApiJson(path) {
  try {
    const { stdout } = await execFileAsync("gh", ["api", path], {
      maxBuffer: 16 * 1024 * 1024,
    });
    return JSON.parse(stdout);
  } catch (error) {
    const stderr = error.stderr ? ` ${error.stderr.trim()}` : "";
    const wrapped = new Error(`gh api ${path} failed.${stderr}`);
    wrapped.status = /HTTP 404/.test(stderr) ? 404 : undefined;
    throw wrapped;
  }
}

async function fetchGitHubFile({ owner, repo, ref, path }) {
  try {
    const { stdout } = await execFileAsync("gh", [
      "api",
      `repos/${owner}/${repo}/contents/${path}?ref=${ref}`,
      "--jq",
      ".content",
    ]);

    return Buffer.from(stdout.replace(/\s+/g, ""), "base64").toString("utf8");
  } catch (error) {
    const stderr = error.stderr ? ` ${error.stderr.trim()}` : "";
    const wrapped = new Error(
      `Failed to fetch ${owner}/${repo}:${path} via gh api.${stderr}`,
    );
    wrapped.status = /HTTP 404/.test(stderr) ? 404 : undefined;
    throw wrapped;
  }
}

async function fetchPortalVersionMap(env = "dev") {
  const path = PORTAL_REPO.envPaths[env];

  if (!path) {
    throw new Error(`Unsupported environment: ${env}`);
  }

  const content = await fetchGitHubFile({
    ...PORTAL_REPO,
    path,
  });

  return JSON.parse(content);
}

function findImageTag(content) {
  // Accepts `tag:` on its own line or inside an inline `image: { ... }` map.
  // Spaces/tabs only: \s would run on to the next line when the tag is empty.
  const match = content.match(
    /^[ \t]*(?:image:[ \t]*\{(?:[^#}\n]*,)?[ \t]*)?tag:[ \t]*(?:"([^"\n]*)"|'([^'\n]*)'|([^\s#,}"']*))/m,
  );
  if (!match) {
    return null;
  }

  const [, doubleQuoted, singleQuoted, plain] = match;
  // Unquoted null and ~ are YAML nulls, i.e. no tag.
  if (plain === "null" || plain === "~") {
    return null;
  }
  return doubleQuoted || singleQuoted || plain || null;
}

function parseImageTag(content, path) {
  const tag = findImageTag(content);

  if (!tag) {
    throw new Error(`Could not find image tag in ${path}`);
  }

  return tag;
}

// Image tag currently in effect in the service's gitops-apps manifests, and the
// manifest that sets it: the country pin if it has a tag, else the env default.
// Null when the env default
// does not exist (the service has not been deployed to that env yet). Any other
// failure propagates. `fetchFile` is injectable for tests.
async function fetchGitopsImage(
  service,
  env = "dev",
  fetchFile = fetchGitHubFile,
) {
  const [pinPath, defaultPath] = gitopsManifestPaths(service, env);
  const read = async (path) => {
    try {
      return await fetchFile({
        owner: GITOPS_REPO.owner,
        repo: GITOPS_REPO.repo,
        ref: GITOPS_REPO.ref,
        path,
      });
    } catch (error) {
      if (error.status === 404) {
        return null;
      }
      throw error;
    }
  };

  const pin = await read(pinPath);
  const pinnedTag = pin === null ? null : findImageTag(pin);
  if (pinnedTag) {
    return { tag: pinnedTag, path: pinPath };
  }

  const content = await read(defaultPath);
  return content === null
    ? null
    : { tag: parseImageTag(content, defaultPath), path: defaultPath };
}

async function fetchGitopsImageTag(service, env, fetchFile) {
  return (await fetchGitopsImage(service, env, fetchFile))?.tag ?? null;
}

// Manifests whose history can hold the commit that set the running version,
// starting at the one that sets it now. When that is the env default, the
// country pin is left out: a match there would be an earlier, unrelated pin.
function versionSearchPaths(service, env, manifestPath) {
  const paths = gitopsManifestPaths(service, env);
  return paths.slice(Math.max(0, paths.indexOf(manifestPath)));
}

// Kept for callers that import the old hr-backend-only helper.
function fetchHrBackendVersion(env = "dev") {
  return fetchGitopsImageTag("hr-backend", env);
}

function versionPattern(version) {
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Boundaries stop "1.2.0" from matching inside "1.2.0-dev.4".
  return new RegExp(`(^|[\\s:@"])${escaped}([\\s,"]|$)`);
}

// Find the newest commit on the manifest file whose message records this
// package@version bump (e.g. "chore: update @feedmepos/mf-hrm-portal to
// version 2.1.1-dev.4 in dev" or "hr-backend: dev: 2.1.1-dev.4").
async function findVersionCommit({ owner, repo, ref, path, name, version }) {
  const baseName = name.replace(/^@feedmepos\//, "");
  const pattern = versionPattern(version);

  for (let page = 1; page <= COMMIT_SEARCH_MAX_PAGES; page++) {
    const commits = await ghApiJson(
      `repos/${owner}/${repo}/commits?sha=${ref}&path=${encodeURIComponent(path)}&per_page=100&page=${page}`,
    );

    for (const entry of commits) {
      const firstLine = entry.commit.message.split("\n")[0];
      if (firstLine.includes(baseName) && pattern.test(firstLine)) {
        return {
          sha: entry.sha,
          date: new Date(entry.commit.committer.date),
        };
      }
    }

    if (commits.length < 100) {
      break;
    }
  }

  return null;
}

// Find the hrm-service workflow run that made the version-setting commit:
// the run whose lifetime window contains the commit timestamp.
async function findPublishRun({ workflowFiles, commitDate }) {
  const commitTime = commitDate.getTime();

  for (const workflowFile of workflowFiles) {
    let pastCutoff = false;

    for (let page = 1; page <= RUN_SEARCH_MAX_PAGES && !pastCutoff; page++) {
      let runs;
      try {
        ({ workflow_runs: runs } = await ghApiJson(
          `repos/${HRM_SERVICE_REPO.owner}/${HRM_SERVICE_REPO.repo}/actions/workflows/${workflowFile}/runs?status=success&per_page=100&page=${page}`,
        ));
      } catch (error) {
        if (error.status === 404) {
          break;
        }
        throw error;
      }

      if (!runs || runs.length === 0) {
        break;
      }

      for (const run of runs) {
        const createdAt = new Date(run.created_at).getTime();
        const updatedAt = new Date(run.updated_at).getTime();

        if (
          createdAt - RUN_MATCH_TOLERANCE_MS <= commitTime &&
          commitTime <= updatedAt + RUN_MATCH_TOLERANCE_MS
        ) {
          return {
            branch: run.head_branch,
            sha: run.head_sha,
            runId: run.id,
            actor: run.actor?.login ?? null,
          };
        }

        if (createdAt < commitTime - RUN_SEARCH_CUTOFF_MS) {
          pastCutoff = true;
          break;
        }
      }

      if (runs.length < 100) {
        break;
      }
    }
  }

  return null;
}

const branchTipCache = new Map();

function fetchBranchTip(branch) {
  if (!branchTipCache.has(branch)) {
    branchTipCache.set(
      branch,
      ghApiJson(
        `repos/${HRM_SERVICE_REPO.owner}/${HRM_SERVICE_REPO.repo}/git/ref/heads/${branch}`,
      )
        .then((ref) => ref?.object?.sha ?? null)
        .catch(() => null),
    );
  }

  return branchTipCache.get(branch);
}

function compareGoVersions(a, b) {
  const parse = (v) => {
    const [core, ...pre] = v.replace(/^v/, "").split("-");
    return { nums: core.split(".").map(Number), pre: pre.join("-") };
  };
  const pa = parse(a);
  const pb = parse(b);

  for (let i = 0; i < 3; i++) {
    const diff = (pa.nums[i] ?? 0) - (pb.nums[i] ?? 0);
    if (diff) {
      return diff;
    }
  }

  if (!pa.pre && pb.pre) {
    return 1;
  }
  if (pa.pre && !pb.pre) {
    return -1;
  }
  return pa.pre.localeCompare(pb.pre);
}

async function fetchLatestGoModuleTag(tagPrefix) {
  const refs = await ghApiJson(
    `repos/${HRM_SERVICE_REPO.owner}/${HRM_SERVICE_REPO.repo}/git/matching-refs/tags/${tagPrefix}/v`,
  );

  let best = null;
  for (const ref of refs) {
    const version = ref.ref.slice(`refs/tags/${tagPrefix}/`.length);
    if (!/^v\d+\.\d+\.\d+/.test(version)) {
      continue;
    }
    if (!best || compareGoVersions(version, best.version) > 0) {
      best = { version, object: ref.object };
    }
  }

  if (!best) {
    return null;
  }

  // Annotated tags point at a tag object; dereference to the commit.
  let sha = best.object.sha;
  if (best.object.type === "tag") {
    const tagObject = await ghApiJson(
      `repos/${HRM_SERVICE_REPO.owner}/${HRM_SERVICE_REPO.repo}/git/tags/${sha}`,
    );
    sha = tagObject.object?.sha ?? sha;
  }

  return { version: best.version, sha };
}

async function isCommitOnBranch(sha, branch) {
  try {
    const comparison = await ghApiJson(
      `repos/${HRM_SERVICE_REPO.owner}/${HRM_SERVICE_REPO.repo}/compare/${branch}...${sha}`,
    );
    return comparison.status === "identical" || comparison.status === "behind";
  } catch {
    return false;
  }
}

// Go module tags have no publish run to correlate, so walk:
// branch tip match → containment in main/dev → the PR that carried the commit.
async function resolveGoTagBranch(sha) {
  const repoPath = `repos/${HRM_SERVICE_REPO.owner}/${HRM_SERVICE_REPO.repo}`;

  const tipOf = await ghApiJson(
    `${repoPath}/commits/${sha}/branches-where-head`,
  ).catch(() => []);
  if (tipOf.length > 0) {
    const preferred =
      ["main", "dev"]
        .map((name) => tipOf.find((branch) => branch.name === name))
        .find(Boolean) ?? tipOf[0];
    return { branch: preferred.name, latest: true, branchExists: true };
  }

  for (const branch of ["main", "dev"]) {
    if (await isCommitOnBranch(sha, branch)) {
      return { branch, latest: false, branchExists: true };
    }
  }

  const pulls = await ghApiJson(`${repoPath}/commits/${sha}/pulls`).catch(
    () => [],
  );
  const headRef = pulls[0]?.head?.ref;
  if (headRef) {
    const tip = await fetchBranchTip(headRef);
    return {
      branch: headRef,
      latest: tip !== null && tip === sha,
      branchExists: tip !== null,
    };
  }

  return { branch: null, note: "tag commit not on main/dev and no associated PR" };
}

async function resolveVersionBranch({ name, env, version, manifestPath }) {
  if (!version) {
    return null;
  }

  const isGitops = GITOPS_SERVICES.includes(name);
  const manifestRepo = isGitops ? GITOPS_REPO : PORTAL_REPO;
  const manifestPaths = isGitops
    ? versionSearchPaths(name, env, manifestPath)
    : [PORTAL_REPO.envPaths[env]];

  let versionCommit = null;
  for (const path of manifestPaths) {
    versionCommit = await findVersionCommit({
      owner: manifestRepo.owner,
      repo: manifestRepo.repo,
      ref: manifestRepo.ref,
      path,
      name,
      version,
    });
    if (versionCommit) {
      break;
    }
  }

  if (!versionCommit) {
    return { branch: null, note: "version-setting commit not found" };
  }

  const run = await findPublishRun({
    workflowFiles: PUBLISH_WORKFLOWS[name] ?? [],
    commitDate: versionCommit.date,
  });

  if (!run || !run.branch) {
    return {
      branch: null,
      publishedAt: versionCommit.date.toISOString(),
      note: "publish workflow run not found",
    };
  }

  const branchTip = await fetchBranchTip(run.branch);

  return {
    branch: run.branch,
    commit: run.sha.slice(0, 8),
    latest: branchTip !== null && branchTip === run.sha,
    branchExists: branchTip !== null,
    publishedAt: versionCommit.date.toISOString(),
    publishedBy: run.actor,
    runId: run.runId,
  };
}

async function getHrmVersions({
  env = "dev",
  targets = DEFAULT_TARGETS,
  resolveBranches = true,
  fetchFile = fetchGitHubFile,
}) {
  const requestedTargets = targets.length > 0 ? targets : DEFAULT_TARGETS;
  // Dedupe after aliasing so passing both an alias and its canonical name
  // yields one row instead of two identical ones.
  const normalizedTargets = [...new Set(requestedTargets.map(resolveTarget))];
  const needsPortalVersions = normalizedTargets.some(
    (target) => !GITOPS_SERVICES.includes(target) && !GO_MODULES[target],
  );
  const gitopsTargets = normalizedTargets.filter((target) =>
    GITOPS_SERVICES.includes(target),
  );

  const [portalVersions, gitopsEntries] = await Promise.all([
    needsPortalVersions ? fetchPortalVersionMap(env) : Promise.resolve(null),
    Promise.all(
      gitopsTargets.map(async (service) => {
        // One unreadable service must not hide the others' versions.
        try {
          return [service, { image: await fetchGitopsImage(service, env, fetchFile) }];
        } catch (error) {
          return [service, { error }];
        }
      }),
    ),
  ]);
  const gitopsImages = Object.fromEntries(gitopsEntries);

  const results = await Promise.all(
    normalizedTargets.map(async (target) => {
      if (GO_MODULES[target]) {
        const tagPrefix = GO_MODULES[target];
        try {
          const latestTag = await fetchLatestGoModuleTag(tagPrefix);
          if (!latestTag) {
            return { name: target, source: "git-tag", version: null };
          }
          return {
            name: target,
            source: "git-tag",
            tag: `${tagPrefix}/${latestTag.version}`,
            version: latestTag.version,
            commitSha: latestTag.sha,
          };
        } catch (error) {
          return {
            name: target,
            source: "git-tag",
            version: null,
            versionError: error.message,
          };
        }
      }

      if (GITOPS_SERVICES.includes(target)) {
        const { image, error } = gitopsImages[target];
        const result = {
          name: target,
          source: "gitops-apps",
          version: image?.tag ?? null,
        };
        if (error) {
          result.versionError = error.message;
        } else if (image) {
          result.manifestPath = image.path;
        } else {
          result.note = `no ${env} manifest in gitops-apps (not deployed to ${env})`;
        }
        return result;
      }

      const packageName = normalizePortalPackageName(target);
      return {
        name: packageName,
        source: "portal",
        version: portalVersions?.[packageName] ?? null,
      };
    }),
  );

  if (!resolveBranches) {
    return results.map(({ commitSha, manifestPath, ...rest }) => rest);
  }

  return Promise.all(
    results.map(async (result) => {
      const { commitSha, manifestPath, ...base } = result;

      if (GO_MODULES[base.name]) {
        if (!commitSha) {
          return base;
        }
        try {
          const branchInfo = await resolveGoTagBranch(commitSha);
          return { ...base, commit: commitSha.slice(0, 8), ...branchInfo };
        } catch (error) {
          return { ...base, branch: null, branchError: error.message };
        }
      }

      try {
        const branchInfo = await resolveVersionBranch({
          name: base.name,
          env,
          version: base.version,
          manifestPath,
        });
        return branchInfo ? { ...base, ...branchInfo } : base;
      } catch (error) {
        return { ...base, branch: null, branchError: error.message };
      }
    }),
  );
}

function printUsage() {
  console.log(
    `Usage: node hrmVersion.js [--prod] [--no-branch] [${SUPPORTED_TARGETS.join(" ")}]`,
  );
  console.log(
    "Example: node hrmVersion.js",
  );
  console.log(
    "         node hrmVersion.js --prod",
  );
  console.log(
    "         node hrmVersion.js --no-branch mf-hrm-portal hr-backend",
  );
}

async function main() {
  const isProd = process.argv.includes("--prod");
  const noBranch = process.argv.includes("--no-branch");
  const args = process.argv
    .slice(2)
    .filter((arg) => arg !== "--prod" && arg !== "--no-branch");
  const env = isProd ? "prod" : "dev";

  const results = await getHrmVersions({
    env,
    targets: args.length > 0 ? args : DEFAULT_TARGETS,
    resolveBranches: !noBranch,
  });

  console.log(JSON.stringify({ env, results }, null, 2));
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    printUsage();
    process.exit(1);
  });
}

module.exports = {
  DEFAULT_TARGETS,
  SUPPORTED_TARGETS,
  GITOPS_SERVICES,
  GO_MODULES,
  PUBLISH_WORKFLOWS,
  resolveTarget,
  gitopsManifestPath,
  parseImageTag,
  fetchGitHubFile,
  fetchPortalVersionMap,
  fetchGitopsImage,
  fetchGitopsImageTag,
  versionSearchPaths,
  fetchHrBackendVersion,
  findVersionCommit,
  findPublishRun,
  resolveVersionBranch,
  fetchLatestGoModuleTag,
  resolveGoTagBranch,
  getHrmVersions,
  normalizePortalPackageName,
};
