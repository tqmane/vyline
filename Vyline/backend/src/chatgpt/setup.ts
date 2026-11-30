import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { accountId } from "./catalog.js";
import { createToken, revokeToken } from "../storage/apiTokenStore.js";
import { listSavedSessions } from "../storage/tokenStore.js";
import { writeTextAtomic } from "../storage/safeFile.js";

const { values } = parseArgs({
  args: process.argv.slice(2),
  options: {
    accounts: { type: "string" },
    "server-admin": { type: "boolean", default: false },
    revoke: { type: "boolean", default: false },
  },
});
const dataDir = process.env.VYLINE_DATA_DIR;
if (!dataDir) throw new Error("Set VYLINE_DATA_DIR to the existing server data directory");
const directory = join(dataDir, "chatgpt");
const authPath = join(directory, "authorization");
async function optionalText(path: string) {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
if (values.revoke) {
  const authorization = await readFile(authPath, "utf8");
  await revokeToken(authorization.replace(/^Bearer /, "").trim());
  console.log("Plugin token revoked. Restart Vyline to reload tokens.");
} else {
  const saved = await listSavedSessions();
  if (!values.accounts) {
    console.log(
      JSON.stringify(
        { accounts: saved.map(({ accountId, displayName }) => ({ accountId, displayName })) },
        null,
        2,
      ),
    );
    console.log("Usage: --accounts account-a,account-b [--server-admin]");
    process.exit(1);
  }
  const accounts = [...new Set(values.accounts.split(",").map((a) => accountId.parse(a.trim())))];
  if (accounts.length > 32) throw new Error("At most 32 accounts per grant");
  if (accounts.some((a) => !saved.some((s) => s.accountId === a)))
    throw new Error("Select existing saved account IDs");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  // Save the previous bearer for revocation only after the replacement is persisted.
  const previous = await optionalText(authPath);
  const token = await createToken(
    "ChatGPT plugin",
    accounts,
    values["server-admin"] ? ["read", "write", "admin"] : ["read", "write"],
  );
  try {
    await writeTextAtomic(authPath, `Bearer ${token.token}`);
  } catch (error) {
    await revokeToken(token.token!);
    throw error;
  }
  if (previous) await revokeToken(previous.replace(/^Bearer /, "").trim());
  console.log(
    JSON.stringify({
      accountIds: accounts,
      scopes: token.scopes,
      authorizationPath: authPath,
      restartRequired: true,
    }),
  );
}
