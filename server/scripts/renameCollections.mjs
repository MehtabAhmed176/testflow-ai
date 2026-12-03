import "dotenv/config";
import { pathToFileURL } from "node:url";
import mongoose from "mongoose";

const renames = [
  ["customerdocuments", "customer_requirements_sources"],
  ["forms", "test_form_drafts"],
];

export async function renameCollections(db, { apply = false } = {}) {
  const collections = new Set((await db.listCollections({}, { nameOnly: true }).toArray())
    .map(({ name }) => name));
  const pending = renames.filter(([source]) => collections.has(source));
  for (const [source, target] of pending) {
    if (collections.has(target)) {
      throw new Error(`Both ${source} and ${target} exist. Resolve the collision before continuing.`);
    }
  }
  for (const [source, target] of pending) {
    console.log(`${db.databaseName}: ${source} → ${target}`);
    if (apply) await db.collection(source).rename(target, { dropTarget: false });
  }
  return pending.length;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== "--apply") || args.length > 1 || !process.env.MONGODB_URI) {
    throw new Error("Set MONGODB_URI and run with no arguments for a preview or --apply to rename.");
  }
  try {
    const connection = mongoose.createConnection(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
    try {
      await connection.asPromise();
      const count = await renameCollections(connection.db, { apply: args.includes("--apply") });
      if (!count) console.log(`${connection.name}: no legacy collections to rename`);
      else if (!args.length) console.log("Preview only. Stop the backend before running with --apply.");
    } finally {
      await connection.close();
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
