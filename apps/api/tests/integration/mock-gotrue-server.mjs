import crypto from "node:crypto";
import http from "node:http";
import { assertDisposableIntegrationTarget } from "./db-safety.mjs";

const DEFAULT_ANON_KEY = "aka-lozi-test-anon-key";
const DEFAULT_JWT_SECRET = "aka-lozi-isolated-integration-jwt-secret-only";

function base64UrlEncode(input) {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function base64UrlDecode(input) {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + "=".repeat(padLen), "base64").toString("utf8");
}

export function signTestJwt(payload, secret = DEFAULT_JWT_SECRET) {
  const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = base64UrlEncode(JSON.stringify(payload));
  const signature = base64UrlEncode(
    crypto.createHmac("sha256", secret).update(`${header}.${body}`).digest(),
  );
  return `${header}.${body}.${signature}`;
}

export function verifyTestJwt(token, secret = DEFAULT_JWT_SECRET) {
  const parts = token.split(".");
  if (parts.length !== 3) {
    return null;
  }
  const [header, body, sig] = parts;
  const expected = base64UrlEncode(
    crypto.createHmac("sha256", secret).update(`${header}.${body}`).digest(),
  );
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expected);
  if (
    sigBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(sigBuf, expectedBuf)
  ) {
    return null;
  }
  try {
    const parsed = JSON.parse(base64UrlDecode(body));
    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof parsed.exp !== "number" || parsed.exp <= nowSec) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw) return {};
  return JSON.parse(raw);
}

function sendJson(res, status, payload) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(payload));
}

/**
 * Isolated GoTrue-compatible HTTP server for local integration tests ONLY.
 * Inserts/reads `auth.users` in the validated disposable PostgreSQL container.
 */
