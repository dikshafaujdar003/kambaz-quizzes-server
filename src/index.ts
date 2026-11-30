import "dotenv/config";
import cors from "cors";
import express from "express";
import session from "express-session";
import { db, initializeDatabase, persistDatabase } from "./database.js";
import { registerRoutes } from "./routes.js";

const app = express();
const clientUrl = process.env.CLIENT_URL || "http://localhost:3000";
const isProduction = process.env.SERVER_ENV === "production";

if (isProduction && !process.env.SESSION_SECRET) {
  throw new Error("SESSION_SECRET must be set in production.");
}

app.set("trust proxy", isProduction ? 1 : false);
app.use(
  cors({
    credentials: true,
    origin: clientUrl,
  }),
);
app.use(express.json({ limit: "1mb" }));
app.use(
  session({
    name: "kambaz.sid",
    secret: process.env.SESSION_SECRET || "local-development-only-secret",
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: isProduction ? "none" : "lax",
      secure: isProduction,
      maxAge: 1000 * 60 * 60 * 24 * 7,
    },
  }),
);

registerRoutes(app, db, persistDatabase);

app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error("Unhandled API error:", error);
  res.status(500).json({ message: "An unexpected server error occurred." });
});

const port = Number(process.env.PORT || 4000);
await initializeDatabase();
app.listen(port, "0.0.0.0", () => {
  console.log(`Kambaz Quizzes API listening on port ${port}`);
});
