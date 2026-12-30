const path = require("node:path");

require("dotenv").config({ path: path.join(__dirname, ".env") });

const bcrypt = require("bcryptjs");
const Database = require("better-sqlite3");
const express = require("express");
const rateLimit = require("express-rate-limit");
const helmet = require("helmet");
const jwt = require("jsonwebtoken");
const multer = require("multer");
const { createHash, randomBytes, randomUUID, timingSafeEqual } = require("node:crypto");
const { mkdirSync } = require("node:fs");
const { unlink, writeFile } = require("node:fs/promises");
const nodemailer = require("nodemailer");

const port = Number(process.env.PORT || 3000);
const jwtSecret = process.env.JWT_SECRET;
const adminEmail = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
const adminPassword = process.env.ADMIN_PASSWORD || "";
const hasAdminCredentials = Boolean(adminEmail || adminPassword);
const corsOrigins = new Set((process.env.CORS_ORIGINS || "").split(",").map((origin) => origin.trim()).filter(Boolean));
const databasePath = path.resolve(__dirname, process.env.DATABASE_PATH || ".data/students.sqlite");
const certificatesPath = path.resolve(__dirname, process.env.CERTIFICATES_PATH || ".data/certificates");
const publicBaseUrl = (process.env.PUBLIC_BASE_URL || `http://localhost:${port}`).trim().replace(/\/+$/, "");
const smtpHost = (process.env.SMTP_HOST || "").trim();
const smtpPort = Number(process.env.SMTP_PORT || 587);
const smtpSecureValue = (process.env.SMTP_SECURE || "false").toLowerCase();
const smtpSecure = smtpSecureValue === "true";
const smtpUser = (process.env.SMTP_USER || "").trim();
const smtpPassword = process.env.SMTP_PASSWORD || "";
const smtpFrom = (process.env.SMTP_FROM || "").trim();
const smtpConfigured = Boolean(smtpHost || smtpUser || smtpPassword || smtpFrom);
// Comparing against a valid hash for unknown emails avoids making those logins immediately distinguishable by timing.
const dummyPasswordHash = bcrypt.hashSync(randomBytes(32).toString("hex"), 12);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be a valid port number.");
}
if (process.env.NODE_ENV === "production" && !process.env.PUBLIC_BASE_URL) {
  throw new Error("Set PUBLIC_BASE_URL to the HTTPS website origin in production.");
}
const publicUrl = new URL(publicBaseUrl);
if (
  publicUrl.pathname !== "/"
  || publicUrl.search
  || publicUrl.hash
  || (publicUrl.protocol !== "https:" && !(publicUrl.protocol === "http:" && ["localhost", "127.0.0.1"].includes(publicUrl.hostname)))
) {
  throw new Error("PUBLIC_BASE_URL must use HTTPS, except for local development.");
}
if (smtpConfigured && (
  !smtpHost
  || !Number.isInteger(smtpPort)
  || smtpPort < 1
  || smtpPort > 65535
  || !["true", "false"].includes(smtpSecureValue)
  || !isValidEmail(smtpFrom)
  || Boolean(smtpUser) !== Boolean(smtpPassword)
)) {
  throw new Error("Configure SMTP_HOST, a valid SMTP_PORT, SMTP_SECURE, SMTP_FROM, and both SMTP_USER/SMTP_PASSWORD when authentication is required.");
}

if (!jwtSecret || Buffer.byteLength(jwtSecret) < 32) {
  throw new Error("Set JWT_SECRET to a random value of at least 32 characters.");
}
if (hasAdminCredentials && (!isValidEmail(adminEmail) || Buffer.byteLength(adminPassword) < 8 || Buffer.byteLength(adminPassword) > 128)) {
  throw new Error("Set a valid ADMIN_EMAIL and an ADMIN_PASSWORD between 8 and 128 bytes.");
}

const mailTransport = smtpConfigured
  ? nodemailer.createTransport({
      host: smtpHost,
      port: smtpPort,
      secure: smtpSecure,
      requireTLS: !smtpSecure,
      ...(smtpUser ? { auth: { user: smtpUser, pass: smtpPassword } } : {}),
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 20000
    })
  : null;

