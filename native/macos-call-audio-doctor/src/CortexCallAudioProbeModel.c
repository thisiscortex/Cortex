#include "CortexCallAudioProbeModel.h"

#include <math.h>
#include <string.h>

typedef struct CortexCallAudioExpectedDevice {
  const char *name;
  const char *uid;
  const char *direction;
} CortexCallAudioExpectedDevice;

static const CortexCallAudioExpectedDevice kExpectedDevices[kCortexCallAudioExpectedDeviceCount] = {
  { "Cortex AI Voice", "com.local.cortex.call-audio.ai-voice", "output" },
  { "Cortex Phone Mic", "com.local.cortex.call-audio.phone-mic", "input" },
  { "Cortex Call Output", "com.local.cortex.call-audio.call-output", "output" },
  { "Cortex Call Capture", "com.local.cortex.call-audio.call-capture", "input" },
};

static int identity_index(const char *value, bool compareName) {
  if (value == NULL) return -1;
  for (size_t index = 0; index < kCortexCallAudioExpectedDeviceCount; index += 1) {
    const char *expected = compareName ? kExpectedDevices[index].name : kExpectedDevices[index].uid;
    if (strcmp(value, expected) == 0) return (int)index;
  }
  return -1;
}

bool CortexCallAudioIsCandidateIdentity(const char *name, const char *uid) {
  return identity_index(name, true) >= 0 || identity_index(uid, false) >= 0;
}

static bool observed_device_is_valid(
  const CortexCallAudioObservedDevice *observed,
  size_t expectedIndex,
  uint32_t *channelCount
) {
  const CortexCallAudioExpectedDevice *expected = &kExpectedDevices[expectedIndex];
  if (observed == NULL || channelCount == NULL) return false;
  if (strcmp(observed->name, expected->name) != 0 || strcmp(observed->uid, expected->uid) != 0) return false;
  if (!isfinite(observed->sampleRate) || observed->sampleRate != 48000.0) return false;
  if (observed->transportType != CORTEX_CALL_AUDIO_TRANSPORT_VIRTUAL) return false;

  const bool expectsInput = strcmp(expected->direction, "input") == 0;
  const uint32_t selected = expectsInput ? observed->inputChannels : observed->outputChannels;
  const uint32_t opposite = expectsInput ? observed->outputChannels : observed->inputChannels;
  if (selected != 2U || opposite != 0U) return false;
  *channelCount = selected;
  return true;
}

void CortexCallAudioEvaluateProbe(
  const CortexCallAudioObservedDevice *observed,
  size_t observedCount,
  bool sourceComplete,
  CortexCallAudioProbeResult *result
) {
  if (result == NULL) return;
  memset(result, 0, sizeof(*result));

  size_t occurrences[kCortexCallAudioExpectedDeviceCount] = { 0 };
  bool invalidCandidate = !sourceComplete;
  if ((observed == NULL && observedCount != 0U) || observedCount > kCortexCallAudioProbeMaximumCandidates) {
    invalidCandidate = true;
    observedCount = 0U;
  }

  for (size_t index = 0; index < observedCount; index += 1) {
    const CortexCallAudioObservedDevice *candidate = &observed[index];
    const int nameIndex = identity_index(candidate->name, true);
    const int uidIndex = identity_index(candidate->uid, false);
    if (nameIndex < 0 && uidIndex < 0) continue;
    if (nameIndex < 0 || uidIndex < 0 || nameIndex != uidIndex) {
      invalidCandidate = true;
      continue;
    }

    uint32_t channelCount = 0U;
    if (!observed_device_is_valid(candidate, (size_t)nameIndex, &channelCount)) {
      invalidCandidate = true;
      continue;
    }
    occurrences[nameIndex] += 1U;
    if (occurrences[nameIndex] == 1U) {
      const CortexCallAudioExpectedDevice *expected = &kExpectedDevices[nameIndex];
      result->devices[nameIndex] = (CortexCallAudioProbeDevice) {
        .name = expected->name,
        .uid = expected->uid,
        .direction = expected->direction,
        .sampleRate = candidate->sampleRate,
        .channelCount = channelCount,
        .transport = "virtual",
      };
    }
  }

  bool complete = !invalidCandidate;
  for (size_t index = 0; index < kCortexCallAudioExpectedDeviceCount; index += 1) {
    if (occurrences[index] != 1U) complete = false;
  }
  result->ready = complete;
  if (complete) result->deviceCount = kCortexCallAudioExpectedDeviceCount;
}

int CortexCallAudioWriteProbeJson(FILE *stream, const CortexCallAudioProbeResult *result) {
  if (stream == NULL || result == NULL) return -1;
  if (fprintf(
    stream,
    "{\"schemaVersion\":1,\"status\":\"%s\",\"devices\":[",
    result->ready ? "ready" : "blocked"
  ) < 0) return -1;

  for (size_t index = 0; index < result->deviceCount; index += 1) {
    const CortexCallAudioProbeDevice *device = &result->devices[index];
    if (index > 0U && fputc(',', stream) == EOF) return -1;
    if (fprintf(
      stream,
      "{\"name\":\"%s\",\"uid\":\"%s\",\"direction\":\"%s\",\"sampleRate\":%.17g,\"channelCount\":%u,\"transport\":\"%s\"}",
      device->name,
      device->uid,
      device->direction,
      device->sampleRate,
      device->channelCount,
      device->transport
    ) < 0) return -1;
  }

  return fprintf(
    stream,
    "],\"blocker\":%s}\n",
    result->ready ? "null" : "\"missing_or_ambiguous\""
  ) < 0 ? -1 : 0;
}
