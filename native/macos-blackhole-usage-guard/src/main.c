#include <CoreAudio/AudioHardware.h>
#include <CoreFoundation/CoreFoundation.h>

#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/types.h>

enum { kMaximumObjects = 1024, kMaximumClients = 64, kMaximumBundleIDBytes = 256 };

typedef struct {
  pid_t pid;
  char bundleID[kMaximumBundleIDBytes];
  bool blackHole2ch;
  bool blackHole16ch;
} ActiveClient;

static bool read_property(AudioObjectID object, AudioObjectPropertySelector selector,
                          AudioObjectPropertyScope scope, UInt32 expectedSize, void *value) {
  const AudioObjectPropertyAddress address = { selector, scope, kAudioObjectPropertyElementMain };
  UInt32 size = expectedSize;
  return AudioObjectGetPropertyData(object, &address, 0, NULL, &size, value) == noErr
    && size == expectedSize;
}

static bool read_object_list(AudioObjectID object, AudioObjectPropertySelector selector,
                             AudioObjectPropertyScope scope, AudioObjectID *objects,
                             size_t capacity, size_t *count) {
  const AudioObjectPropertyAddress address = { selector, scope, kAudioObjectPropertyElementMain };
  UInt32 bytes = 0;
  *count = 0;
  if (AudioObjectGetPropertyDataSize(object, &address, 0, NULL, &bytes) != noErr
      || bytes % sizeof(AudioObjectID) != 0U || bytes / sizeof(AudioObjectID) > capacity) return false;
  if (bytes > 0U && AudioObjectGetPropertyData(object, &address, 0, NULL, &bytes, objects) != noErr) return false;
  if (bytes % sizeof(AudioObjectID) != 0U || bytes / sizeof(AudioObjectID) > capacity) return false;
  *count = bytes / sizeof(AudioObjectID);
  return true;
}

static bool read_cf_string(AudioObjectID object, AudioObjectPropertySelector selector, CFStringRef *value) {
  *value = NULL;
  return read_property(object, selector, kAudioObjectPropertyScopeGlobal, (UInt32)sizeof(*value), value)
    && *value != NULL && CFGetTypeID(*value) == CFStringGetTypeID();
}

static bool exact_device(AudioObjectID object, CFStringRef expectedName, CFStringRef expectedUID) {
  CFStringRef name = NULL;
  CFStringRef uid = NULL;
  const bool readable = read_cf_string(object, kAudioObjectPropertyName, &name)
    && read_cf_string(object, kAudioDevicePropertyDeviceUID, &uid);
  const bool match = readable && CFEqual(name, expectedName) && CFEqual(uid, expectedUID);
  if (name != NULL) CFRelease(name);
  if (uid != NULL) CFRelease(uid);
  return match;
}

static bool contains_device(const AudioObjectID *objects, size_t count, AudioObjectID target) {
  for (size_t index = 0; index < count; index += 1) if (objects[index] == target) return true;
  return false;
}

static void read_bundle_id(AudioObjectID process, char *buffer, size_t capacity) {
  buffer[0] = '\0';
  CFStringRef value = NULL;
  if (!read_cf_string(process, kAudioProcessPropertyBundleID, &value)) return;
  if (!CFStringGetCString(value, buffer, (CFIndex)capacity, kCFStringEncodingUTF8)) buffer[0] = '\0';
  CFRelease(value);
  for (size_t index = 0; buffer[index] != '\0'; index += 1) {
    const unsigned char character = (unsigned char)buffer[index];
    if (!((character >= 'A' && character <= 'Z') || (character >= 'a' && character <= 'z')
          || (character >= '0' && character <= '9') || character == '.' || character == '-')) {
      buffer[0] = '\0';
      return;
    }
  }
}

static int emit(const char *status, const char *blocker, const ActiveClient *clients, size_t count) {
  printf("{\"schemaVersion\":1,\"status\":\"%s\",\"blocker\":", status);
  if (blocker == NULL) printf("null"); else printf("\"%s\"", blocker);
  printf(",\"clients\":[");
  for (size_t index = 0; index < count; index += 1) {
    if (index > 0U) printf(",");
    printf("{\"pid\":%d,\"bundleId\":\"%s\",\"blackHole2ch\":%s,\"blackHole16ch\":%s}",
      clients[index].pid, clients[index].bundleID,
      clients[index].blackHole2ch ? "true" : "false",
      clients[index].blackHole16ch ? "true" : "false");
  }
  printf("]}\n");
  return blocker == NULL ? 0 : strcmp(blocker, "blackhole_in_use") == 0 ? 2 : 1;
}

