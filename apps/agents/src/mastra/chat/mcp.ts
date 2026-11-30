import { MCPClient } from '@mastra/mcp';
import { required } from '../env';

/** Client of the Audion MCP server (read-only tools), token-protected. */
let client: MCPClient | undefined;
export const mcp = () =>
  (client ??= new MCPClient({
    id: 'audion-mcp',
    servers: {
      audion: {
        url: new URL(required('MCP_URL')),
        requestInit: { headers: { Authorization: `Bearer ${required('MCP_TOKEN')}` } },
      },
    },
    timeout: 20_000,
  }));

/** Tools grouped by server, with their raw names (search_ads, share_of_voice…). */
export const chatToolsets = () => mcp().listToolsets();
