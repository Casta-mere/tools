/**
 * query.js — Read-only CouchDB queries from the CLI.
 *
 * Usage:
 *   node query.js [--prod] [--region <code>] --db <database> [options]
 *
 * Options (pick one mode):
 *   --id <docId>          Fetch a single document by _id
 *   --prefix <p>          Fetch documents whose _id starts with <p> (fast: primary index range)
 *   --selector '<json>'   Mango query via POST /{db}/_find (no Mango indexes exist — full scan)
 *   (neither)             List documents via GET /{db}/_all_docs?include_docs=true
 *
 * Extras:
 *   --fields '<json>'     Mango only: array of fields to return, e.g. '["name","role"]'
 *   --limit <n>           Max documents (default 20)
 *
 * Examples:
 *   node query.js --db restaurant_<id> --prefix role_
 *   node query.js --db mydb --id role_default_admin
 *   node query.js --db mydb --selector '{"type_role":true}' --limit 5
 *   node query.js --prod --region bn --db mydb --limit 10
 */

const { couchGet, couchPost } = require("./index");

function getArg(args, flag) {
  const i = args.indexOf(flag);
  return i !== -1 && i + 1 < args.length ? args[i + 1] : null;
}

function printUsage() {
  console.log(
    "Usage: node query.js [--prod] [--region <code>] --db <database> [--id <docId> | --prefix <p> | --selector '<json>'] [--fields '<json>'] [--limit <n>]"
  );
  console.log("Example: node query.js --db restaurant_<id> --prefix role_");
}

async function fetchDoc(dbName, docId) {
  const doc = await couchGet(`/${encodeURIComponent(dbName)}/${encodeURIComponent(docId)}`);
  console.log(JSON.stringify(doc, null, 2));
  return doc;
}

async function findDocs(dbName, { selector, fields, limit }) {
  const body = { selector: JSON.parse(selector), limit };
  if (fields) body.fields = JSON.parse(fields);

  const result = await couchPost(`/${encodeURIComponent(dbName)}/_find`, body);
  console.log(JSON.stringify(result.docs, null, 2));
  console.log(`\n(${result.docs.length} document${result.docs.length !== 1 ? "s" : ""})`);
  if (result.warning) console.log(`Warning: ${result.warning}`);
  return result.docs;
}

async function listDocs(dbName, { limit, prefix }) {
  let path = `/${encodeURIComponent(dbName)}/_all_docs?include_docs=true&limit=${limit}`;
  if (prefix) {
    // Range over the primary index: prefix ≤ _id < prefix + ￰
    path +=
      `&startkey=${encodeURIComponent(JSON.stringify(prefix))}` +
      `&endkey=${encodeURIComponent(JSON.stringify(prefix + "￰"))}`;
  }
  const result = await couchGet(path);
  const docs = result.rows.map((r) => r.doc);
  console.log(JSON.stringify(docs, null, 2));
  if (prefix) {
    console.log(`\n(${docs.length} document${docs.length !== 1 ? "s" : ""} with _id prefix "${prefix}")`);
  } else {
    console.log(
      `\n(${docs.length} of ${result.total_rows} document${result.total_rows !== 1 ? "s" : ""})`
    );
  }
  return docs;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const dbName = getArg(args, "--db");

  if (!dbName) {
    printUsage();
    process.exit(1);
  }

  const docId = getArg(args, "--id");
  const prefix = getArg(args, "--prefix");
  const selector = getArg(args, "--selector");
  const fields = getArg(args, "--fields");
  const limit = parseInt(getArg(args, "--limit") || "20", 10);

  const run = docId
    ? fetchDoc(dbName, docId)
    : selector
    ? findDocs(dbName, { selector, fields, limit })
    : listDocs(dbName, { limit, prefix });

  run.catch((err) => {
    console.error("Query failed:", err.message);
    process.exit(1);
  });
}

module.exports = { fetchDoc, findDocs, listDocs };
