/**
 * sync-feedme-roles.js — Copy FeedMe roles from one dev country to the others, add-only.
 *
 * Usage:
 *   node sync-feedme-roles.js [--from MY] [--to AE,SG] [--apply]
 *
 * Without --apply it only prints the plan. Dev only.
 *
 * In each target country:
 * - A source role the target lacks is added with the same key, name, group,
 *   permissions and FeedMe-level changes. updatedBy comes from the source;
 *   updatedAt is now.
 * - A source role the target already has is left alone, and the plan says
 *   whether it differs. Custom roles match by Workspace group (id or email,
 *   trimmed and lowercased, as hr-backend matches); the built-in Admin and
 *   Staff documents match by key.
 * - Roles only the target has are never touched.
 * - Skipped: a source role whose key the target already uses for another
 *   group, and a whole country where no role would hold FeedMe roles
 *   afterwards (hr-backend refuses such a save too).
 * - Custom roles are written before the built-in documents, so Admin's untick
 *   never lands before the roles that take FeedMe roles over.
 *
 * hr-backend caches stored roles for 30 s, so the copies apply within that.
 * The writes skip hr-backend, so they leave no HRM audit log entry.
 */

const USAGE = "Usage: node sync-feedme-roles.js [--from MY] [--to AE,SG] [--apply]";

/** hr-backend's database in each dev country: its MONGODB_NAME, or companyDB
 *  where that is unset (MY). Read from the dev deployments on 2026-12-07. */
const DEV_DATABASES = {
  AE: "AE_companyDB",
  AU: "AU_companyDB",
  BN: "BN_companyDB",
  GB: "GB_companyDB",
  ID: "ID_companyDB",
  JP: "JP_companyDB",
  MA: "MA_companyDB",
  MO: "MO_companyDB",
  MV: "MV_companyDB",
  MY: "companyDB",
  PH: "PH_companyDB",
  PK: "PK_companyDB",
  SG: "SG_companyDB",
  TH: "TH_companyDB",
  VN: "VN_companyDB",
};

const COLLECTION = "FeedmeRoles";
const ADMIN = "admin";
const STAFF = "staff";
const FEEDME_ROLE = "feedmeRole";
const SUBJECT_LABELS = { posGrant: "POS grant", feedmeRole: "FeedMe roles" };

