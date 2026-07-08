/**
 * index.js — CouchDB connection module.
 *
 * CLI:
 *   node index.js [--prod] [--region <code>] [--all]
 *     Lists databases (first 20 by default; --all to list every database).
 *
 * Flags:
 *   --prod           Target production CouchDB (default is dev)
 *   --region <code>  Country-code region, e.g. `bn` for Brunei.
 *                    Default (no flag) is Malaysia — the base URL without a country code.
 *   --all            CLI only: print all databases instead of the first 20
 *
 * Module:
 *   const { couchGet, couchPost, listDatabases, baseUrl } = require("./index");
 */

const path = require("path");
require("dotenv").config({ path: path.join(__dirname, ".env") });

const argv = process.argv.slice(2);
const isProd = argv.includes("--prod");

function getArg(args, flag) {
  const i = args.indexOf(flag);
  return i !== -1 && i + 1 < args.length ? args[i + 1] : null;
}

const region = getArg(argv, "--region");

const rawUrl = isProd ? process.env.COUCH_URL_PROD : process.env.COUCH_URL_DEV;
const username = isProd ? process.env.COUCH_USER_PROD : process.env.COUCH_USER_DEV;
const password = isProd ? process.env.COUCH_PASSWORD_PROD : process.env.COUCH_PASSWORD_DEV;

const envName = isProd ? "PROD" : "DEV";

if (!rawUrl || !username || !password) {
  console.error(
    `COUCH_URL_${envName}, COUCH_USER_${envName} and COUCH_PASSWORD_${envName} must be set in couchdb/.env`
  );
  process.exit(1);
}

/**
 * Resolve the API base URL, stripping any /_utils suffix and applying the
 * region as the second hostname label (sync-internal.<region>.feedmeapi.com).
 * @returns {string} base URL without trailing slash
 */
function baseUrl() {
  const url = new URL(rawUrl);
  url.pathname = "";
  url.hash = "";
  if (region) {
    const labels = url.hostname.split(".");
    labels.splice(1, 0, region);
    url.hostname = labels.join(".");
  }
  return url.origin;
}

const authHeader =
  "Basic " + Buffer.from(`${username}:${password}`).toString("base64");

/**
 * GET a CouchDB API path.
 * @param {string} apiPath e.g. "/_all_dbs" or "/mydb/docid"
 * @returns {Promise<any>} parsed JSON response
 */
async function couchGet(apiPath) {
  return couchRequest("GET", apiPath);
}

/**
 * POST a JSON body to a CouchDB API path.
 * @param {string} apiPath e.g. "/mydb/_find"
 * @param {object} body
 * @returns {Promise<any>} parsed JSON response
 */
async function couchPost(apiPath, body) {
  return couchRequest("POST", apiPath, body);
}

async function couchRequest(method, apiPath, body) {
  const res = await fetch(baseUrl() + apiPath, {
    method,
    headers: {
      Authorization: authHeader,
      "Content-Type": "application/json",
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`Non-JSON response (HTTP ${res.status}): ${text.slice(0, 200)}`);
  }
  if (!res.ok) {
    throw new Error(
      `HTTP ${res.status} ${method} ${apiPath}: ${json.error || ""} ${json.reason || text}`
    );
  }
  return json;
}

/**
 * List all databases on the server.
 * @returns {Promise<string[]>}
 */
async function listDatabases() {
  return couchGet("/_all_dbs");
}

// CLI: list databases
if (require.main === module) {
  if (isProd) console.log("⚠ Using PROD CouchDB");
  if (region) console.log(`⚠ Region: ${region}`);
  console.log(`Server: ${baseUrl()}\n`);

  const showAll = argv.includes("--all");
  const PREVIEW = 20;

  listDatabases()
    .then((dbs) => {
      console.log(`Databases (${dbs.length} total):`);
      const shown = showAll ? dbs : dbs.slice(0, PREVIEW);
      shown.forEach((name) => console.log(" -", name));
      if (!showAll && dbs.length > PREVIEW) {
        console.log(`   … ${dbs.length - PREVIEW} more (use --all to list every database)`);
      }
    })
    .catch((err) => {
      console.error("Connection failed:", err.message);
      process.exit(1);
    });
}

module.exports = { couchGet, couchPost, listDatabases, baseUrl };
