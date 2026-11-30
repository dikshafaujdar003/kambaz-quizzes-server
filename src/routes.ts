import { randomBytes, randomUUID, scrypt as callbackScrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { Express, Request, Response } from "express";
import type {
  Database,
  Question,
  Quiz,
  QuizAttempt,
  Role,
  User,
} from "./types.js";

const scrypt = promisify(callbackScrypt);
const facultyRoles: Role[] = ["FACULTY", "ADMIN"];
const allowedQuizTypes = ["Graded Quiz", "Practice Quiz", "Graded Survey", "Ungraded Survey"];
const allowedGroups = ["Quizzes", "Exams", "Assignments", "Project"];

function publicUser(user: User) {
  const { password: _password, ...safeUser } = user;
  return safeUser;
}

async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const derived = (await scrypt(password, salt, 64)) as Buffer;
  return `scrypt:${salt}:${derived.toString("hex")}`;
}

async function verifyPassword(password: string, stored: string) {
  if (stored.startsWith("scrypt:")) {
    const [, salt, hash] = stored.split(":");
    const actual = (await scrypt(password, salt, 64)) as Buffer;
    const expected = Buffer.from(hash, "hex");
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  }
  const actual = Buffer.from(password);
  const expected = Buffer.from(stored);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function currentUser(req: Request, res: Response) {
  if (!req.session.currentUser) {
    res.status(401).json({ message: "Sign in is required." });
    return null;
  }
  return req.session.currentUser;
}

function hasRole(user: User, roles: Role[]) {
  return roles.includes(user.role);
}

function userCanAccessCourse(db: Database, user: User, courseId: string) {
  return db.enrollments.some(
    (enrollment) => enrollment.user === user._id && enrollment.course === courseId,
  );
}

function requireFaculty(req: Request, res: Response) {
  const user = currentUser(req, res);
  if (!user) return null;
  if (!hasRole(user, facultyRoles)) {
    res.status(403).json({ message: "Faculty access is required." });
    return null;
  }
  return user;
}

function getQuiz(db: Database, quizId: string, res: Response) {
  const quiz = db.quizzes.find((entry) => entry._id === quizId);
  if (!quiz) res.status(404).json({ message: "Quiz not found." });
  return quiz;
}

function validQuiz(body: Partial<Quiz>) {
  return (
    typeof body.title === "string" &&
    body.title.trim().length > 0 &&
    typeof body.course === "string" &&
    allowedQuizTypes.includes(body.quizType || "") &&
    allowedGroups.includes(body.assignmentGroup || "") &&
    Number.isInteger(body.timeLimit) &&
    Number(body.timeLimit) > 0 &&
    Number.isInteger(body.howManyAttempts) &&
    Number(body.howManyAttempts) > 0
  );
}

function validQuestion(body: Partial<Question>) {
  if (
    typeof body.quiz !== "string" ||
    typeof body.title !== "string" ||
    !body.title.trim() ||
    typeof body.question !== "string" ||
    !body.question.trim() ||
    !Number.isFinite(body.points) ||
    Number(body.points) <= 0 ||
    !["MULTIPLE_CHOICE", "TRUE_FALSE", "FILL_IN_BLANK"].includes(body.type || "")
  ) {
    return false;
  }
  if (body.type === "MULTIPLE_CHOICE") {
    return (
      Array.isArray(body.choices) &&
      body.choices.length >= 2 &&
      body.choices.every((choice) => choice.text.trim()) &&
      body.choices.filter((choice) => choice.correct).length === 1
    );
  }
  if (body.type === "FILL_IN_BLANK") {
    return Array.isArray(body.possibleAnswers) &&
      body.possibleAnswers.some((answer) => answer.trim());
  }
  return typeof body.correctTrueFalse === "boolean";
}

function safeQuestion(question: Question) {
  return {
    _id: question._id,
    quiz: question.quiz,
    type: question.type,
    title: question.title,
    points: question.points,
    question: question.question,
    choices: question.choices.map(({ _id, text }) => ({ _id, text })),
    possibleAnswers: [],
  };
}

function studentQuiz(quiz: Quiz) {
  const { accessCode, ...publicDetails } = quiz;
  return { ...publicDetails, accessCode: "", requiresAccessCode: Boolean(accessCode) };
}

function answerMatches(question: Question, answer: string | undefined) {
  if (question.type === "MULTIPLE_CHOICE") {
    return question.choices.some((choice) => choice.correct && choice._id === answer);
  }
  if (question.type === "TRUE_FALSE") {
    return answer === String(question.correctTrueFalse);
  }
  const normalized = (answer || "").trim().toLocaleLowerCase();
  return (
    normalized.length > 0 &&
    question.possibleAnswers.some(
      (possible) => possible.trim().toLocaleLowerCase() === normalized,
    )
  );
}

function canShowAnswers(quiz: Quiz, attemptCount: number) {
  if (quiz.showCorrectAnswers === "Immediately") return true;
  if (quiz.showCorrectAnswers === "After last attempt") {
    return attemptCount >= (quiz.multipleAttempts ? quiz.howManyAttempts : 1);
  }
  if (quiz.showCorrectAnswers === "After due date") {
    return !!quiz.dueDate && Date.now() >= new Date(quiz.dueDate).getTime();
  }
  return false;
}

function visibleAttempt(attempt: QuizAttempt, showAnswers: boolean) {
  return {
    ...attempt,
    questionResults: attempt.questionResults.map((result) => ({
      ...result,
      correctAnswer: showAnswers ? result.correctAnswer : "",
      correct: showAnswers ? result.correct : null,
    })),
  };
}

export function registerRoutes(
  app: Express,
  db: Database,
  save: () => Promise<void>,
) {
  const persist = async (res: Response) => {
    try {
      await save();
      return true;
    } catch (error) {
      console.error("Could not save Kambaz data:", error);
      res.status(500).json({ message: "Could not save your changes." });
      return false;
    }
  };

  app.post("/api/auth/signup", async (req, res) => {
    const { username, password, role } = req.body as {
      username?: string;
      password?: string;
      role?: Role;
    };
    if (!username?.trim() || !password || password.length < 6) {
      res.status(400).json({ message: "Username and a password of at least 6 characters are required." });
      return;
    }
    if (role !== "STUDENT" && role !== "FACULTY") {
      res.status(400).json({ message: "Choose Student or Faculty as your role." });
      return;
    }
    if (db.users.some((user) => user.username.toLowerCase() === username.trim().toLowerCase())) {
      res.status(409).json({ message: "That username is already in use." });
      return;
    }
    const user: User = {
      _id: randomUUID(),
      username: username.trim(),
      password: await hashPassword(password),
      firstName: "",
      lastName: "",
      email: "",
      role,
      loginId: "",
      section: "",
      lastActivity: "",
      totalActivity: "",
    };
    db.users.push(user);
    if (!(await persist(res))) return;
    req.session.currentUser = user;
    res.status(201).json(publicUser(user));
  });

  app.post("/api/auth/signin", async (req, res) => {
    const { username, password } = req.body as { username?: string; password?: string };
    const user = db.users.find(
      (entry) => entry.username.toLowerCase() === username?.trim().toLowerCase(),
    );
    if (!user || !password || !(await verifyPassword(password, user.password))) {
      res.status(401).json({ message: "Username or password is incorrect." });
      return;
    }
    if (!user.password.startsWith("scrypt:")) {
      user.password = await hashPassword(password);
      if (!(await persist(res))) return;
    }
    req.session.currentUser = user;
    res.json(publicUser(user));
  });

  app.get("/api/auth/current", (req, res) => {
    const user = currentUser(req, res);
    if (user) res.json(publicUser(user));
  });

  app.post("/api/auth/signout", (req, res, next) => {
    req.session.destroy((error) => {
      if (error) return next(error);
      res.clearCookie("kambaz.sid");
      res.sendStatus(204);
    });
  });

  app.put("/api/auth/profile", async (req, res) => {
    const user = currentUser(req, res);
    if (!user) return;
    const updates = req.body as Partial<User>;
    const username = updates.username?.trim();
    if (!username || db.users.some((entry) => entry._id !== user._id && entry.username.toLowerCase() === username.toLowerCase())) {
      res.status(400).json({ message: "A unique username is required." });
      return;
    }
    user.username = username;
    user.firstName = String(updates.firstName || "");
    user.lastName = String(updates.lastName || "");
    user.email = String(updates.email || "");
    req.session.currentUser = user;
    if (!(await persist(res))) return;
    res.json(publicUser(user));
  });

  app.get("/api/courses", (req, res) => {
    if (!currentUser(req, res)) return;
    res.json(db.courses);
  });

  app.post("/api/courses", async (req, res) => {
    const user = requireFaculty(req, res);
    if (!user) return;
    const { name, number } = req.body as { name?: string; number?: string };
    if (!name?.trim()) {
      res.status(400).json({ message: "Course name is required." });
      return;
    }
    const course = {
      ...req.body,
      _id: randomUUID(),
      name: name.trim(),
      number: typeof number === "string" ? number : "",
    };
    db.courses.push(course);
    db.enrollments.push({ _id: randomUUID(), user: user._id, course: course._id });
    if (!(await persist(res))) return;
    res.status(201).json(course);
  });

  app.put("/api/courses/:courseId", async (req, res) => {
    const user = requireFaculty(req, res);
    if (!user) return;
    const course = db.courses.find((entry) => entry._id === req.params.courseId);
    if (!course) {
      res.status(404).json({ message: "Course not found." });
      return;
    }
    if (!userCanAccessCourse(db, user, course._id)) {
      res.status(403).json({ message: "You cannot edit this course." });
      return;
    }
    Object.assign(course, req.body, { _id: course._id });
    if (!(await persist(res))) return;
    res.json(course);
  });

  app.delete("/api/courses/:courseId", async (req, res) => {
    const user = requireFaculty(req, res);
    if (!user) return;
    const course = db.courses.find((entry) => entry._id === req.params.courseId);
    if (!course) {
      res.status(404).json({ message: "Course not found." });
      return;
    }
    if (!userCanAccessCourse(db, user, course._id)) {
      res.status(403).json({ message: "You cannot delete this course." });
      return;
    }
    const quizIds = new Set(
      db.quizzes
        .filter((quiz) => quiz.course === course._id)
        .map((quiz) => quiz._id),
    );
    db.courses = db.courses.filter((entry) => entry._id !== course._id);
    db.enrollments = db.enrollments.filter((entry) => entry.course !== course._id);
    db.quizzes = db.quizzes.filter((quiz) => quiz.course !== course._id);
    db.questions = db.questions.filter((question) => !quizIds.has(question.quiz));
    db.attempts = db.attempts.filter((attempt) => !quizIds.has(attempt.quizId));
    if (!(await persist(res))) return;
    res.sendStatus(204);
  });

  app.get("/api/users/current/courses", (req, res) => {
    const user = currentUser(req, res);
    if (!user) return;
    res.json(
      db.courses.filter((course) => userCanAccessCourse(db, user, course._id)),
    );
  });

  app.get("/api/users/current/enrollments", (req, res) => {
    const user = currentUser(req, res);
    if (!user) return;
    res.json(db.enrollments.filter((entry) => entry.user === user._id));
  });

  app.get("/api/users/current/quiz-data", (req, res) => {
    const user = currentUser(req, res);
    if (!user) return;
    const courseIds = new Set(
      db.enrollments
        .filter((entry) => entry.user === user._id)
        .map((entry) => entry.course),
    );
    const quizzes = db.quizzes.filter(
      (quiz) => courseIds.has(quiz.course) && (hasRole(user, facultyRoles) || quiz.published),
    );
    const quizIds = new Set(quizzes.map((quiz) => quiz._id));
    const questions = db.questions
      .filter((question) => quizIds.has(question.quiz))
      .map((question) => (hasRole(user, facultyRoles) ? question : safeQuestion(question)));
    const attempts = db.attempts
      .filter((attempt) => attempt.userId === user._id && quizIds.has(attempt.quizId))
      .map((attempt) => {
        const quiz = quizzes.find((entry) => entry._id === attempt.quizId);
        return quiz
          ? visibleAttempt(
              attempt,
              db.attempts.filter(
                (entry) => entry.quizId === quiz._id && entry.userId === user._id,
              ).length
                ? canShowAnswers(
                    quiz,
                    db.attempts.filter(
                      (entry) => entry.quizId === quiz._id && entry.userId === user._id,
                    ).length,
                  )
                : false,
            )
          : attempt;
      });
    res.json({
      quizzes: hasRole(user, facultyRoles) ? quizzes : quizzes.map(studentQuiz),
      questions,
      attempts,
      courses: db.courses.filter((course) => courseIds.has(course._id)),
      enrollments: db.enrollments.filter((entry) => entry.user === user._id),
    });
  });

  app.post("/api/users/current/courses/:courseId", async (req, res) => {
    const user = currentUser(req, res);
    if (!user) return;
    if (!db.courses.some((course) => course._id === req.params.courseId)) {
      res.status(404).json({ message: "Course not found." });
      return;
    }
    if (!userCanAccessCourse(db, user, req.params.courseId)) {
      db.enrollments.push({
        _id: randomUUID(),
        user: user._id,
        course: req.params.courseId,
      });
      if (!(await persist(res))) return;
    }
    res.sendStatus(204);
  });

  app.delete("/api/users/current/courses/:courseId", async (req, res) => {
    const user = currentUser(req, res);
    if (!user) return;
    db.enrollments = db.enrollments.filter(
      (entry) => !(entry.user === user._id && entry.course === req.params.courseId),
    );
    if (!(await persist(res))) return;
    res.sendStatus(204);
  });

  app.get("/api/courses/:courseId/quizzes", (req, res) => {
    const user = currentUser(req, res);
    if (!user) return;
    if (!userCanAccessCourse(db, user, req.params.courseId)) {
      res.status(403).json({ message: "You are not enrolled in this course." });
      return;
    }
    const quizzes = db.quizzes.filter(
      (quiz) =>
        quiz.course === req.params.courseId &&
        (hasRole(user, facultyRoles) || quiz.published),
    );
    res.json(hasRole(user, facultyRoles) ? quizzes : quizzes.map(studentQuiz));
  });

  app.post("/api/courses/:courseId/quizzes", async (req, res) => {
    const user = requireFaculty(req, res);
    if (!user) return;
    if (!userCanAccessCourse(db, user, req.params.courseId)) {
      res.status(403).json({ message: "You are not enrolled in this course." });
      return;
    }
    const quiz = { ...req.body, course: req.params.courseId } as Quiz;
    if (!validQuiz(quiz)) {
      res.status(400).json({ message: "Quiz details are invalid." });
      return;
    }
    quiz._id = randomUUID();
    quiz.title = quiz.title.trim();
    db.quizzes.push(quiz);
    if (!(await persist(res))) return;
    res.status(201).json(quiz);
  });

  app.get("/api/quizzes/:quizId", (req, res) => {
    const user = currentUser(req, res);
    if (!user) return;
    const quiz = getQuiz(db, req.params.quizId, res);
    if (!quiz) return;
    if (!userCanAccessCourse(db, user, quiz.course)) {
      res.status(403).json({ message: "You are not enrolled in this course." });
      return;
    }
    if (!hasRole(user, facultyRoles) && !quiz.published) {
      res.status(404).json({ message: "Quiz not found." });
      return;
    }
    res.json(hasRole(user, facultyRoles) ? quiz : studentQuiz(quiz));
  });

  app.put("/api/quizzes/:quizId", async (req, res) => {
    const user = requireFaculty(req, res);
    if (!user) return;
    const quiz = getQuiz(db, req.params.quizId, res);
    if (!quiz) return;
    if (!userCanAccessCourse(db, user, quiz.course)) {
      res.status(403).json({ message: "You are not enrolled in this course." });
      return;
    }
    const updated = { ...quiz, ...req.body, _id: quiz._id, course: quiz.course } as Quiz;
    if (!validQuiz(updated)) {
      res.status(400).json({ message: "Quiz details are invalid." });
      return;
    }
    if (updated.published && !db.questions.some((question) => question.quiz === quiz._id)) {
      res.status(400).json({ message: "Add at least one question before publishing." });
      return;
    }
    Object.assign(quiz, updated);
    if (!(await persist(res))) return;
    res.json(quiz);
  });

  app.delete("/api/quizzes/:quizId", async (req, res) => {
    const user = requireFaculty(req, res);
    if (!user) return;
    const quiz = getQuiz(db, req.params.quizId, res);
    if (!quiz) return;
    if (!userCanAccessCourse(db, user, quiz.course)) {
      res.status(403).json({ message: "You are not enrolled in this course." });
      return;
    }
    db.quizzes = db.quizzes.filter((entry) => entry._id !== quiz._id);
    db.questions = db.questions.filter((question) => question.quiz !== quiz._id);
    db.attempts = db.attempts.filter((attempt) => attempt.quizId !== quiz._id);
    if (!(await persist(res))) return;
    res.sendStatus(204);
  });

  app.get("/api/quizzes/:quizId/questions", (req, res) => {
    const user = currentUser(req, res);
    if (!user) return;
    const quiz = getQuiz(db, req.params.quizId, res);
    if (!quiz) return;
    if (!userCanAccessCourse(db, user, quiz.course)) {
      res.status(403).json({ message: "You are not enrolled in this course." });
      return;
    }
    const quizQuestions = db.questions.filter((question) => question.quiz === quiz._id);
    res.json(hasRole(user, facultyRoles) ? quizQuestions : quizQuestions.map(safeQuestion));
  });

  app.post("/api/quizzes/:quizId/questions", async (req, res) => {
    const user = requireFaculty(req, res);
    if (!user) return;
    const quiz = getQuiz(db, req.params.quizId, res);
    if (!quiz) return;
    if (!userCanAccessCourse(db, user, quiz.course)) {
      res.status(403).json({ message: "You are not enrolled in this course." });
      return;
    }
    const question = { ...req.body, quiz: quiz._id } as Question;
    if (!validQuestion(question)) {
      res.status(400).json({ message: "Question details or correct answers are invalid." });
      return;
    }
    question._id = randomUUID();
    db.questions.push(question);
    if (!(await persist(res))) return;
    res.status(201).json(question);
  });

  app.put("/api/questions/:questionId", async (req, res) => {
    const user = requireFaculty(req, res);
    if (!user) return;
    const question = db.questions.find((entry) => entry._id === req.params.questionId);
    if (!question) {
      res.status(404).json({ message: "Question not found." });
      return;
    }
    const quiz = db.quizzes.find((entry) => entry._id === question.quiz);
    if (!quiz || !userCanAccessCourse(db, user, quiz.course)) {
      res.status(403).json({ message: "You cannot edit questions for this course." });
      return;
    }
    const updated = { ...question, ...req.body, _id: question._id, quiz: question.quiz } as Question;
    if (!validQuestion(updated)) {
      res.status(400).json({ message: "Question details or correct answers are invalid." });
      return;
    }
    Object.assign(question, updated);
    if (!(await persist(res))) return;
    res.json(question);
  });

  app.delete("/api/questions/:questionId", async (req, res) => {
    const user = requireFaculty(req, res);
    if (!user) return;
    const question = db.questions.find((entry) => entry._id === req.params.questionId);
    if (!question) {
      res.status(404).json({ message: "Question not found." });
      return;
    }
    const quiz = db.quizzes.find((entry) => entry._id === question.quiz);
    if (!quiz || !userCanAccessCourse(db, user, quiz.course)) {
      res.status(403).json({ message: "You cannot delete questions for this course." });
      return;
    }
    db.questions = db.questions.filter((question) => question._id !== req.params.questionId);
    if (!(await persist(res))) return;
    res.sendStatus(204);
  });

  app.get("/api/quizzes/:quizId/attempts/mine", (req, res) => {
    const user = currentUser(req, res);
    if (!user) return;
    const quiz = getQuiz(db, req.params.quizId, res);
    if (!quiz) return;
    if (!userCanAccessCourse(db, user, quiz.course)) {
      res.status(403).json({ message: "You are not enrolled in this course." });
      return;
    }
    const attempts = db.attempts
      .filter((attempt) => attempt.quizId === quiz._id && attempt.userId === user._id)
      .sort((a, b) => a.submittedAt.localeCompare(b.submittedAt));
    res.json(
      attempts.map((attempt) =>
        visibleAttempt(attempt, canShowAnswers(quiz, attempts.length)),
      ),
    );
  });

  app.post("/api/quizzes/:quizId/attempts", async (req, res) => {
    const user = currentUser(req, res);
    if (!user) return;
    const quiz = getQuiz(db, req.params.quizId, res);
    if (!quiz) return;
    if (!userCanAccessCourse(db, user, quiz.course) || hasRole(user, facultyRoles)) {
      res.status(403).json({ message: "Only enrolled students can take this quiz." });
      return;
    }
    if (!quiz.published) {
      res.status(403).json({ message: "This quiz is not published." });
      return;
    }
    const now = Date.now();
    if (
      (quiz.availableDate && now < new Date(quiz.availableDate).getTime()) ||
      (quiz.untilDate && now > new Date(quiz.untilDate).getTime())
    ) {
      res.status(403).json({ message: "This quiz is not currently available." });
      return;
    }
    if (quiz.accessCode && req.body.accessCode !== quiz.accessCode) {
      res.status(403).json({ message: "The access code is not correct." });
      return;
    }
    const priorAttempts = db.attempts.filter(
      (attempt) => attempt.quizId === quiz._id && attempt.userId === user._id,
    );
    const allowedAttempts = quiz.multipleAttempts ? quiz.howManyAttempts : 1;
    if (priorAttempts.length >= allowedAttempts) {
      res.status(409).json({ message: "You have used all available attempts." });
      return;
    }
    const answers = req.body.answers as Record<string, string>;
    if (!answers || typeof answers !== "object" || Array.isArray(answers)) {
      res.status(400).json({ message: "Quiz answers are required." });
      return;
    }
    const quizQuestions = db.questions.filter((question) => question.quiz === quiz._id);
    if (quizQuestions.length === 0) {
      res.status(409).json({ message: "This quiz has no questions." });
      return;
    }
    const score = quizQuestions.reduce(
      (total, question) =>
        total + (answerMatches(question, answers[question._id]) ? question.points : 0),
      0,
    );
    const attempt: QuizAttempt = {
      _id: randomUUID(),
      quizId: quiz._id,
      userId: user._id,
      answers,
      score,
      pointsPossible: quizQuestions.reduce((total, question) => total + question.points, 0),
      submittedAt: new Date().toISOString(),
      questionResults: quizQuestions.map((question) => ({
        question: {
          _id: question._id,
          quiz: question.quiz,
          type: question.type,
          title: question.title,
          points: question.points,
          question: question.question,
        },
        choices: question.choices.map(({ _id, text }) => ({ _id, text })),
        correctAnswer:
          question.type === "MULTIPLE_CHOICE"
            ? question.choices.find((choice) => choice.correct)?._id || ""
            : question.type === "TRUE_FALSE"
              ? String(question.correctTrueFalse)
              : question.possibleAnswers.join(" / "),
        submittedAnswer: answers[question._id] || "",
        correct: answerMatches(question, answers[question._id]),
      })),
    };
    db.attempts.push(attempt);
    if (!(await persist(res))) return;
    res.status(201).json(
      visibleAttempt(
        attempt,
        canShowAnswers(quiz, priorAttempts.length + 1),
      ),
    );
  });
}
