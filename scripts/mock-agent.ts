/**
 * `pnpm mock-agent <preset>`: attach mock agents to the running `pnpm dev` server, drive them into
 * a known state, and print their URLs. Flags after `--` go to every mock agent the preset starts
 * (see `tests/mock-agent/mock-agent.ts`). `pnpm mock-agent clean` stops them and deletes their sessions.
 */
import { parseArgs } from "node:util";
import { cleanMockAgents, presets } from "../tests/mock-agent/presets.ts";

const split = process.argv.indexOf("--", 2);
const agentArgs = split === -1 ? [] : process.argv.slice(split + 1);
const { values, positionals } = parseArgs({
  args: process.argv.slice(2, split === -1 ? undefined : split),
  allowPositionals: true,
  options: {
    help: { type: "boolean", default: false },
    turns: { type: "string" },
    "config-dir": { type: "string" },
  },
});
const name = positionals[0];
const configDir = values["config-dir"];

function usage(): void {
  const width = Math.max(...Object.keys(presets).map((n) => n.length), "clean".length);
  console.log(
    "Usage: pnpm mock-agent <preset> [--turns N] [--config-dir DIR] [-- <mock agent flags>]\n",
  );
  for (const [presetName, p] of Object.entries(presets)) {
    console.log(`  ${presetName.padEnd(width)}  ${p.description}`);
  }
  console.log(`  ${"clean".padEnd(width)}  Stop the mock agents and delete their sessions`);
  console.log(
    "\nFlags after -- go to every mock agent the preset starts; list them with:\n" +
      "  node tests/mock-agent/mock-agent.ts --help",
  );
}

if (values.help) {
  usage();
} else if (name === "clean") {
  const count = await cleanMockAgents(configDir);
  console.log(`Stopped and deleted ${count} mock session${count === 1 ? "" : "s"}.`);
} else if (name && presets[name]) {
  const sessions = await presets[name].run({
    configDir,
    agentArgs,
    turns: values.turns ? Number.parseInt(values.turns, 10) : undefined,
  });
  for (const s of sessions) console.log(`${s.url}  ${s.note}`);
  console.log("\nStop them with: pnpm mock-agent clean");
  process.exit(0);
} else {
  usage();
  process.exitCode = name ? 1 : 0;
}
