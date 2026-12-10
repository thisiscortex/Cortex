#ifndef CORTEX_CALL_AUDIO_PROBE_MODEL_H
#define CORTEX_CALL_AUDIO_PROBE_MODEL_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>

enum {
  kCortexCallAudioExpectedDeviceCount = 4,
  kCortexCallAudioProbeMaximumCandidates = 64,
};

typedef struct CortexCallAudioObservedDevice {
  const char *name;
  const char *uid;
  double sampleRate;
  uint32_t inputChannels;
  uint32_t outputChannels;
  uint32_t transportType;
} CortexCallAudioObservedDevice;

typedef struct CortexCallAudioProbeDevice {
  const char *name;
  const char *uid;
  const char *direction;
  double sampleRate;
  uint32_t channelCount;
  const char *transport;
} CortexCallAudioProbeDevice;

typedef struct CortexCallAudioProbeResult {
  bool ready;
  size_t deviceCount;
  CortexCallAudioProbeDevice devices[kCortexCallAudioExpectedDeviceCount];
} CortexCallAudioProbeResult;

/* FourCC for kAudioDeviceTransportTypeVirtual, kept CoreAudio-free for tests. */
#define CORTEX_CALL_AUDIO_TRANSPORT_VIRTUAL ((uint32_t)0x76697274U)

bool CortexCallAudioIsCandidateIdentity(const char *name, const char *uid);

void CortexCallAudioEvaluateProbe(
  const CortexCallAudioObservedDevice *observed,
  size_t observedCount,
  bool sourceComplete,
  CortexCallAudioProbeResult *result
);

int CortexCallAudioWriteProbeJson(FILE *stream, const CortexCallAudioProbeResult *result);

#endif
