import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import courses from "./courses.seed.json" with { type: "json" };
import enrollments from "./enrollments.seed.json" with { type: "json" };
import questions from "./questions.seed.json" with { type: "json" };
import quizzes from "./quizzes.seed.json" with { type: "json" };
import users from "./users.seed.json" with { type: "json" };
import type { Database } from "./types.js";

const dataDirectory = resolve(process.env.KAMBAZ_DATA_DIR || "./data");
const databaseFile = join(dataDirectory, "kambaz-quizzes.json");

export const db: Database = {
  users: structuredClone(users) as Database["users"],
  courses: structuredClone(courses) as Database["courses"],
  enrollments: structuredClone(enrollments) as Database["enrollments"],
  quizzes: structuredClone(quizzes) as Database["quizzes"],
  questions: structuredClone(questions) as Database["questions"],
  attempts: [],
};

let pendingWrite = Promise.resolve();

export async function initializeDatabase() {
  try {
    const saved = JSON.parse(await readFile(databaseFile, "utf8")) as Partial<Database>;
    for (const key of ["users", "courses", "enrollments", "quizzes", "questions", "attempts"] as const) {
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

export function persistDatabase(): Promise<void> {
  const snapshot = JSON.stringify(db, null, 2);
  const write = pendingWrite.then(async () => {
    await mkdir(dirname(databaseFile), { recursive: true });
    const temporary = `${databaseFile}.${randomUUID()}.tmp`;
    await writeFile(temporary, snapshot, { encoding: "utf8", mode: 0o600 });
    await rename(temporary, databaseFile);
  });
  pendingWrite = write.catch(() => undefined);
  return write;
}
