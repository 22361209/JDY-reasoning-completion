import {createA105SensitiveUiHelper} from './helpers/agent-ui-login.mjs';

// One provider owns all four ordered sensitive submissions. It returns only
// public observations; credential bytes never leave the helper below.
export function createA105Operator(options) {
  return createA105SensitiveUiHelper(options);
}
