import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import mongoose from "mongoose";
import courses from "./courses.seed.json" with { type: "json" };
import enrollments from "./enrollments.seed.json" with { type: "json" };
import questions from "./questions.seed.json" with { type: "json" };
import quizzes from "./quizzes.seed.json" with { type: "json" };
import users from "./users.seed.json" with { type: "json" };
import type { Database } from "./types.js";

const dataDirectory = resolve(process.env.KAMBAZ_DATA_DIR || "./data");
const databaseFile = join(dataDirectory, "kambaz-quizzes.json");
const collectionNames = ["users", "courses", "enrollments", "quizzes", "questions", "attempts"] as const;
type CollectionName = (typeof collectionNames)[number];

export const db: Database = {
  users: structuredClone(users) as Database["users"],
  courses: structuredClone(courses) as Database["courses"],
  enrollments: structuredClone(enrollments) as Database["enrollments"],
  quizzes: structuredClone(quizzes) as Database["quizzes"],
  questions: structuredClone(questions) as Database["questions"],
  attempts: [],
};

const documentSchema = new mongoose.Schema(
  { _id: { type: String, required: true } },
  { strict: false, versionKey: false },
);

const models = Object.fromEntries(
  collectionNames.map((name) => [name, mongoose.model(name, documentSchema, name)]),
) as unknown as Record<CollectionName, mongoose.Model<any>>;

let pendingWrite = Promise.resolve();

function usingMongo() {
  return Boolean(process.env.MONGO_URL);
}

async function writeToMongo(snapshot: Database) {
  for (const name of collectionNames) {
    const documents = snapshot[name] as { _id: string }[];
    const ids = documents.map((document) => document._id);
    await models[name].deleteMany({ _id: { $nin: ids } });
    if (documents.length > 0) {
      await models[name].bulkWrite(
        documents.map((document) => ({
          replaceOne: { filter: { _id: document._id }, replacement: document, upsert: true },
        })),
      );
    }
  }
}

async function writeToFile(snapshot: Database) {
  await mkdir(dirname(databaseFile), { recursive: true });
  const temporary = `${databaseFile}.${randomUUID()}.tmp`;
  await writeFile(temporary, JSON.stringify(snapshot, null, 2), { encoding: "utf8", mode: 0o600 });
  await rename(temporary, databaseFile);
}

async function initializeFromMongo() {
  await mongoose.connect(process.env.MONGO_URL as string);
  const counts = await Promise.all(collectionNames.map((name) => models[name].countDocuments()));
  if (counts.every((count) => count === 0)) {
    await writeToMongo(structuredClone(db));
    return;
  }
  for (const name of collectionNames) {
    db[name] = (await models[name].find().lean()) as never;
  }
}

async function initializeFromFile() {
  try {
    const saved = JSON.parse(await readFile(databaseFile, "utf8")) as Partial<Database>;
    for (const key of collectionNames) {
      if (!Array.isArray(saved[key])) {
        throw new Error(`Persistent database is missing a valid "${key}" collection.`);
      }
      db[key] = saved[key] as never;
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    await persistDatabase();
  }
}

export async function initializeDatabase() {
  if (usingMongo()) {
    await initializeFromMongo();
    return;
  }
  await initializeFromFile();
}

export function persistDatabase(): Promise<void> {
  const snapshot = structuredClone(db);
  const write = pendingWrite.then(() =>
    usingMongo() ? writeToMongo(snapshot) : writeToFile(snapshot),
  );
  pendingWrite = write.catch(() => undefined);
  return write;
}
