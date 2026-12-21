import express from "express";
import morgan from "morgan";
import { randomUUID } from "crypto";
import { errorMiddleware } from "./middleware/errors.js";
import { auditMiddleware } from "./middleware/audit.js";
import merchantsRouter from "./routes/merchants.js";
import paymentsRouter from "./routes/payments.js";

export function buildCorsOptions(env = process.env) {
  const nodeEnv = env.NODE_ENV || "development";
  const isProduction = nodeEnv === "production";

  if (!isProduction) {
    // Development: allow all origins.
    return {
      origin: true,
      credentials: true,
    };
  }

  // Production: restrict to configured origins.
  const allowed = (env.CORS_ORIGINS || "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
  return {
    origin: allowed.length > 0 ? allowed : false,
    credentials: true,
  };
}

// Redact sensitive values from a URL string (e.g. token query parameters).
function redactUrl(url) {
  if (!url) return url;
  try {
    const parsed = new URL(url, "http://localhost");
    let changed = false;
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (/token|secret|key|password|auth/i.test(key)) {
        parsed.searchParams.set(key, "[REDACTED]");
        changed = true;
      }
    }
    if (!changed) return url;
    return parsed.pathname + parsed.search;
  } catch {
    return url;
  }
}

// Custom morgan token that redacts sensitive query parameters from the URL.
morgan.token("redacted-url", (req) => redactUrl(req.originalUrl || req.url));

// Custom morgan token that masks the Authorization header value.
morgan.token("redacted-auth", (req) => {
  const auth = req.headers && req.headers.authorization;
  if (!auth) return "-";
  return "[REDACTED]";
});

// Build a morgan format string that never logs raw auth headers or tokens.
function buildLogFormat(env = process.env) {
  const nodeEnv = env.NODE_ENV || "development";
  const base = nodeEnv === "production" ? "combined" : "dev";
  // Replace the default URL token with the redacted variant and append a
  // masked authorization field so raw credentials are never emitted.
  return base.replace(":url", ":redacted-url") + " auth=:redacted-auth";
}

export function createAccessLogger(env = process.env) {
  return morgan(buildLogFormat(env), {
    stream: process.stdout,
  });
}

const app = express();

// Access logging must be registered early so all requests are captured.
app.use(createAccessLogger());

// Attach a request ID to every request for inclusion in error responses.
app.use((req, res, next) => {
  req.id = req.headers["x-request-id"] || randomUUID();
  res.setHeader("x-request-id", req.id);
  next();
});

app.use(express.json());

app.use(auditMiddleware);

app.use("/merchants", merchantsRouter);
app.use("/payments", paymentsRouter);

// 404 handler for unmatched routes, using the standard error format.
app.use((req, res, next) => {
  const err = new Error("Not Found");
  err.status = 404;
  err.code = "NOT_FOUND";
  next(err);
});

// Shared error middleware must be registered last, after all routes.
app.use(errorMiddleware);

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Pulsar API running on port ${PORT}`));

export default app;