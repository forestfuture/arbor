// Where Prisma 7's command finds the schema it generates the client from.
import { defineConfig } from "prisma/config";

export default defineConfig({ schema: "prisma/schema.prisma" });