function normalize(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function isBuiltIn(role) {
  return role.key === ADMIN || role.key === STAFF;
}

/** The keys a custom role's group matches on: its id and its email. */
function groupKeys(role) {
  return [role.mapping?.group, role.mapping?.groupEmail].map(normalize).filter(Boolean);
}

/** The target role standing for `role`: same key for a built-in document,
 *  same Workspace group for a custom role. */
function findMatch(role, targetRoles) {
  if (isBuiltIn(role)) return targetRoles.find((target) => target.key === role.key);
  const keys = groupKeys(role);
  return targetRoles.find(
    (target) => !isBuiltIn(target) && groupKeys(target).some((key) => keys.includes(key))
  );
}

/** JSON for comparing, with an absent or empty list counted as none. */
function canonical(value) {
  if (value === undefined || value === null) return "null";
  if (Array.isArray(value) && value.length === 0) return "null";
  return JSON.stringify(value);
}

/** The fields where an existing target role differs from the source. */
function differences(source, target) {
  return ["name", "feedmePermissions", "permissions", "feedmeOverrides"].filter(
    (field) => canonical(source[field]) !== canonical(target[field])
  );
}

/** A built-in document's saved change on `subject`: the last valid entry wins. */
function lastOverride(role, subject) {
  const entries = (role.feedmeOverrides ?? []).filter(
    (entry) => entry && entry.subject === subject && typeof entry.granted === "boolean"
  );
  return entries.length ? entries[entries.length - 1].granted : undefined;
}

/** Whether a stored role grants `manage feedmeRole`. Admin does by default,
 *  Staff only when ticked; a custom role needs a plain manage rule. */
function holdsFeedmeRoles(role) {
  if (role.key === ADMIN) return lastOverride(role, FEEDME_ROLE) !== false;
  if (role.key === STAFF) return lastOverride(role, FEEDME_ROLE) === true;
  return (role.feedmePermissions ?? []).some(
    (rule) =>
      rule &&
      rule.subject === FEEDME_ROLE &&
      Array.isArray(rule.actions) &&
      rule.actions.includes("manage") &&
      !rule.inverted &&
      !rule.conditions &&
      !rule.fields
  );
}

function roleName(role) {
  if (role.key === ADMIN) return "Admin";
  if (role.key === STAFF) return "Staff";
  return role.name;
}

/** Names of the roles that hold FeedMe roles in a country's stored roles,
 *  counting built-in Admin when it has no document (its default holds it). */
function holders(roles) {
  const names = roles.filter(holdsFeedmeRoles).map(roleName);
  if (!roles.some((role) => role.key === ADMIN)) names.unshift("Admin (default)");
  return names;
}

/** What copying `sourceRoles` into a country holding `targetRoles` does. */
function planCountry(sourceRoles, targetRoles) {
  const adds = [];
  const kept = [];
  const clashes = [];
  for (const role of sourceRoles) {
    const match = findMatch(role, targetRoles);
    if (match) {
      kept.push({ role, match, differences: differences(role, match) });
      continue;
    }
    const keyOwner = targetRoles.find((target) => target.key === role.key);
    if (keyOwner) {
      clashes.push({ role, keyOwner });
      continue;
    }
    adds.push(role);
  }
  // Custom roles first: Admin's document may untick FeedMe roles.
  adds.sort((a, b) => Number(isBuiltIn(a)) - Number(isBuiltIn(b)));
  const holdersAfter = holders([...targetRoles, ...adds]);
  return { adds, kept, clashes, holdersAfter, blocked: holdersAfter.length === 0 };
}

/** The document to insert for `role`: a new _id, stamped `now`. */
function copyFor(role, now) {
  const { _id, ...rest } = role;
  return { ...rest, updatedAt: now };
}

function describe(role) {
  if (isBuiltIn(role)) {
    const changes = (role.feedmeOverrides ?? [])
      .map((entry) => `${entry.granted ? "ticked" : "unticked"} ${SUBJECT_LABELS[entry.subject] ?? entry.subject}`)
      .join(", ");
    return `${roleName(role)} (built-in)${changes ? `  ${changes}` : ""}`;
  }
  const ticks = (role.feedmePermissions ?? [])
    .map((rule) => SUBJECT_LABELS[rule.subject] ?? rule.subject)
    .join(", ");
  const group = role.mapping?.groupEmail || role.mapping?.group || "no group";
  return `${role.name}  ${group}${ticks ? `  [${ticks}]` : ""}`;
}

function parseArgs(argv) {
  const options = { from: "MY", to: null, apply: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--prod" || arg === "--local") {
      throw new Error("Dev only: the country databases in this script are dev's.");
    } else if (arg === "--apply") {
      options.apply = true;
    } else if (arg === "--from" || arg === "--to") {
      const value = argv[++i];
      if (!value || value.startsWith("--")) throw new Error(`${arg} needs a value`);
      options[arg.slice(2)] = value;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  options.from = options.from.trim().toUpperCase();
  if (options.to !== null) {
    options.to = options.to
      .split(",")
      .map((country) => country.trim().toUpperCase())
      .filter(Boolean);
  }
  return options;
}

async function main(argv) {
  const options = parseArgs(argv);
  const countries = Object.keys(DEV_DATABASES);
  if (!DEV_DATABASES[options.from]) {
    throw new Error(`Unknown source country ${options.from}; dev has ${countries.join(", ")}`);
  }
  const targets = options.to ?? countries.filter((country) => country !== options.from);
  for (const country of targets) {
    if (!DEV_DATABASES[country]) {
      throw new Error(`Unknown target country ${country}; dev has ${countries.join(", ")}`);
    }
    if (country === options.from) throw new Error(`--to includes the source country ${country}`);
  }

  // Required only now, so a refused --prod never reaches index.js.
  const { getDb, disconnect, listDatabases } = require("./index");
  try {
    const databases = new Set(await listDatabases());
    const sourceDb = DEV_DATABASES[options.from];
    if (!databases.has(sourceDb)) throw new Error(`Source database ${sourceDb} not found`);
    const source = await (await getDb(sourceDb)).collection(COLLECTION).find({}).toArray();
    console.log(`Dev. Source ${options.from} (${sourceDb}): ${source.length} roles.`);
    for (const role of source) console.log(`  ${describe(role)}`);
    console.log(`  FeedMe roles: ${holders(source).join(", ") || "nobody"}`);
    if (source.length === 0) return;

    const now = new Date().toISOString();
    const totals = { added: 0, kept: 0, clashes: 0, skippedCountries: [] };
    for (const country of targets) {
      const dbName = DEV_DATABASES[country];
      console.log(`\n${country} (${dbName})`);
      if (!databases.has(dbName)) {
        console.log("  Skipped: database not found.");
        totals.skippedCountries.push(country);
        continue;
      }
      const collection = (await getDb(dbName)).collection(COLLECTION);
      const plan = planCountry(source, await collection.find({}).toArray());
      for (const role of plan.adds) console.log(`  + ${describe(role)}`);
      for (const { role, differences: diff } of plan.kept) {
        const note = diff.length ? `already there, differs: ${diff.join(", ")}` : "already there, same";
        console.log(`  = ${describe(role)}  (${note})`);
      }
      for (const { role, keyOwner } of plan.clashes) {
        console.log(`  ! ${describe(role)}  (key ${role.key} is already ${describe(keyOwner)})`);
      }
      console.log(`  FeedMe roles after: ${plan.holdersAfter.join(", ") || "nobody"}`);
      if (plan.blocked) {
        console.log("  Skipped: no role would hold FeedMe roles.");
        totals.skippedCountries.push(country);
        continue;
      }
      totals.kept += plan.kept.length;
      totals.clashes += plan.clashes.length;
      totals.added += plan.adds.length;
      if (options.apply && plan.adds.length > 0) {
        for (const role of plan.adds) await collection.insertOne(copyFor(role, now));
        const after = await collection.find({}).toArray();
        console.log(`  Wrote ${plan.adds.length}. FeedMe roles now: ${holders(after).join(", ") || "nobody"}`);
      }
    }

    const verb = options.apply ? "Added" : "Would add";
    console.log(
      `\n${verb} ${totals.added} roles; ${totals.kept} already there; ${totals.clashes} key clashes; ` +
        `countries skipped: ${totals.skippedCountries.join(", ") || "none"}.`
    );
    if (!options.apply) console.log("Dry run: nothing written. Add --apply to write.");
  } finally {
    await disconnect();
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`Error: ${error.message}`);
    console.error(USAGE);
    process.exitCode = 1;
  });
}

module.exports = { planCountry, holders, holdsFeedmeRoles, copyFor, findMatch, parseArgs };
