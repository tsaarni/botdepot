/** The command that runs this build's CLI without installing it. */
import packageJson from "../../package.json" with { type: "json" };

/** Version of this BotDepot build. */
export const packageVersion = packageJson.version;

/** Project repository URL. */
export const projectUrl = packageJson.homepage.replace(/#.*$/, "");

/**
 * `npx botdepot@<version>` for the version the server runs, so `attach` speaks the same protocol.
 * The first run of a version asks before downloading it.
 */
export const cliCommand = `npx botdepot@${packageVersion}`;