mkdirSync(path.dirname(databasePath), { recursive: true });
mkdirSync(certificatesPath, { recursive: true, mode: 0o700 });

const database = new Database(databasePath);
database.pragma("journal_mode = WAL");
database.pragma("foreign_keys = ON");
database.exec(`
  CREATE TABLE IF NOT EXISTS students (
    id TEXT PRIMARY KEY,
    full_name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    phone TEXT,
    course TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )
`);
database.exec(`
  CREATE TABLE IF NOT EXISTS certificates (
    id TEXT PRIMARY KEY,
    student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    original_name TEXT NOT NULL,
    created_at TEXT NOT NULL
  )
`);
database.exec(`
  CREATE TABLE IF NOT EXISTS password_reset_tokens (
    id TEXT PRIMARY KEY,
    student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    used_at TEXT
  )
`);
const studentColumns = database.prepare("PRAGMA table_info(students)").all();
if (!studentColumns.some((column) => column.name === "token_version")) {
  database.exec("ALTER TABLE students ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0");
}
database.exec("CREATE INDEX IF NOT EXISTS certificates_student_id ON certificates(student_id)");
database.exec("CREATE INDEX IF NOT EXISTS password_reset_student_id ON password_reset_tokens(student_id)");

const findStudentByEmail = database.prepare("SELECT * FROM students WHERE email = ?");
const findStudentById = database.prepare("SELECT * FROM students WHERE id = ?");
const deleteStudentResetTokens = database.prepare(`
  DELETE FROM password_reset_tokens
  WHERE student_id = ? AND used_at IS NULL
`);
const deleteResetToken = database.prepare(`
  DELETE FROM password_reset_tokens
  WHERE id = ? AND used_at IS NULL
`);
const deleteExpiredResetTokens = database.prepare(`
  DELETE FROM password_reset_tokens
  WHERE expires_at <= ? OR used_at IS NOT NULL
`);
const createPasswordResetToken = database.prepare(`
  INSERT INTO password_reset_tokens (id, student_id, token_hash, expires_at, created_at)
  VALUES (?, ?, ?, ?, ?)
`);
const findPasswordResetToken = database.prepare(`
  SELECT id, student_id, expires_at
  FROM password_reset_tokens
  WHERE token_hash = ? AND used_at IS NULL
`);
const updateStudentPassword = database.prepare(`
  UPDATE students
  SET password_hash = ?, token_version = token_version + 1, updated_at = ?
  WHERE id = ?
`);
const markStudentResetTokensUsed = database.prepare(`
  UPDATE password_reset_tokens
  SET used_at = ?
  WHERE student_id = ? AND used_at IS NULL
`);
const createStudent = database.prepare(`
  INSERT INTO students (id, full_name, email, password_hash, phone, course, created_at, updated_at)
  VALUES (@id, @fullName, @email, @passwordHash, @phone, @course, @createdAt, @updatedAt)
`);
const updateStudent = database.prepare(`
  UPDATE students
  SET full_name = @fullName, phone = @phone, course = @course, updated_at = @updatedAt
  WHERE id = @id
`);
const findStudentCertificates = database.prepare(`
  SELECT id, original_name, created_at
  FROM certificates
  WHERE student_id = ?
  ORDER BY created_at DESC
`);
const findStudentCertificate = database.prepare(`
  SELECT id, original_name, created_at
  FROM certificates
  WHERE id = ? AND student_id = ?
`);
const createCertificate = database.prepare(`
  INSERT INTO certificates (id, student_id, original_name, created_at)
  VALUES (?, ?, ?, ?)
`);
const findStudent = database.prepare("SELECT id FROM students WHERE id = ?");
const listStudents = database.prepare(`
  SELECT s.id, s.full_name, s.email, s.phone, s.course, s.created_at, COUNT(c.id) AS certificate_count
  FROM students s
  LEFT JOIN certificates c ON c.student_id = s.id
  GROUP BY s.id
  ORDER BY s.created_at DESC
`);

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(helmet());
app.use((req, res, next) => {
  const origin = req.get("origin");
  if (!origin) {
    return next();
  }
  // Browser origins must be explicitly configured; do not use a wildcard for credential-bearing requests.
  if (!corsOrigins.has(origin)) {
    return res.status(403).json({ error: "Origin is not allowed." });
  }

  res.set("Access-Control-Allow-Origin", origin);
  res.set("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS");
  res.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.vary("Origin");
  if (req.method === "OPTIONS") {
    return res.sendStatus(204);
  }
  return next();
});
app.use(express.json({ limit: "10kb", strict: true }));

const certificateUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 }
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many attempts. Please try again later." }
});
const adminAuthLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many admin login attempts. Please try again later." }
});
const passwordResetRequestLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many password reset attempts. Please try again later." }
});
const passwordResetConfirmLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many password reset attempts. Please try again later." }
});
const adminUploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many upload attempts. Please try again later." }
});

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validText(value, minLength, maxLength) {
  return typeof value === "string" && value.trim().length >= minLength && value.trim().length <= maxLength;
}

function normalizeEmail(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function isValidEmail(value) {
  return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function consumePasswordReset(tokenHash, passwordHash, now) {
  return database.transaction(() => {
    const reset = findPasswordResetToken.get(tokenHash);
    if (!reset || reset.expires_at <= now) {
      return false;
    }
    const updated = updateStudentPassword.run(passwordHash, now, reset.student_id);
    if (updated.changes !== 1) {
      return false;
    }
    markStudentResetTokensUsed.run(now, reset.student_id);
    return true;
  })();
}

function publicProfile(student) {
  return {
    id: student.id,
    fullName: student.full_name,
    email: student.email,
    phone: student.phone,
    course: student.course,
    createdAt: student.created_at,
    updatedAt: student.updated_at
  };
}

function createToken(studentId, tokenVersion = 0) {
  return jwt.sign({ ver: tokenVersion }, jwtSecret, {
    algorithm: "HS256",
    subject: studentId,
    expiresIn: "1h"
  });
}

function createAdminToken() {
  return jwt.sign({ role: "admin" }, jwtSecret, {
    algorithm: "HS256",
    subject: adminEmail,
    expiresIn: "1h"
  });
}

function requireAuth(req, res, next) {
  const authorization = req.get("authorization") || "";
  const match = authorization.match(/^Bearer ([^\s]+)$/i);
  if (!match) {
    return res.status(401).json({ error: "Authentication required." });
  }

  try {
    const payload = jwt.verify(match[1], jwtSecret, { algorithms: ["HS256"] });
    if (typeof payload === "string" || typeof payload.sub !== "string") {
      return res.status(401).json({ error: "Invalid or expired token." });
    }
    const student = findStudentById.get(payload.sub);
    if (!student || (payload.ver || 0) !== student.token_version) {
      return res.status(401).json({ error: "Invalid or expired token." });
    }
    req.studentId = payload.sub;
    return next();
  } catch {
    return res.status(401).json({ error: "Invalid or expired token." });
  }
}

function requireAdmin(req, res, next) {
  if (!hasAdminCredentials) {
    return res.status(503).json({ error: "Admin accounts are not configured." });
  }

  const authorization = req.get("authorization") || "";
  const match = authorization.match(/^Bearer ([^\s]+)$/i);
  if (!match) {
    return res.status(401).json({ error: "Admin authentication required." });
  }

  try {
    const payload = jwt.verify(match[1], jwtSecret, { algorithms: ["HS256"] });
    // Student tokens are valid JWTs too, so require the admin role and configured account identity.
    if (typeof payload === "string" || payload.role !== "admin" || payload.sub !== adminEmail) {
      return res.status(401).json({ error: "Invalid or expired admin token." });
    }
  } catch {
    return res.status(401).json({ error: "Invalid or expired admin token." });
  }

  return next();
}

function safeOriginalFilename(filename) {
  const basename = path.posix.basename(filename.replace(/\\/g, "/"));
  const safeName = basename.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return safeName.slice(0, 180) || "certificate.pdf";
}

app.get("/api/health", (_req, res) => {
  res.json({ status: "ok" });
});

app.post("/api/auth/register", authLimiter, async (req, res, next) => {
  try {
    if (!isRecord(req.body)) {
      return res.status(400).json({ error: "A JSON object is required." });
    }

    const fullName = typeof req.body.fullName === "string" ? req.body.fullName.trim() : "";
    const email = normalizeEmail(req.body.email);
    const password = req.body.password;
    const phone = req.body.phone;
    const course = req.body.course;

    if (!validText(fullName, 2, 100)) {
      return res.status(400).json({ error: "fullName must be between 2 and 100 characters." });
    }
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: "A valid email address is required." });
    }
    if (!validText(password, 12, 72) || Buffer.byteLength(password, "utf8") > 72) {
      return res.status(400).json({ error: "password must be 12-72 characters and no more than 72 UTF-8 bytes." });
    }
    if (!validText(phone, 1, 32)) {
      return res.status(400).json({ error: "phone is required and must be 1-32 characters." });
    }
    if (!validText(course, 1, 120)) {
      return res.status(400).json({ error: "course is required and must be 1-120 characters." });
    }
    if (findStudentByEmail.get(email)) {
      return res.status(409).json({ error: "An account with that email already exists." });
    }

    const now = new Date().toISOString();
    const student = {
      id: randomUUID(),
      fullName,
      email,
      passwordHash: await bcrypt.hash(password, 12),
      phone: phone.trim(),
      course: course.trim(),
      createdAt: now,
      updatedAt: now
    };

    try {
      createStudent.run(student);
    } catch (error) {
      if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
        return res.status(409).json({ error: "An account with that email already exists." });
      }
      throw error;
    }

    return res.status(201).json({
      token: createToken(student.id),
      student: publicProfile(findStudentById.get(student.id))
    });
  } catch (error) {
    return next(error);
  }
});

