import { userRoles, type UserRole } from "@krikbuzz/contracts";
import { openDatabase } from "@krikbuzz/db";

function isRole(value: string | undefined): value is UserRole {
  return userRoles.some((role) => role === value);
}

const [role, email] = process.argv.slice(2);
if (!isRole(role) || !email?.trim()) throw new Error("Usage: pnpm auth:role <fan|admin> <email>");

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required");

const db = openDatabase(databaseUrl);
try {
  const applied = await db.auth.setRole(email.trim().toLowerCase(), role);
  if (!applied) throw new Error("Account not found");
  console.log(`Account role is ${applied}.`);
} finally {
  await db.close();
}
