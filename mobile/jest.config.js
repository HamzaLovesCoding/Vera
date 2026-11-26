/** Jest: unit tests for the pure logic (no network, no devices). Run with `npm test`. */
module.exports = {
  preset: 'jest-expo',
  testMatch: ['<rootDir>/__tests__/**/*.test.ts?(x)'],
  setupFiles: ['<rootDir>/test/setup.ts'],
  moduleNameMapper: {
    // The JSI build needs a phone; in Node the same libsodium functions come from libsodium-wrappers-sumo.
    '^react-native-libsodium$': '<rootDir>/test/libsodiumShim.ts',
  },
};
