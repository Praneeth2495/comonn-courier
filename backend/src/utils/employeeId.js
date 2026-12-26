const { nextForeverSequence } = require('./sequenceCounter');

/**
 * Generates E<seq> e.g. E1, E2, E3... — a permanent, never-resetting
 * sequence (unlike invoice/order numbers, which reset every year), since an
 * employee's ID shouldn't restart from 1 just because they joined in a new
 * calendar year.
 */
async function generateEmployeeId(client) {
  const seq = await nextForeverSequence('employee', client);
  return `E${seq}`;
}

module.exports = { generateEmployeeId };
