import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import type { CallResult } from "./probes.js";
import type { ServerSnapshot, Tool } from "./types.js";

export const VERSION = "0.2.1";

export type Target = { url: string } | { command: string; args: string[] };

export type Session = { snapshot: ServerSnapshot; call: (name: string, args: Record<string, unknown>) => Promise<CallResult>; close: () => Promise<void> };

/** Connects, reads server info and the full tool list. HTTP negotiates the newest protocol and falls back;
    stdio uses the default handshake (the SDK advises against probing on spawned servers). */
export async function connect(target: Target): Promise<Session> {
  const http = "url" in target;
  const client = new Client({ name: "ax-lint", version: VERSION }, http ? { versionNegotiation: { mode: "auto" } } : undefined);
  const transport = http ? new StreamableHTTPClientTransport(new URL(target.url)) : new StdioClientTransport({ command: target.command, args: target.args, stderr: "ignore" });
  await client.connect(transport);
  const { tools } = await client.listTools();
  const info = client.getServerVersion();
  return {
    snapshot: {
      name: info?.name,
      version: info?.version,
      instructions: client.getInstructions(),
      era: client.getProtocolEra?.(),
      tools: tools as unknown as Tool[],
    },
    call: async (name, args) => (await client.callTool({ name, arguments: args })) as CallResult,
    close: async () => {
      if (transport instanceof StreamableHTTPClientTransport) await transport.terminateSession().catch(() => {});
      await client.close();
    },
  };
}
