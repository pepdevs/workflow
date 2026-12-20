import { fileURLToPath } from "node:url";
process.env.WORKFLOW_CONFIG_DIR = fileURLToPath(new URL("../test/config/", import.meta.url));
process.env.WORKFLOW_ARCHIVE = fileURLToPath(new URL("../test/archive/", import.meta.url));
