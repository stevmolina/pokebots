// Prints the versions of the data formats that this build writes, such as "70-1": openbot.db and the
// shared tables. The server image has it as the label `run.pokebots.state-schema`. A host compares the
// labels of two images: with the same value, an update changes no database, so the older image can open
// the data again and the update needs no copy of it (docs/docker.md#updates-from-the-app-on-a-vps-pokebots).
import { AGENT_DATABASE_SCHEMA_VERSION } from "../src/backend/agent-data/agent-database-protocol";
import { LATEST_SCHEMA_VERSION } from "../src/backend/pokebots-database-schema";

process.stdout.write(`${LATEST_SCHEMA_VERSION}-${AGENT_DATABASE_SCHEMA_VERSION}\n`);
