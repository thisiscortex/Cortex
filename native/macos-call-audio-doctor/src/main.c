#include "CortexCallAudioProbeModel.h"

#include <CoreAudio/AudioHardware.h>
#include <CoreFoundation/CoreFoundation.h>

#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

enum {
  kMaximumCoreAudioDevices = 256,
  kMaximumBufferListBytes = 1024 * 1024,
};

static bool read_property(
  AudioObjectID object,
  AudioObjectPropertySelector selector,
  AudioObjectPropertyScope scope,
  UInt32 expectedSize,
  void *value
) {
  const AudioObjectPropertyAddress address = {
    .mSelector = selector,
    .mScope = scope,
    .mElement = kAudioObjectPropertyElementMain,
  };
  UInt32 size = expectedSize;
  return AudioObjectGetPropertyData(object, &address, 0, NULL, &size, value) == noErr && size == expectedSize;
}

static bool read_cf_string(
  AudioObjectID object,
  AudioObjectPropertySelector selector,
  CFStringRef *value
) {
  *value = NULL;
  return read_property(object, selector, kAudioObjectPropertyScopeGlobal, (UInt32)sizeof(*value), value)
    && *value != NULL
    && CFGetTypeID(*value) == CFStringGetTypeID();
}

static bool string_is_expected_name(CFStringRef value) {
  return CFEqual(value, CFSTR("Cortex AI Voice"))
    || CFEqual(value, CFSTR("Cortex Phone Mic"))
    || CFEqual(value, CFSTR("Cortex Call Output"))
    || CFEqual(value, CFSTR("Cortex Call Capture"));
}

static bool string_is_expected_uid(CFStringRef value) {
  return CFEqual(value, CFSTR("com.local.cortex.call-audio.ai-voice"))
    || CFEqual(value, CFSTR("com.local.cortex.call-audio.phone-mic"))
    || CFEqual(value, CFSTR("com.local.cortex.call-audio.call-output"))
    || CFEqual(value, CFSTR("com.local.cortex.call-audio.call-capture"));
}

static bool copy_fixed_string(CFStringRef value, char *buffer, size_t bufferSize) {
  if (bufferSize == 0U || bufferSize > (size_t)INT32_MAX) return false;
  return CFStringGetCString(value, buffer, (CFIndex)bufferSize, kCFStringEncodingUTF8);
}

static bool channel_count(AudioObjectID device, AudioObjectPropertyScope scope, uint32_t *result) {
  const AudioObjectPropertyAddress address = {
    .mSelector = kAudioDevicePropertyStreamConfiguration,
    .mScope = scope,
    .mElement = kAudioObjectPropertyElementMain,
  };
  *result = 0U;
  if (!AudioObjectHasProperty(device, &address)) return true;
  UInt32 size = 0U;
  if (AudioObjectGetPropertyDataSize(device, &address, 0, NULL, &size) != noErr) return false;
  if (size < offsetof(AudioBufferList, mBuffers) || size > kMaximumBufferListBytes) return false;
  AudioBufferList *list = calloc(1U, size);
  if (list == NULL) return false;
  const OSStatus status = AudioObjectGetPropertyData(device, &address, 0, NULL, &size, list);
  bool valid = status == noErr && size >= offsetof(AudioBufferList, mBuffers);
  uint64_t channels = 0U;
  if (valid) {
    const size_t required = offsetof(AudioBufferList, mBuffers) + ((size_t)list->mNumberBuffers * sizeof(AudioBuffer));
    valid = required <= size;
    for (UInt32 index = 0; valid && index < list->mNumberBuffers; index += 1) {
      channels += list->mBuffers[index].mNumberChannels;
      if (channels > UINT32_MAX) valid = false;
    }
  }
  free(list);
  if (!valid) return false;
  *result = (uint32_t)channels;
  return true;
}

static int emit_blocked(const char *diagnostic) {
  CortexCallAudioProbeResult result = { 0 };
  if (diagnostic != NULL) fprintf(stderr, "cortex-call-audio-doctor: %s\n", diagnostic);
  if (CortexCallAudioWriteProbeJson(stdout, &result) != 0) return 74;
  return 1;
}

