import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import manifest from '../package.json' with { type: 'json' };
import { boundedContract } from './bounded-contract.js';
import { createMemoryOperations } from './operations.js';

export function createMemoryServer(context) {
  const call = createMemoryOperations(context);
  const server = new McpServer({ name: 'nmnm-mcp', version: manifest.version }, {
    instructions: boundedContract.instructions,
  });
  for (const [name, inputSchema] of Object.entries(boundedContract.schemas)) {
    const annotations = {
      readOnlyHint: name === 'recall_memory' || name === 'retrieve_memory' || name === 'memory_context',
      destructiveHint: name === 'retain_memory' || name === 'remove_memory',
      openWorldHint: false,
    };
    server.registerTool(name, { description: boundedContract.descriptions[name], inputSchema, annotations },
      args => call(name, args));
  }
  // Return bounded tool errors consistently across protocol versions.
  server.server.setRequestHandler('tools/call', async request => {
    const { name, arguments: args = {} } = request.params;
    return call(name, args);
  });
  return server;
}

export function runStdio(bind) {
  try {
    const context = bind();
    const handle = serveStdio(() => createMemoryServer(context), {
      onerror: () => process.stderr.write('Nanomneme MCP transport error\n'),
    });
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
      void handle.close().catch(() => { process.exitCode = 1; });
    });
  } catch (error) {
    const reason = error instanceof TypeError ? ': ' + error.message : '';
    process.stderr.write('Nanomneme MCP startup failed' + reason + '\n');
    process.exitCode = 1;
  }
}
