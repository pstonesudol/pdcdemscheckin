import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const ENV_VAR = "E2E_TEMP_DB_PATH";

export function createTempDatabasePath(): string {
  const file = path.join(os.tmpdir(), `pdcdemscheckin-e2e-${process.pid}-${Date.now()}.sqlite3`);
  process.env[ENV_VAR] = file;
  return file;
}

export async function removeTempDatabase(): Promise<void> {
  const file = process.env[ENV_VAR];
  if (!file) return;
  await rm(file, { force: true });
}
