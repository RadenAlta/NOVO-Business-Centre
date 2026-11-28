import { app } from "./app.js";
import { prisma } from "./db.js";
import { env } from "./env.js";

const host = env.NODE_ENV === "test" ? "127.0.0.1" : "0.0.0.0";
const server = app.listen(env.PORT, host, () => {
  console.log(`NOVO API listening on http://localhost:${env.PORT}`);
});

async function stop(signal: string): Promise<void> {
  console.log(`${signal} received; closing NOVO API.`);
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
}

process.on("SIGINT", () => void stop("SIGINT"));
process.on("SIGTERM", () => void stop("SIGTERM"));
