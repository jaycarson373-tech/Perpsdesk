import { writeFileSync } from "node:fs";
import { allPoints, toCsv } from "../points/points.js";

// Usage: npm run points:export -- points.csv   (import into Google Sheets / Excel)
const out = process.argv[2] ?? "points.csv";
writeFileSync(out, toCsv(allPoints()));
console.log(`Wrote ${out}`);
