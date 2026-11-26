/**
 * jest-expo replaces `fetch` with Expo's native fetch, which has no native side in Node. The
 * integration test needs real HTTP to reach the local backend, so this environment hands it
 * Node's own fetch as `globalThis.__nodeFetch` (the app code still gets it through
 * createApi({ fetchImpl })).
 */
const ReactNativeEnvironment = require('jest-expo/src/preset/nativeEnvironment');

class IntegrationEnvironment extends ReactNativeEnvironment {
  constructor(config, context) {
    super(config, context);
    this.global.__nodeFetch = globalThis.fetch.bind(globalThis);
  }
}

module.exports = IntegrationEnvironment;
