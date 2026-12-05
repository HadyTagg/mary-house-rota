// One-time data release for the Mary House production web service.
import {database} from "../db.mjs";
import {importDemo} from "./demo-payroll.mjs";

if (process.env.RAILWAY_ENVIRONMENT_ID === "f83d9ab8-3219-4f76-99ca-204521fd72ba" &&
    process.env.RAILWAY_PROJECT_ID === "e4eae82c-8d29-4df4-b568-b802243881db") {
  if (!process.env.DATABASE_URL) throw Error("Missing Railway PostgreSQL connection.");
  const db=await database();
  try {
    console.log("December payroll example",await importDemo(db));
  } finally {
    await db.close();
  }
}
