'use strict';

function liveExecutionEnabled(config, env = process.env) {
  const environmentEnabled = /^(1|true|yes)$/i.test(env.DOPAMINE_ALLOW_LIVE || '');
  return config?.execution?.allowLive === true && environmentEnabled;
}

function requireLiveExecution(config, env = process.env, message = 'Live execution is locked.') {
  if (!liveExecutionEnabled(config, env)) throw new Error(message);
  return true;
}

module.exports = { liveExecutionEnabled, requireLiveExecution };
