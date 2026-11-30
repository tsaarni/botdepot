/** Discovery file (`server.json`) written by the local server and read by the CLI. */

export interface ServerConfig {
  url: string;
  token: string;
  /** The certificate's SHA-256 fingerprint when `url` is HTTPS; the CLI pins it. */
  fingerprint?: string;
  pid: number;
}