app.post("/api/auth/login", authLimiter, async (req, res, next) => {
  try {
    if (!isRecord(req.body)) {
      return res.status(400).json({ error: "A JSON object is required." });
    }

    const email = normalizeEmail(req.body.email);
    const password = req.body.password;
    if (!isValidEmail(email) || typeof password !== "string" || Buffer.byteLength(password, "utf8") > 72) {
      return res.status(401).json({ error: "Email or password is incorrect." });
    }

    const student = findStudentByEmail.get(email);
    const passwordMatches = await bcrypt.compare(password, student?.password_hash || dummyPasswordHash);
    if (!student || !passwordMatches) {
      return res.status(401).json({ error: "Email or password is incorrect." });
    }

    return res.json({
      token: createToken(student.id, student.token_version),
      student: publicProfile(student)
    });
  } catch (error) {
    return next(error);
  }
});

app.post("/api/auth/password-reset/request", passwordResetRequestLimiter, async (req, res, next) => {
  try {
    if (!isRecord(req.body)) {
      return res.status(400).json({ error: "A JSON object is required." });
    }
    const email = normalizeEmail(req.body.email);
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: "A valid email address is required." });
    }
    if (!mailTransport) {
      return res.status(503).json({ error: "Password reset email delivery is not configured." });
    }

    const requestStartedAt = Date.now();
    const now = new Date();
    deleteExpiredResetTokens.run(now.toISOString());
    const student = findStudentByEmail.get(email);
    if (!student) {
      await new Promise((resolve) => setTimeout(resolve, Math.max(0, 750 - (Date.now() - requestStartedAt))));
      return res.status(202).json({
        message: "If an account exists for this email, a password reset link will be sent."
      });
    }

    const resetToken = randomBytes(32).toString("hex");
    const tokenHash = createHash("sha256").update(resetToken).digest("hex");
    const resetTokenId = randomUUID();
    const createdAt = now.toISOString();
    const expiresAt = new Date(now.getTime() + 30 * 60 * 1000).toISOString();
    database.transaction(() => {
      deleteStudentResetTokens.run(student.id);
      createPasswordResetToken.run(resetTokenId, student.id, tokenHash, expiresAt, createdAt);
    })();

    const resetUrl = `${publicBaseUrl}/reset-password.html#${resetToken}`;
    const elapsedMs = Date.now() - requestStartedAt;
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, 750 - elapsedMs)));

    res.status(202).json({
      message: "If an account exists for this email, a password reset link will be sent."
    });

    setImmediate(async () => {
      try {
        await mailTransport.sendMail({
          from: smtpFrom,
          to: student.email,
          subject: "Reset your student portal password",
          text: `A password reset was requested for your student portal account.\n\nUse this one-time link within 30 minutes:\n${resetUrl}\n\nIf you did not request this, you can ignore this email.`
        });
      } catch (error) {
        deleteResetToken.run(resetTokenId);
        console.error("Password reset email delivery failed:", error.code || error.name || "UNKNOWN");
      }
    });
  } catch (error) {
    return next(error);
  }
});

