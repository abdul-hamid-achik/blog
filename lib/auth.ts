import { cookies } from "next/headers";
import { env } from "@/env.mjs";
import { db } from "@/lib/db";
import { users, verificationTokens, chatMessages } from "@/db/schema";
import { eq, and, gt, count, desc } from "drizzle-orm";
import { FREE_MESSAGE_LIMIT } from "./constants";

const MAX_HISTORY_MESSAGES = 20;
const MAX_HISTORY_MESSAGE_CHARS = 4000;
const MAX_HISTORY_TOTAL_CHARS = 16000;

export interface StoredChatMessage {
  role: "user" | "assistant" | "system";
  content: string;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

const AUTH_COOKIE_NAME = "chat-auth";
const AUTH_COOKIE_MAX_AGE = 30 * 24 * 60 * 60; // 30 days

interface AuthenticatedUser {
  id: string;
  email: string;
  isAuthenticated: true;
}

interface UnauthenticatedUser {
  isAuthenticated: false;
}

export type User = AuthenticatedUser | UnauthenticatedUser;

const DEFAULT_SITE_OWNER_EMAIL = "abdulachik@icloud.com";

export function getSiteOwnerEmail() {
  return env.SITE_OWNER_EMAIL ?? DEFAULT_SITE_OWNER_EMAIL;
}

export function isSiteOwner(user: User): user is AuthenticatedUser {
  const ownerEmail = getSiteOwnerEmail();
  return (
    user.isAuthenticated &&
    user.email.trim().toLocaleLowerCase() === ownerEmail.toLocaleLowerCase()
  );
}

export async function getAuthenticatedUser(): Promise<User> {
  try {
    const cookieStore = await cookies();
    const authToken = cookieStore.get(AUTH_COOKIE_NAME)?.value;

    if (!authToken) {
      return { isAuthenticated: false };
    }

    // Verify the token exists and is valid
    const user = await db
      .select()
      .from(users)
      .where(eq(users.id, authToken))
      .limit(1);

    if (user.length === 0 || user[0].blocked) {
      return { isAuthenticated: false };
    }

    return {
      id: user[0].id,
      email: user[0].email,
      isAuthenticated: true,
    };
  } catch (error) {
    console.error("Error getting authenticated user:", error);
    return { isAuthenticated: false };
  }
}

export async function createUser(email: string): Promise<string> {
  const normalizedEmail = normalizeEmail(email);

  try {
    // Check if user already exists
    const existingUser = await db
      .select()
      .from(users)
      .where(eq(users.email, normalizedEmail))
      .limit(1);

    if (existingUser.length > 0) {
      return existingUser[0].id;
    }
  } catch (error) {
    console.error("Error creating user:", error);
    throw new Error("Failed to create user");
  }

  try {
    // Create new user
    const newUser = await db
      .insert(users)
      .values({
        email: normalizedEmail,
        emailVerified: new Date(),
      })
      .returning({ id: users.id });

    if (!newUser[0]?.id) {
      throw new Error("User insert returned no row");
    }

    return newUser[0].id;
  } catch (error) {
    // Handle a concurrent magic-link verification that created the user first.
    try {
      const existingUser = await db
        .select()
        .from(users)
        .where(eq(users.email, normalizedEmail))
        .limit(1);

      if (existingUser[0]?.id) {
        return existingUser[0].id;
      }
    } catch {
      // Fall through to the original error.
    }

    console.error("Error creating user:", error);
    throw new Error("Failed to create user");
  }
}

export async function createVerificationToken(email: string): Promise<string> {
  try {
    const token = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour from now

    await db.insert(verificationTokens).values({
      token,
      email: normalizeEmail(email),
      expiresAt,
    });

    return token;
  } catch (error) {
    console.error("Error creating verification token:", error);
    throw new Error("Failed to create verification token");
  }
}

export async function verifyToken(token: string): Promise<string | null> {
  try {
    const now = new Date();

    // Atomic check-and-mark: UPDATE ... WHERE used = false RETURNING email
    // This prevents TOCTOU race conditions where the same token could be used twice
    const result = await db
      .update(verificationTokens)
      .set({ used: true })
      .where(
        and(
          eq(verificationTokens.token, token),
          eq(verificationTokens.used, false),
          gt(verificationTokens.expiresAt, now),
        ),
      )
      .returning({ email: verificationTokens.email });

    if (result.length === 0) {
      return null;
    }

    return result[0].email;
  } catch (error) {
    console.error("Error verifying token:", error);
    return null;
  }
}

export async function setAuthCookie(userId: string): Promise<void> {
  try {
    const cookieStore = await cookies();
    cookieStore.set(AUTH_COOKIE_NAME, userId, {
      maxAge: AUTH_COOKIE_MAX_AGE,
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
    });
  } catch (error) {
    console.error("Error setting auth cookie:", error);
    throw new Error("Failed to set authentication cookie");
  }
}

export async function getChatHistory(
  sessionId: string,
  limit: number = MAX_HISTORY_MESSAGES,
): Promise<StoredChatMessage[]> {
  try {
    const safeLimit = Math.min(
      Math.max(Math.trunc(limit), 1),
      MAX_HISTORY_MESSAGES,
    );
    const rows = await db
      .select({ role: chatMessages.role, content: chatMessages.content })
      .from(chatMessages)
      .where(eq(chatMessages.sessionId, sessionId))
      .orderBy(desc(chatMessages.createdAt))
      .limit(safeLimit);

    const history: StoredChatMessage[] = [];
    let totalChars = 0;

    for (const row of rows) {
      if (
        row.role !== "user" &&
        row.role !== "assistant" &&
        row.role !== "system"
      ) {
        continue;
      }

      const content =
        typeof row.content === "string"
          ? row.content.slice(0, MAX_HISTORY_MESSAGE_CHARS)
          : "";

      if (!content || totalChars + content.length > MAX_HISTORY_TOTAL_CHARS) {
        continue;
      }

      totalChars += content.length;
      history.push({ role: row.role, content });
    }

    return history.reverse();
  } catch (error) {
    console.error("Error loading chat history:", error);
    return [];
  }
}

export async function getMessageCount(sessionId: string): Promise<number> {
  try {
    const result = await db
      .select({ count: count() })
      .from(chatMessages)
      .where(
        and(
          eq(chatMessages.sessionId, sessionId),
          eq(chatMessages.role, "user"),
        ),
      );

    return result[0]?.count || 0;
  } catch (error) {
    console.error("Error getting message count:", error);
    // Return the limit on error to prevent free message bypass when DB is unavailable
    return FREE_MESSAGE_LIMIT;
  }
}