int main(int argc, char **argv) {
  (void)argv;
  if (argc != 1) return emit_blocked("arguments are not accepted");

  const AudioObjectPropertyAddress devicesAddress = {
    .mSelector = kAudioHardwarePropertyDevices,
    .mScope = kAudioObjectPropertyScopeGlobal,
    .mElement = kAudioObjectPropertyElementMain,
  };
  UInt32 bytes = 0U;
  if (AudioObjectGetPropertyDataSize(kAudioObjectSystemObject, &devicesAddress, 0, NULL, &bytes) != noErr
      || bytes % sizeof(AudioObjectID) != 0U
      || bytes / sizeof(AudioObjectID) > kMaximumCoreAudioDevices) {
    return emit_blocked("CoreAudio device-list query failed or exceeded its bound");
  }
  AudioObjectID devices[kMaximumCoreAudioDevices] = { 0 };
  if (bytes > 0U && AudioObjectGetPropertyData(
    kAudioObjectSystemObject,
    &devicesAddress,
    0,
    NULL,
    &bytes,
    devices
  ) != noErr) return emit_blocked("CoreAudio device-list read failed");
  if (bytes % sizeof(AudioObjectID) != 0U || bytes / sizeof(AudioObjectID) > kMaximumCoreAudioDevices) {
    return emit_blocked("CoreAudio device list changed beyond its fixed bound");
  }

  CortexCallAudioObservedDevice candidates[kCortexCallAudioProbeMaximumCandidates] = { 0 };
  char names[kCortexCallAudioProbeMaximumCandidates][64] = { 0 };
  char uids[kCortexCallAudioProbeMaximumCandidates][96] = { 0 };
  size_t candidateCount = 0U;
  bool sourceComplete = true;
  const size_t deviceCount = bytes / sizeof(AudioObjectID);
  for (size_t index = 0; index < deviceCount; index += 1) {
    CFStringRef name = NULL;
    CFStringRef uid = NULL;
    if (!read_cf_string(devices[index], kAudioObjectPropertyName, &name)
        || !read_cf_string(devices[index], kAudioDevicePropertyDeviceUID, &uid)) {
      if (name != NULL) CFRelease(name);
      if (uid != NULL) CFRelease(uid);
      sourceComplete = false;
      break;
    }
    const bool candidate = string_is_expected_name(name) || string_is_expected_uid(uid);
    if (!candidate) {
      CFRelease(name);
      CFRelease(uid);
      continue;
    }
    if (candidateCount >= kCortexCallAudioProbeMaximumCandidates
        || !copy_fixed_string(name, names[candidateCount], sizeof(names[candidateCount]))
        || !copy_fixed_string(uid, uids[candidateCount], sizeof(uids[candidateCount]))) {
      CFRelease(name);
      CFRelease(uid);
      sourceComplete = false;
      break;
    }
    CFRelease(name);
    CFRelease(uid);

    Float64 sampleRate = 0.0;
    UInt32 transportType = 0U;
    uint32_t inputChannels = 0U;
    uint32_t outputChannels = 0U;
    if (!read_property(
          devices[index], kAudioDevicePropertyNominalSampleRate, kAudioObjectPropertyScopeGlobal,
          (UInt32)sizeof(sampleRate), &sampleRate
        )
        || !read_property(
          devices[index], kAudioDevicePropertyTransportType, kAudioObjectPropertyScopeGlobal,
          (UInt32)sizeof(transportType), &transportType
        )
        || !channel_count(devices[index], kAudioDevicePropertyScopeInput, &inputChannels)
        || !channel_count(devices[index], kAudioDevicePropertyScopeOutput, &outputChannels)) {
      sourceComplete = false;
      break;
    }
    candidates[candidateCount] = (CortexCallAudioObservedDevice) {
      .name = names[candidateCount],
      .uid = uids[candidateCount],
      .sampleRate = sampleRate,
      .inputChannels = inputChannels,
      .outputChannels = outputChannels,
      .transportType = transportType,
    };
    candidateCount += 1U;
  }

  CortexCallAudioProbeResult result;
  CortexCallAudioEvaluateProbe(candidates, candidateCount, sourceComplete, &result);
  if (CortexCallAudioWriteProbeJson(stdout, &result) != 0) return 74;
  if (!result.ready) {
    fprintf(stderr, "cortex-call-audio-doctor: canonical devices are missing, ambiguous, or invalid\n");
    return 1;
  }
  return 0;
}
