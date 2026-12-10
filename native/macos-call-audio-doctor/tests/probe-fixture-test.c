#include "CortexCallAudioProbeModel.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static void fail(const char *message) {
  fprintf(stderr, "FAIL: %s\n", message);
  exit(1);
}

static CortexCallAudioObservedDevice canonical(size_t index) {
  static const CortexCallAudioObservedDevice devices[kCortexCallAudioExpectedDeviceCount] = {
    { "Cortex AI Voice", "com.local.cortex.call-audio.ai-voice", 48000.0, 0U, 2U, CORTEX_CALL_AUDIO_TRANSPORT_VIRTUAL },
    { "Cortex Phone Mic", "com.local.cortex.call-audio.phone-mic", 48000.0, 2U, 0U, CORTEX_CALL_AUDIO_TRANSPORT_VIRTUAL },
    { "Cortex Call Output", "com.local.cortex.call-audio.call-output", 48000.0, 0U, 2U, CORTEX_CALL_AUDIO_TRANSPORT_VIRTUAL },
    { "Cortex Call Capture", "com.local.cortex.call-audio.call-capture", 48000.0, 2U, 0U, CORTEX_CALL_AUDIO_TRANSPORT_VIRTUAL },
  };
  return devices[index];
}

static void expect_ready(const CortexCallAudioObservedDevice *devices, size_t count, const char *message) {
  CortexCallAudioProbeResult result;
  CortexCallAudioEvaluateProbe(devices, count, true, &result);
  if (!result.ready || result.deviceCount != kCortexCallAudioExpectedDeviceCount) fail(message);
  if (strcmp(result.devices[0].name, "Cortex AI Voice") != 0
      || strcmp(result.devices[3].direction, "input") != 0
      || result.devices[0].sampleRate != 48000.0
      || result.devices[0].channelCount != 2U
      || strcmp(result.devices[0].transport, "virtual") != 0) fail("ready evidence is not canonical");
}

static void expect_blocked(const CortexCallAudioObservedDevice *devices, size_t count, bool complete, const char *message) {
  CortexCallAudioProbeResult result;
  CortexCallAudioEvaluateProbe(devices, count, complete, &result);
  if (result.ready || result.deviceCount != 0U) fail(message);
}

int main(void) {
  CortexCallAudioObservedDevice valid[5];
  valid[0] = (CortexCallAudioObservedDevice) { "Built-in Output", "builtin-output", 48000.0, 0U, 2U, 0U };
  for (size_t index = 0; index < kCortexCallAudioExpectedDeviceCount; index += 1) valid[index + 1U] = canonical(index);
  expect_ready(valid, 5U, "canonical devices plus unrelated devices must be ready");

  expect_blocked(valid + 1U, 3U, true, "a missing canonical device must block");

  CortexCallAudioObservedDevice duplicate[5];
  for (size_t index = 0; index < 4U; index += 1) duplicate[index] = canonical(index);
  duplicate[4] = canonical(0U);
  expect_blocked(duplicate, 5U, true, "a duplicate canonical device must block");

  CortexCallAudioObservedDevice crossIdentity[4];
  for (size_t index = 0; index < 4U; index += 1) crossIdentity[index] = canonical(index);
  crossIdentity[0].uid = "com.local.cortex.call-audio.phone-mic";
  expect_blocked(crossIdentity, 4U, true, "a name/UID cross-identity collision must block");

  CortexCallAudioObservedDevice wrongDirection[4];
  for (size_t index = 0; index < 4U; index += 1) wrongDirection[index] = canonical(index);
  wrongDirection[0].inputChannels = 2U;
  expect_blocked(wrongDirection, 4U, true, "a bidirectional candidate must block");
  wrongDirection[0] = canonical(0U);
  wrongDirection[0].outputChannels = 0U;
  wrongDirection[0].inputChannels = 2U;
  expect_blocked(wrongDirection, 4U, true, "a reversed direction must block");

  CortexCallAudioObservedDevice wrongTransport[4];
  for (size_t index = 0; index < 4U; index += 1) wrongTransport[index] = canonical(index);
  wrongTransport[2].transportType = 0x75736220U;
  expect_blocked(wrongTransport, 4U, true, "a non-virtual transport must block");

  CortexCallAudioObservedDevice invalidRate[4];
  for (size_t index = 0; index < 4U; index += 1) invalidRate[index] = canonical(index);
  invalidRate[3].sampleRate = NAN;
  expect_blocked(invalidRate, 4U, true, "an invalid sample rate must block");
  invalidRate[3] = canonical(3U);
  invalidRate[3].sampleRate = 44100.0;
  expect_blocked(invalidRate, 4U, true, "a non-canonical sample rate must block");
  invalidRate[3] = canonical(3U);
  invalidRate[3].inputChannels = 1U;
  expect_blocked(invalidRate, 4U, true, "a non-canonical channel count must block");
  expect_blocked(valid + 1U, 4U, false, "an incomplete CoreAudio read must block");

  if (!CortexCallAudioIsCandidateIdentity("Cortex AI Voice", "unrelated")
      || !CortexCallAudioIsCandidateIdentity("unrelated", "com.local.cortex.call-audio.ai-voice")
      || CortexCallAudioIsCandidateIdentity("Cortex AI Voice Clone", "unrelated")) fail("candidate identity matching is not exact");

  CortexCallAudioProbeResult jsonResult;
  CortexCallAudioEvaluateProbe(valid + 1U, 4U, true, &jsonResult);
  FILE *json = tmpfile();
  if (json == NULL || CortexCallAudioWriteProbeJson(json, &jsonResult) != 0) fail("JSON serialization failed");
  rewind(json);
  char buffer[2048] = { 0 };
  const size_t length = fread(buffer, 1U, sizeof(buffer) - 1U, json);
  fclose(json);
  if (length == 0U || strstr(buffer, "\"status\":\"ready\"") == NULL
      || strstr(buffer, "\"blocker\":null") == NULL
      || strstr(buffer, "Built-in Output") != NULL) fail("JSON evidence is not closed and canonical");

  CortexCallAudioProbeResult blockedResult;
  CortexCallAudioEvaluateProbe(valid + 1U, 3U, true, &blockedResult);
  json = tmpfile();
  memset(buffer, 0, sizeof(buffer));
  if (json == NULL || CortexCallAudioWriteProbeJson(json, &blockedResult) != 0) fail("blocked JSON serialization failed");
  rewind(json);
  (void)fread(buffer, 1U, sizeof(buffer) - 1U, json);
  fclose(json);
  if (strcmp(buffer, "{\"schemaVersion\":1,\"status\":\"blocked\",\"devices\":[],\"blocker\":\"missing_or_ambiguous\"}\n") != 0) {
    fail("blocked JSON must reveal no partial device details");
  }

  puts("PASS: probe model accepts only four unique canonical unidirectional virtual endpoints.");
  return 0;
}