int main(int argc, char **argv) {
  (void)argv;
  if (argc != 1) return emit("blocked", "probe_failed", NULL, 0);
  AudioObjectID devices[kMaximumObjects] = { 0 };
  size_t deviceCount = 0;
  if (!read_object_list(kAudioObjectSystemObject, kAudioHardwarePropertyDevices,
                        kAudioObjectPropertyScopeGlobal, devices, kMaximumObjects, &deviceCount)) {
    return emit("blocked", "probe_failed", NULL, 0);
  }
  AudioObjectID blackHole2ch = kAudioObjectUnknown;
  AudioObjectID blackHole16ch = kAudioObjectUnknown;
  size_t count2ch = 0;
  size_t count16ch = 0;
  for (size_t index = 0; index < deviceCount; index += 1) {
    if (exact_device(devices[index], CFSTR("BlackHole 2ch"), CFSTR("BlackHole2ch_UID"))) {
      blackHole2ch = devices[index]; count2ch += 1U;
    }
    if (exact_device(devices[index], CFSTR("BlackHole 16ch"), CFSTR("BlackHole16ch_UID"))) {
      blackHole16ch = devices[index]; count16ch += 1U;
    }
  }
  if (count2ch != 1U || count16ch != 1U) return emit("blocked", "probe_failed", NULL, 0);

  UInt32 running2ch = 0;
  UInt32 running16ch = 0;
  if (!read_property(blackHole2ch, kAudioDevicePropertyDeviceIsRunningSomewhere,
                     kAudioObjectPropertyScopeGlobal, (UInt32)sizeof(running2ch), &running2ch)
      || !read_property(blackHole16ch, kAudioDevicePropertyDeviceIsRunningSomewhere,
                        kAudioObjectPropertyScopeGlobal, (UInt32)sizeof(running16ch), &running16ch)) {
    return emit("blocked", "probe_failed", NULL, 0);
  }

  ActiveClient clients[kMaximumClients] = { 0 };
  size_t clientCount = 0;
  AudioObjectID processes[kMaximumObjects] = { 0 };
  size_t processCount = 0;
  if (read_object_list(kAudioObjectSystemObject, kAudioHardwarePropertyProcessObjectList,
                       kAudioObjectPropertyScopeGlobal, processes, kMaximumObjects, &processCount)) {
    for (size_t index = 0; index < processCount && clientCount < kMaximumClients; index += 1) {
      UInt32 runningInput = 0;
      UInt32 runningOutput = 0;
      pid_t pid = 0;
      if (!read_property(processes[index], kAudioProcessPropertyPID, kAudioObjectPropertyScopeGlobal,
                         (UInt32)sizeof(pid), &pid)
          || !read_property(processes[index], kAudioProcessPropertyIsRunningInput, kAudioObjectPropertyScopeGlobal,
                            (UInt32)sizeof(runningInput), &runningInput)
          || !read_property(processes[index], kAudioProcessPropertyIsRunningOutput, kAudioObjectPropertyScopeGlobal,
                            (UInt32)sizeof(runningOutput), &runningOutput)) continue;
      AudioObjectID inputs[kMaximumObjects] = { 0 };
      AudioObjectID outputs[kMaximumObjects] = { 0 };
      size_t inputCount = 0;
      size_t outputCount = 0;
      if (!read_object_list(processes[index], kAudioProcessPropertyDevices, kAudioObjectPropertyScopeInput,
                            inputs, kMaximumObjects, &inputCount)
          || !read_object_list(processes[index], kAudioProcessPropertyDevices, kAudioObjectPropertyScopeOutput,
                               outputs, kMaximumObjects, &outputCount)) continue;
      const bool uses2ch = (runningInput != 0U && contains_device(inputs, inputCount, blackHole2ch))
        || (runningOutput != 0U && contains_device(outputs, outputCount, blackHole2ch));
      const bool uses16ch = (runningInput != 0U && contains_device(inputs, inputCount, blackHole16ch))
        || (runningOutput != 0U && contains_device(outputs, outputCount, blackHole16ch));
      if (!uses2ch && !uses16ch) continue;
      clients[clientCount].pid = pid;
      clients[clientCount].blackHole2ch = uses2ch;
      clients[clientCount].blackHole16ch = uses16ch;
      read_bundle_id(processes[index], clients[clientCount].bundleID, sizeof(clients[clientCount].bundleID));
      clientCount += 1U;
    }
  }
  if (running2ch != 0U || running16ch != 0U || clientCount > 0U) {
    return emit("blocked", "blackhole_in_use", clients, clientCount);
  }
  return emit("ready", NULL, NULL, 0);
}
