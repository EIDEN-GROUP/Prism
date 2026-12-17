import { parseDbUrl } from "@/lib/db/url";

// The tests insert and delete rows, so they must never reach the live database.
const url = process.env.DATABASE_URL;
if (url && !["localhost", "127.0.0.1"].includes(parseDbUrl(url).host)) throw new Error("Tests only run against a local DATABASE_URL.");
