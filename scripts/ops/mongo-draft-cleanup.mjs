// Run inside the existing backend image (mongoose is supplied by that image).
// Feed this file to `node --input-type=module -` so imports resolve from /app.
// Credentials stay in the pod's environment; stdout contains counts only.
import mongoose from "mongoose";
import fs from "node:fs/promises";
import { createReadStream, createWriteStream } from "node:fs";
import { createGzip, createGunzip } from "node:zlib";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createInterface } from "node:readline";
import { createHash } from "node:crypto";

const expectedDatabase = process.env.CLEANUP_EXPECTED_DB;
const action = process.env.CLEANUP_ACTION;
const archive = process.env.CLEANUP_ARCHIVE;
if (
  !expectedDatabase ||
  !["inventory", "backup", "reset", "verify"].includes(action)
)
  throw new Error("Explicit database and action required");
const keep = [
  "users",
  "workspaces",
  "banks",
  "cardtypes",
  "cardproducts",
  "cardproductimages",
];
const clear = [
  "accounts",
  "authauditlogs",
  "calendarnotes",
  "calendarsubscriptions",
  "cardfeepayments",
  "cardstatements",
  "commandaudits",
  "commandpreviews",
  "commandreceipts",
  "creditcardarchives",
  "creditcards",
  "financebudgets",
  "financecategories",
  "financialreconciliationcases",
  "financialtransactions",
  "mcpmutations",
  "monthlycardcashbacks",
  "passwordresettokens",
  "recurringexpenses",
  "reminderdeliveries",
];
await mongoose.connect(process.env.MONGODB_URI, {
  serverSelectionTimeoutMS: 15_000,
});
try {
  const db = mongoose.connection.db;
  if (db.databaseName !== expectedDatabase)
    throw new Error("Database identity does not match the explicit target");
  const names = (await db.listCollections().toArray())
    .map((c) => c.name)
    .filter((n) => !n.startsWith("system."))
    .sort();
  const unknown = names.filter((n) => !keep.includes(n) && !clear.includes(n));
  if (unknown.length)
    throw new Error(`Unclassified collections: ${unknown.join(", ")}`);
  const counts = async () =>
    Object.fromEntries(
      await Promise.all(
        names.map(async (n) => [n, await db.collection(n).countDocuments({})]),
      ),
    );
  const before = await counts();
  if (action === "inventory")
    console.log(
      JSON.stringify({
        database: db.databaseName,
        counts: before,
        clear: names.filter((n) => clear.includes(n)),
        keep: names.filter((n) => keep.includes(n)),
      }),
    );
  if (action === "backup") {
    if (!archive?.startsWith("/tmp/card-credit-"))
      throw new Error(
        "Backup must use the maintenance /tmp/card-credit- prefix",
      );
    const metadata = [];
    for (const name of names)
      metadata.push({
        name,
        count: before[name],
        indexes: await db.collection(name).indexes(),
      });
    const manifest = {
      backupVersion: 1,
      database: db.databaseName,
      createdAt: new Date().toISOString(),
      counts: before,
      collections: metadata,
    };
    const EJSON = mongoose.mongo.BSON.EJSON;
    async function* rows() {
      yield EJSON.stringify(
        { kind: "manifest", ...manifest },
        { relaxed: false },
      ) + "\n";
      for (const name of names) {
        for await (const document of db.collection(name).find({}))
          yield EJSON.stringify(
            { kind: "document", collection: name, document },
            { relaxed: false },
          ) + "\n";
      }
    }
    await pipeline(
      Readable.from(rows()),
      createGzip(),
      createWriteStream(archive, { mode: 0o600, flags: "wx" }),
    );
    // Parse every document back through BSON EJSON, then compare per-collection counts.
    const restoredCounts = Object.fromEntries(names.map((n) => [n, 0]));
    const lines = createInterface({
      input: createReadStream(archive).pipe(createGunzip()),
      crlfDelay: Infinity,
    });
    for await (const line of lines) {
      const record = EJSON.parse(line, { relaxed: false });
      if (record.kind === "document") {
        if (!record.document || !Object.hasOwn(record.document, "_id"))
          throw new Error("Invalid backup document");
        restoredCounts[record.collection]++;
      }
    }
    if (JSON.stringify(restoredCounts) !== JSON.stringify(before))
      throw new Error("Backup counts mismatch");
    const sha = createHash("sha256");
    for await (const chunk of createReadStream(archive)) sha.update(chunk);
    manifest.sha256 = sha.digest("hex");
    await fs.writeFile(
      archive + ".manifest.json",
      JSON.stringify(manifest, null, 2),
      { mode: 0o600, flag: "wx" },
    );
    console.log(
      JSON.stringify({
        archive,
        sha256: manifest.sha256,
        counts: before,
        bsonRoundtripVerified: true,
      }),
    );
  }
  if (action === "reset") {
    const manifest = JSON.parse(
      await fs.readFile(archive + ".manifest.json", "utf8"),
    );
    if (
      manifest.database !== db.databaseName ||
      JSON.stringify(manifest.counts) !== JSON.stringify(before)
    )
      throw new Error("Database changed since backup; refusing partial reset");
    const sha = createHash("sha256");
    for await (const chunk of createReadStream(archive)) sha.update(chunk);
    if (sha.digest("hex") !== manifest.sha256)
      throw new Error("Backup checksum mismatch");
    const deleted = {};
    const remove = async (session) => {
      for (const name of names.filter((n) => clear.includes(n))) {
        const result = await db
          .collection(name)
          .deleteMany({}, session ? { session } : {});
        if (result.deletedCount !== before[name])
          throw new Error(`Delete count changed: ${name}`);
        deleted[name] = result.deletedCount;
      }
    };
    const hello = await db.admin().command({ hello: 1 });
    if (hello.setName || hello.msg === "isdbgrid") {
      const session = await mongoose.startSession();
      try {
        await session.withTransaction(() => remove(session), {
          writeConcern: { w: "majority" },
        });
      } finally {
        await session.endSession();
      }
    } else await remove();
    const after = await counts();
    if (
      names.some((n) =>
        clear.includes(n) ? after[n] !== 0 : after[n] !== before[n],
      )
    )
      throw new Error("Post-reset verification failed");
    console.log(
      JSON.stringify({
        database: db.databaseName,
        deleted,
        kept: Object.fromEntries(
          names.filter((n) => keep.includes(n)).map((n) => [n, after[n]]),
        ),
        verified: true,
      }),
    );
  }
  if (action === "verify") {
    if (names.some((n) => clear.includes(n) && before[n] !== 0))
      throw new Error("Draft collections are not empty");
    console.log(
      JSON.stringify({
        database: db.databaseName,
        counts: before,
        clean: true,
      }),
    );
  }
} finally {
  await mongoose.disconnect();
}
