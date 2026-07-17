function assert(value: unknown, message?: string): asserts value {
  if (!value) {
    throw new Error(message ?? 'Assertion failed');
  }
}

assert.ok = assert;
assert.strictEqual = function strictEqual<T>(actual: T, expected: T, message?: string) {
  if (actual !== expected) {
    throw new Error(message ?? `Expected ${expected}, got ${actual}`);
  }
};
assert.notStrictEqual = function notStrictEqual<T>(actual: T, expected: T, message?: string) {
  if (actual === expected) {
    throw new Error(message ?? `Expected not ${expected}, got ${actual}`);
  }
};
assert.deepEqual = function deepEqual(actual: unknown, expected: unknown, message?: string) {
  const s = JSON.stringify;
  if (s(actual) !== s(expected)) {
    throw new Error(message ?? `Expected ${s(expected)}, got ${s(actual)}`);
  }
};
assert.equal = assert.strictEqual;

export default assert;
export { assert };
