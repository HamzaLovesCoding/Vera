/**
 * Jest: checks the app's own code against a running local backend. NOT part of `npm test`.
 * Start the backend first (see README.md, "Check the app against the backend"), then run
 * `npm run test:integration`.
 */
module.exports = {
  preset: 'jest-expo',
  testMatch: ['<rootDir>/integration/**/*.int.test.ts'],
  moduleNameMapper: {
    '^react-native-libsodium$': '<rootDir>/test/libsodiumShim.ts',
  },
  testEnvironment: '<rootDir>/integration/environment.js',
  testTimeout: 120000,
};
