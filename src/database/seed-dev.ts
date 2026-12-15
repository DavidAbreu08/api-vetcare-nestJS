// Must stay the first import: forces process.env.TZ = "UTC" before anything creates dates or loads TypeORM.
import "../force-utc";
import dataSource from "./data-source";
import { runDevSeed } from "./dev-seed";

runDevSeed(dataSource, process.env, line => console.log(line)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Development seed failed.");
  process.exitCode = 1;
});