app.post("/api/auth/password-reset/confirm", passwordResetConfirmLimiter, async (req, res, next) => {
  try {
    if (
      !isRecord(req.body)
      || Object.keys(req.body).length !== 2
      || typeof req.body.token !== "string"
      || !/^[a-f0-9]{64}$/.test(req.body.token)
    ) {
      return res.status(400).json({ error: "A valid reset token and new password are required." });
    }
    const newPassword = req.body.newPassword;
    if (!validText(newPassword, 12, 72) || Buffer.byteLength(newPassword, "utf8") > 72) {
      return res.status(400).json({ error: "The new password must be 12-72 characters and no more than 72 UTF-8 bytes." });
    }

    const tokenHash = createHash("sha256").update(req.body.token).digest("hex");
    const passwordHash = await bcrypt.hash(newPassword, 12);
    const resetCompleted = consumePasswordReset(tokenHash, passwordHash, new Date().toISOString());
    if (!resetCompleted) {
      return res.status(400).json({ error: "This reset link is invalid or expired. Request a new one." });
    }
    return res.json({ message: "Your password was reset. Sign in with your new password." });
  } catch (error) {
    return next(error);
  }
});

app.post("/api/admin/auth/login", adminAuthLimiter, (req, res) => {
  if (!hasAdminCredentials) {
    return res.status(503).json({ error: "Admin accounts are not configured." });
  }
  if (!isRecord(req.body)) {
    return res.status(400).json({ error: "A JSON object is required." });
  }

  const email = normalizeEmail(req.body.email);
  const password = typeof req.body.password === "string" ? req.body.password : "";
  const suppliedPassword = Buffer.from(password);
  const expectedPassword = Buffer.from(adminPassword);
  const passwordMatches = suppliedPassword.length === expectedPassword.length
    && timingSafeEqual(suppliedPassword, expectedPassword);

  if (email !== adminEmail || !passwordMatches) {
    return res.status(401).json({ error: "Email or password is incorrect." });
  }

  return res.json({
    token: createAdminToken(),
    admin: { email: adminEmail }
  });
});

app.get("/api/admin/students", requireAdmin, (_req, res) => {
  const students = listStudents.all().map((student) => ({
    id: student.id,
    fullName: student.full_name,
    email: student.email,
    phone: student.phone,
    course: student.course,
    createdAt: student.created_at,
    certificateCount: student.certificate_count
  }));
  return res.json({ students });
});

app.get("/api/students/me", requireAuth, (req, res) => {
  const student = findStudentById.get(req.studentId);
  if (!student) {
    return res.status(401).json({ error: "Student account not found." });
  }
  return res.json({ student: publicProfile(student) });
});

app.patch("/api/students/me", requireAuth, (req, res) => {
  if (!isRecord(req.body)) {
    return res.status(400).json({ error: "A JSON object is required." });
  }

  const allowedFields = new Set(["fullName", "phone", "course"]);
  if (Object.keys(req.body).length === 0 || Object.keys(req.body).some((key) => !allowedFields.has(key))) {
    return res.status(400).json({ error: "Provide one or more supported profile fields." });
  }

  const student = findStudentById.get(req.studentId);
  if (!student) {
    return res.status(401).json({ error: "Student account not found." });
  }

  const fullName = req.body.fullName === undefined ? student.full_name : req.body.fullName;
  const phone = req.body.phone === undefined ? student.phone : req.body.phone;
  const course = req.body.course === undefined ? student.course : req.body.course;
  if (!validText(fullName, 2, 100)) {
    return res.status(400).json({ error: "fullName must be between 2 and 100 characters." });
  }
  if (!validText(phone, 1, 32)) {
    return res.status(400).json({ error: "phone is required and must be 1-32 characters." });
  }
  if (!validText(course, 1, 120)) {
    return res.status(400).json({ error: "course is required and must be 1-120 characters." });
  }

  updateStudent.run({
    id: student.id,
    fullName: fullName.trim(),
    phone: phone.trim(),
    course: course.trim(),
    updatedAt: new Date().toISOString()
  });

  return res.json({ student: publicProfile(findStudentById.get(student.id)) });
});

