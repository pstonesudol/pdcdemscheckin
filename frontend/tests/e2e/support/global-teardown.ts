import { removeTempDatabase } from "./temp-database";

export default async function globalTeardown(): Promise<void> {
  await removeTempDatabase();
}