export async function startMockGoTrueServer({
  sql,
  databaseUrl,
  confirmationToken,
  anonKey = DEFAULT_ANON_KEY,
  jwtSecret = DEFAULT_JWT_SECRET,
  port = 0,
}) {
  assertDisposableIntegrationTarget(databaseUrl, confirmationToken);

  const usersByEmail = new Map();
  const usersById = new Map();
  const refreshTokens = new Map(); // token -> { userId, familyId, used, revoked }
  const revokedJtis = new Set();

  function issueSession(user, familyId = crypto.randomUUID(), expiresIn = 3600) {
    const nowSec = Math.floor(Date.now() / 1000);
    const jti = crypto.randomUUID();
    const accessToken = signTestJwt(
      {
        sub: user.id,
        email: user.email,
        role: "authenticated",
        jti,
        familyId,
        iat: nowSec,
        exp: nowSec + expiresIn,
      },
      jwtSecret,
    );
    const refreshToken = `rt_${crypto.randomUUID().replace(/-/g, "")}`;
    refreshTokens.set(refreshToken, {
      userId: user.id,
      familyId,
      jti,
      used: false,
      revoked: false,
    });
    return {
      access_token: accessToken,
      refresh_token: refreshToken,
      expires_in: expiresIn,
      token_type: "bearer",
      user: {
        id: user.id,
        email: user.email,
        phone: user.phone ?? undefined,
        user_metadata: user.user_metadata,
      },
    };
  }

  function revokeFamily(familyId) {
    for (const entry of refreshTokens.values()) {
      if (entry.familyId === familyId) {
        entry.revoked = true;
        revokedJtis.add(entry.jti);
      }
    }
  }

  const server = http.createServer(async (req, res) => {
    try {
      const reqApiKey = req.headers["apikey"];
      if (reqApiKey !== anonKey) {
        return sendJson(res, 401, { msg: "Invalid API key" });
      }

      const url = new URL(req.url || "/", "http://127.0.0.1");
      const pathname = url.pathname;

      if (req.method === "POST" && pathname === "/auth/v1/signup") {
        const body = await readJsonBody(req);
        const email = String(body.email || "").trim().toLowerCase();
        const password = String(body.password || "");
        if (!email || password.length < 8) {
          return sendJson(res, 400, {
            msg: "Signup requires valid email and password",
          });
        }
        if (usersByEmail.has(email)) {
          return sendJson(res, 422, { msg: "User already registered" });
        }

        const userId = crypto.randomUUID();
        const user = {
          id: userId,
          email,
          password,
          phone: body.data?.phone ?? null,
          user_metadata: {
            full_name: body.data?.full_name ?? email.split("@")[0],
            phone: body.data?.phone ?? null,
          },
        };

        await sql`
          INSERT INTO auth.users (id, email)
          VALUES (${userId}, ${email})
        `;

        usersByEmail.set(email, user);
        usersById.set(userId, user);
        const session = issueSession(user);

        return sendJson(res, 200, {
          user: session.user,
          session,
        });
      }

      if (req.method === "POST" && pathname === "/auth/v1/token") {
        const grantType = url.searchParams.get("grant_type");
        const body = await readJsonBody(req);

        if (grantType === "password") {
          const email = String(body.email || "").trim().toLowerCase();
          const password = String(body.password || "");
          const user = usersByEmail.get(email);
          if (!user || user.password !== password) {
            return sendJson(res, 400, {
              error: "invalid_grant",
              error_description: "Invalid login credentials",
            });
          }
          return sendJson(res, 200, issueSession(user));
        }

        if (grantType === "refresh_token") {
          const token = String(body.refresh_token || "");
          const record = refreshTokens.get(token);
          if (!record) {
            return sendJson(res, 400, {
              error: "invalid_grant",
              error_description: "Invalid Refresh Token: Refresh Token Not Found",
            });
          }
          if (record.used || record.revoked) {
            // Reuse of rotated/revoked refresh token invalidates the whole family.
            revokeFamily(record.familyId);
            return sendJson(res, 401, {
              error: "invalid_grant",
              error_description: "Invalid Refresh Token: Already Used or Revoked",
            });
          }

          record.used = true;
          revokedJtis.add(record.jti);
          const user = usersById.get(record.userId);
          if (!user) {
            return sendJson(res, 401, {
              error: "invalid_grant",
              error_description: "User not found",
            });
          }
          return sendJson(res, 200, issueSession(user, record.familyId));
        }

        return sendJson(res, 400, { msg: "Unsupported grant_type" });
      }

      if (req.method === "GET" && pathname === "/auth/v1/user") {
        const authHeader = req.headers["authorization"] || "";
        const match = /^Bearer\s+(\S+)$/i.exec(authHeader);
        if (!match) {
          return sendJson(res, 401, { msg: "Missing bearer token" });
        }
        const claims = verifyTestJwt(match[1], jwtSecret);
        if (!claims || revokedJtis.has(claims.jti)) {
          return sendJson(res, 401, { msg: "Invalid or expired token" });
        }
        const user = usersById.get(claims.sub);
        if (!user) {
          return sendJson(res, 401, { msg: "User not found" });
        }
        return sendJson(res, 200, {
          id: user.id,
          email: user.email,
          phone: user.phone ?? undefined,
          user_metadata: user.user_metadata,
        });
      }

      if (req.method === "POST" && pathname === "/auth/v1/logout") {
        const authHeader = req.headers["authorization"] || "";
        const match = /^Bearer\s+(\S+)$/i.exec(authHeader);
        if (!match) {
          return sendJson(res, 401, { msg: "Missing bearer token" });
        }
        const claims = verifyTestJwt(match[1], jwtSecret);
        if (!claims || revokedJtis.has(claims.jti)) {
          return sendJson(res, 401, { msg: "Invalid or expired token" });
        }
        revokedJtis.add(claims.jti);
        if (claims.familyId) {
          revokeFamily(claims.familyId);
        }
        return sendJson(res, 200, {});
      }

      return sendJson(res, 404, { msg: "Not found" });
    } catch (err) {
      return sendJson(res, 500, {
        msg: err instanceof Error ? err.message : "Mock GoTrue error",
      });
    }
  });

  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    baseUrl,
    anonKey,
    jwtSecret,
    createExpiredToken(userId, email) {
      const nowSec = Math.floor(Date.now() / 1000);
      return signTestJwt(
        {
          sub: userId,
          email,
          role: "authenticated",
          jti: crypto.randomUUID(),
          iat: nowSec - 7200,
          exp: nowSec - 60,
        },
        jwtSecret,
      );
    },
    async close() {
      await new Promise((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
    },
  };
}