app.post(
  "/api/admin/students/:studentId/certificates",
  adminUploadLimiter,
  requireAdmin,
  certificateUpload.single("certificate"),
  async (req, res, next) => {
    try {
      if (!findStudent.get(req.params.studentId)) {
        return res.status(404).json({ error: "Student not found." });
      }
      if (!req.file) {
        return res.status(400).json({ error: "A PDF file is required in the 'certificate' field." });
      }
      if (req.file.mimetype !== "application/pdf" || req.file.buffer.subarray(0, 5).toString("ascii") !== "%PDF-") {
        return res.status(415).json({ error: "Only valid PDF certificates are accepted." });
      }

      const id = randomUUID();
      const filePath = path.join(certificatesPath, `${id}.pdf`);
      const originalName = safeOriginalFilename(req.file.originalname);
      const createdAt = new Date().toISOString();
      await writeFile(filePath, req.file.buffer, { flag: "wx", mode: 0o600 });

      try {
        createCertificate.run(id, req.params.studentId, originalName, createdAt);
      } catch (error) {
        // Avoid leaving an orphaned PDF if its database record could not be created.
        await unlink(filePath).catch((cleanupError) => console.error("Could not remove unregistered certificate file:", cleanupError));
        throw error;
      }

      return res.status(201).json({
        certificate: { id, fileName: originalName, uploadedAt: createdAt }
      });
    } catch (error) {
      return next(error);
    }
  }
);

app.get("/api/students/me/certificates", requireAuth, (req, res) => {
  const certificates = findStudentCertificates.all(req.studentId).map((certificate) => ({
    id: certificate.id,
    fileName: certificate.original_name,
    uploadedAt: certificate.created_at
  }));
  return res.json({ certificates });
});

app.get("/api/students/me/certificates/:certificateId/download", requireAuth, (req, res, next) => {
  // Looking up both IDs enforces ownership before the private file is sent.
  const certificate = findStudentCertificate.get(req.params.certificateId, req.studentId);
  if (!certificate) {
    return res.status(404).json({ error: "Certificate not found." });
  }

  res.set("Cache-Control", "private, no-store");
  return res.download(
    path.join(certificatesPath, `${certificate.id}.pdf`),
    certificate.original_name,
    { dotfiles: "allow" },
    (error) => {
      if (error) {
        return next(error);
      }
    }
  );
});

app.use("/api", (_req, res) => {
  res.status(404).json({ error: "API endpoint not found." });
});

app.use(express.static(path.resolve(__dirname, "../frontend")));

app.use((error, req, res, next) => {
  if (res.headersSent) {
    return next(error);
  }

  if (error instanceof multer.MulterError) {
    const status = error.code === "LIMIT_FILE_SIZE" ? 413 : 400;
    const message = error.code === "LIMIT_FILE_SIZE"
      ? "Certificate must be 10 MB or smaller."
      : error.code === "LIMIT_UNEXPECTED_FILE"
        ? "Upload one PDF in the 'certificate' field."
        : "Certificate upload could not be processed.";
    return res.status(status).json({
      error: message
    });
  }
  if (error.type === "entity.parse.failed" || (error instanceof SyntaxError && "body" in error)) {
    return res.status(400).json({ error: "Request body must contain valid JSON." });
  }
  if (error.type === "entity.too.large") {
    return res.status(413).json({ error: "Request body is too large." });
  }
  if (error.code === "ENOENT") {
    console.error("Requested file is missing:", req.method, req.path);
    return res.status(404).json({ error: "Certificate file is unavailable. Please contact the training team." });
  }
  if (Number.isInteger(error.status) && error.status >= 400 && error.status < 500) {
    return res.status(error.status).json({ error: "Invalid request." });
  }
  console.error("Unhandled request error:", req.method, req.path, error);
  return res.status(500).json({ error: "An unexpected server error occurred." });
});

app.listen(port, () => {
  console.log(`Student API listening on port ${port}`);
});
