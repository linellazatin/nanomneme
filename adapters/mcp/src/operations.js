import { boundedContract } from './bounded-contract.js';
import { readMemoryContext } from './context.js';
import { getMemoryLogger } from './logslines.js';
import { runMemory } from './store.js';

export function createMemoryOperations(context) {
  const logger = getMemoryLogger(context);
  return (name, args = {}) => {
    const operation = name.replace(/_memory$/, '');
    try {
      const request = boundedContract.prepare(name, args, operation, context.source);
      if (name === 'memory_context') return boundedContract.response(readMemoryContext(context));
      const input = operation === 'remove' ? { id: request.input.id, mode: 'soft' } : request.input;
      const readOnly = operation === 'recall' || operation === 'retrieve';
      const result = logger.run({ operation, session_id: context.session_id ?? null }, () => {
        const record = runMemory({ ...context, ...request, operation, input, readOnly });
        if (operation === 'retain' && record === null) throw new RangeError('Patch target does not exist');
        return record;
      });
      return boundedContract.response(boundedContract.projectResult(operation, result, request));
    } catch (error) {
      return boundedContract.error(error);
    }
  };
}
