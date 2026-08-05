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
  envPaths: {
    dev: "clusters/dev/MY/hr-backend.yaml",
    prod: "clusters/production/MY/hr-backend.yaml",
  },
};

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
  "hr-backend": [
    "deploy-hr-backend.yml",
    "deploy-hr-backend-dev.yml",
    "deploy-hr-backend-prod.yml",
  ],
};

const DEFAULT_TARGETS = [
  "mf-hrm-portal",
  "hrm-permission",
  "hrm-actionguard",
  "hr-backend",
];

const COMMIT_SEARCH_MAX_PAGES = 5;
const RUN_SEARCH_MAX_PAGES = 3;
// The version-setting commit is pushed by the workflow run itself, so it must
// fall inside [run.created_at, run.updated_at]; tolerance absorbs clock skew.
const RUN_MATCH_TOLERANCE_MS = 2 * 60 * 1000;
// Runs are listed newest-first; once runs start this much earlier than the
// commit, none of the remaining (even older) runs can contain it.
const RUN_SEARCH_CUTOFF_MS = 6 * 60 * 60 * 1000;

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
    throw new Error(
      `Failed to fetch ${owner}/${repo}:${path} via gh api.${stderr}`,
    );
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

async function fetchHrBackendVersion(env = "dev") {
  const path = GITOPS_REPO.envPaths[env];

  if (!path) {
    throw new Error(`Unsupported environment: ${env}`);
  }

  const content = await fetchGitHubFile({
    ...GITOPS_REPO,
    path,
  });

  const match = content.match(/^\s*tag:\s*"?([^"\n]+)"?\s*$/m);

  if (!match) {
    throw new Error(`Could not find image tag in ${path}`);
  }

  return match[1];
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

async function resolveVersionBranch({ name, env, version }) {
  if (!version) {
    return null;
  }

  const isBackend = name === "hr-backend";
  const manifestRepo = isBackend ? GITOPS_REPO : PORTAL_REPO;

  const versionCommit = await findVersionCommit({
    owner: manifestRepo.owner,
    repo: manifestRepo.repo,
    ref: manifestRepo.ref,
    path: manifestRepo.envPaths[env],
    name,
    version,
  });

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
}) {
  const normalizedTargets = targets.length > 0 ? targets : DEFAULT_TARGETS;
  const needsPortalVersions = normalizedTargets.some(
    (target) => target !== "hr-backend",
  );

  const [portalVersions, hrBackendVersion] = await Promise.all([
    needsPortalVersions ? fetchPortalVersionMap(env) : Promise.resolve(null),
    fetchHrBackendVersion(env),
  ]);

  const results = normalizedTargets.map((target) => {
    if (target === "hr-backend") {
      return {
        name: "hr-backend",
        source: "gitops-apps",
        version: hrBackendVersion,
      };
    }

    const packageName = normalizePortalPackageName(target);
    return {
      name: packageName,
      source: "portal",
      version: portalVersions?.[packageName] ?? null,
    };
  });

  if (!resolveBranches) {
    return results;
  }

  return Promise.all(
    results.map(async (result) => {
      try {
        const branchInfo = await resolveVersionBranch({
          name: result.name,
          env,
          version: result.version,
        });
        return branchInfo ? { ...result, ...branchInfo } : result;
      } catch (error) {
        return { ...result, branch: null, branchError: error.message };
      }
    }),
  );
}

function printUsage() {
  console.log(
    "Usage: node hrmVersion.js [--prod] [--no-branch] [mf-hrm-portal hrm-permission hrm-actionguard hr-backend]",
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
  fetchGitHubFile,
  fetchPortalVersionMap,
  fetchHrBackendVersion,
  findVersionCommit,
  findPublishRun,
  resolveVersionBranch,
  getHrmVersions,
  normalizePortalPackageName,
};
