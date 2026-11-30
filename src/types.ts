export type Role = "STUDENT" | "FACULTY" | "TA" | "ADMIN";

export type User = {
  _id: string;
  username: string;
  password: string;
  firstName: string;
  lastName: string;
  email: string;
  role: Role;
  loginId: string;
  section: string;
  lastActivity: string;
  totalActivity: string;
};

export type Course = {
  _id: string;
  name: string;
  [key: string]: unknown;
};

export type Quiz = {
  _id: string;
  course: string;
  title: string;
  description: string;
  quizType: string;
  assignmentGroup: string;
  shuffleAnswers: boolean;
  timeLimit: number;
  multipleAttempts: boolean;
  howManyAttempts: number;
  showCorrectAnswers: string;
  accessCode: string;
  oneQuestionAtATime: boolean;
  webcamRequired: boolean;
  lockQuestionsAfterAnswering: boolean;
  dueDate: string;
  availableDate: string;
  untilDate: string;
  published: boolean;
  requiresAccessCode?: boolean;
};

export type Choice = { _id: string; text: string; correct: boolean };
export type Question = {
  _id: string;
  quiz: string;
  type: "MULTIPLE_CHOICE" | "TRUE_FALSE" | "FILL_IN_BLANK";
  title: string;
  points: number;
  question: string;
  choices: Choice[];
  correctTrueFalse: boolean;
  possibleAnswers: string[];
};

export type AttemptQuestion = {
  question: Omit<Question, "choices" | "correctTrueFalse" | "possibleAnswers">;
  choices: { _id: string; text: string }[];
  correctAnswer: string;
  submittedAnswer: string;
  correct: boolean;
};

export type QuizAttempt = {
  _id: string;
  quizId: string;
  userId: string;
  answers: Record<string, string>;
  score: number;
  pointsPossible: number;
  submittedAt: string;
  questionResults: AttemptQuestion[];
};

export type Database = {
  users: User[];
  courses: Course[];
  enrollments: { _id: string; user: string; course: string }[];
  quizzes: Quiz[];
  questions: Question[];
  attempts: QuizAttempt[];
};
