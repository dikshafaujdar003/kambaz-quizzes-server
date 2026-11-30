import type { User } from "./types.js";

declare module "express-session" {
  interface SessionData {
    currentUser?: User;
  }
}
