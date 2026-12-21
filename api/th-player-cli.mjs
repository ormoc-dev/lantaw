import { handleThPlayer } from "./thPlayerClean.mjs";

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const raw = Buffer.concat(chunks).toString("utf8");
const input = raw ? JSON.parse(raw) : {};
const result = await handleThPlayer(input);
process.stdout.write(JSON.stringify(result));
