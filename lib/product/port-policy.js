'use strict';

const PORT_SURFACES = Object.freeze(['desktop', 'appStore']);
const PORT_MODES = Object.freeze(['development', 'production']);

function assertPortRange(value, label) {
  if (!Array.isArray(value) || value.length !== 2) {
    throw new Error(`${label} must be a [start, end] port range.`);
  }
  const [start, end] = value;
  if (!Number.isInteger(start) || !Number.isInteger(end)
    || start < 1024 || end > 65535 || start > end) {
    throw new Error(`${label} must contain ordered ports from 1024 to 65535.`);
  }
  return Object.freeze([start, end]);
}

function validateProductPortPolicy(profile, source = 'product profile') {
  const policy = profile?.loopbackPorts;
  if (!policy || typeof policy !== 'object' || Array.isArray(policy)) {
    throw new Error(`${source}.loopbackPorts must be an object.`);
  }
  const normalized = {};
  for (const surface of PORT_SURFACES) {
    const modes = policy[surface];
    if (!modes || typeof modes !== 'object' || Array.isArray(modes)) {
      throw new Error(`${source}.loopbackPorts.${surface} must be an object.`);
    }
    normalized[surface] = {};
    for (const mode of PORT_MODES) {
      normalized[surface][mode] = assertPortRange(
        modes[mode],
        `${source}.loopbackPorts.${surface}.${mode}`,
      );
    }
    Object.freeze(normalized[surface]);
  }
  return Object.freeze(normalized);
}

function productPortRange(profile, surface, mode) {
  if (!PORT_SURFACES.includes(surface)) throw new Error(`Unsupported port surface: ${surface}`);
  if (!PORT_MODES.includes(mode)) throw new Error(`Unsupported port mode: ${mode}`);
  return validateProductPortPolicy(profile)[surface][mode];
}

function assertDisjointProductPortPolicies(profiles) {
  const ranges = [];
  for (const profile of profiles) {
    const policy = validateProductPortPolicy(profile, `${profile?.id || 'unknown'} product profile`);
    for (const surface of PORT_SURFACES) {
      for (const mode of PORT_MODES) {
        const [start, end] = policy[surface][mode];
        for (const previous of ranges) {
          if (start <= previous.end && end >= previous.start) {
            throw new Error(
              `${profile.id} ${surface} ${mode} ports overlap ${previous.label}.`,
            );
          }
        }
        ranges.push({ start, end, label: `${profile.id} ${surface} ${mode}` });
      }
    }
  }
}

function portInRange(port, range) {
  return Number.isInteger(port) && port >= range[0] && port <= range[1];
}

module.exports = {
  PORT_MODES,
  PORT_SURFACES,
  assertDisjointProductPortPolicies,
  assertPortRange,
  portInRange,
  productPortRange,
  validateProductPortPolicy,
};
