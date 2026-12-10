/* Local bundle probe. It does not load the driver through the system HAL. */

#include <CoreAudio/AudioHardware.h>
#include <CoreAudio/AudioServerPlugIn.h>
#include <CoreFoundation/CoreFoundation.h>

#include <dlfcn.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

enum {
  kCortexAIVoiceDeviceObject = 2,
  kCortexPhoneMicDeviceObject = 3,
  kCortexAIVoiceOutputStreamObject = 4,
  kCortexPhoneMicInputStreamObject = 5,
  kCortexCallOutputDeviceObject = 6,
  kCortexCallCaptureDeviceObject = 7,
  kCortexCallOutputStreamObject = 8,
  kCortexCallCaptureInputStreamObject = 9,
};

typedef void *(*CortexFactory)(CFAllocatorRef allocator, CFUUIDRef typeUUID);

static void fail(const char *message) {
  fprintf(stderr, "FAIL: %s\n", message);
  exit(1);
}

static void expect_status(OSStatus actual, OSStatus expected, const char *message) {
  if (actual != expected) {
    fprintf(stderr, "FAIL: %s (actual=%d expected=%d)\n", message, (int)actual, (int)expected);
    exit(1);
  }
}

static AudioObjectPropertyAddress address(AudioObjectPropertySelector selector, AudioObjectPropertyScope scope) {
  return (AudioObjectPropertyAddress) {
    .mSelector = selector,
    .mScope = scope,
    .mElement = kAudioObjectPropertyElementMain,
  };
}

static CFStringRef get_string(
  AudioServerPlugInDriverRef driver,
  AudioObjectID objectID,
  AudioObjectPropertyAddress property
) {
  CFStringRef value = NULL;
  UInt32 size = sizeof(value);
  expect_status(
    (*driver)->GetPropertyData(driver, objectID, 0, &property, 0, NULL, size, &size, &value),
    kAudioHardwareNoError,
    "string property must be readable"
  );
  return value;
}

static void expect_string(CFStringRef actual, CFStringRef expected, const char *message) {
  if (!actual || !CFEqual(actual, expected)) fail(message);
  CFRelease(actual);
}

static UInt32 get_size(
  AudioServerPlugInDriverRef driver,
  AudioObjectID objectID,
  AudioObjectPropertyAddress property,
  UInt32 qualifierSize,
  const void *qualifierData
) {
  UInt32 size = UINT32_MAX;
  expect_status(
    (*driver)->GetPropertyDataSize(
      driver,
      objectID,
      0,
      &property,
      qualifierSize,
      qualifierData,
      &size
    ),
    kAudioHardwareNoError,
    "property data size must be readable"
  );
  return size;
}

static UInt32 get_uint32(
  AudioServerPlugInDriverRef driver,
  AudioObjectID objectID,
  AudioObjectPropertyAddress property
) {
  UInt32 value = UINT32_MAX;
  UInt32 size = sizeof(value);
  expect_status(
    (*driver)->GetPropertyData(driver, objectID, 0, &property, 0, NULL, size, &size, &value),
    kAudioHardwareNoError,
    "UInt32 property must be readable"
  );
  if (size != sizeof(value)) fail("UInt32 property returned the wrong data size");
  return value;
}

static AudioObjectID get_object(
  AudioServerPlugInDriverRef driver,
  AudioObjectID objectID,
  AudioObjectPropertyAddress property,
  UInt32 qualifierSize,
  const void *qualifierData
) {
  AudioObjectID value = kAudioObjectUnknown;
  UInt32 size = sizeof(value);
  expect_status(
    (*driver)->GetPropertyData(
      driver,
      objectID,
      0,
      &property,
      qualifierSize,
      qualifierData,
      size,
      &size,
      &value
    ),
    kAudioHardwareNoError,
    "object property must be readable"
  );
  if (size != sizeof(value)) fail("object property returned the wrong data size");
  return value;
}

static void verify_object_tree(AudioServerPlugInDriverRef driver) {
  const AudioClassID deviceClass = kAudioDeviceClassID;
  const AudioClassID streamClass = kAudioStreamClassID;
  const AudioClassID unrelatedClass = kAudioControlClassID;
  AudioObjectPropertyAddress owned = address(
    kAudioObjectPropertyOwnedObjects,
    kAudioObjectPropertyScopeGlobal
  );

  if (get_size(driver, kAudioObjectPlugInObject, owned, 0, NULL) != 4 * sizeof(AudioObjectID)) {
    fail("plugin OwnedObjects must report four devices");
  }
  if (get_size(driver, kAudioObjectPlugInObject, owned, sizeof(deviceClass), &deviceClass)
      != 4 * sizeof(AudioObjectID)) {
    fail("device class qualifier must retain plugin-owned devices");
  }
  if (get_size(driver, kAudioObjectPlugInObject, owned, sizeof(streamClass), &streamClass) != 0) {
    fail("stream class qualifier must filter plugin-owned devices");
  }
  UInt32 ignoredSize = 0;
  expect_status(
    (*driver)->GetPropertyDataSize(
      driver,
      kAudioObjectPlugInObject,
      0,
      &owned,
      sizeof(deviceClass) - 1,
      &deviceClass,
      &ignoredSize
    ),
    kAudioHardwareBadPropertySizeError,
    "malformed OwnedObjects qualifier must fail closed"
  );

  const struct {
    AudioObjectID device;
    AudioObjectID stream;
    AudioObjectPropertyScope streamScope;
  } endpoints[] = {
    { kCortexAIVoiceDeviceObject, kCortexAIVoiceOutputStreamObject, kAudioObjectPropertyScopeOutput },
    { kCortexPhoneMicDeviceObject, kCortexPhoneMicInputStreamObject, kAudioObjectPropertyScopeInput },
    { kCortexCallOutputDeviceObject, kCortexCallOutputStreamObject, kAudioObjectPropertyScopeOutput },
    { kCortexCallCaptureDeviceObject, kCortexCallCaptureInputStreamObject, kAudioObjectPropertyScopeInput },
  };

  for (size_t index = 0; index < sizeof(endpoints) / sizeof(endpoints[0]); index += 1) {
    const AudioObjectID device = endpoints[index].device;
    const AudioObjectID stream = endpoints[index].stream;
    owned = address(kAudioObjectPropertyOwnedObjects, kAudioObjectPropertyScopeGlobal);
    if (!(*driver)->HasProperty(driver, device, 0, &owned)) {
      fail("device must publish global OwnedObjects");
    }
    if (get_size(driver, device, owned, 0, NULL) != sizeof(AudioObjectID)) {
      fail("device OwnedObjects must report its one stream");
    }
    if (get_object(driver, device, owned, 0, NULL) != stream) {
      fail("device OwnedObjects stream mismatch");
    }
    if (get_size(driver, device, owned, sizeof(streamClass), &streamClass) != sizeof(AudioObjectID)) {
      fail("stream class qualifier must retain a device-owned stream");
    }
    if (get_size(driver, device, owned, sizeof(unrelatedClass), &unrelatedClass) != 0) {
      fail("unrelated class qualifier must filter a device-owned stream");
    }

    AudioObjectPropertyAddress directionalOwned = address(
      kAudioObjectPropertyOwnedObjects,
      endpoints[index].streamScope
    );
    if (get_size(driver, device, directionalOwned, 0, NULL) != sizeof(AudioObjectID)) {
      fail("device OwnedObjects must expose its stream in the matching scope");
    }
    const AudioObjectPropertyScope oppositeScope = endpoints[index].streamScope == kAudioObjectPropertyScopeInput
      ? kAudioObjectPropertyScopeOutput
      : kAudioObjectPropertyScopeInput;
    directionalOwned = address(kAudioObjectPropertyOwnedObjects, oppositeScope);
    if (get_size(driver, device, directionalOwned, 0, NULL) != 0) {
      fail("device OwnedObjects must be empty in the opposite scope");
    }

    AudioObjectPropertyAddress related = address(
      kAudioDevicePropertyRelatedDevices,
      kAudioObjectPropertyScopeGlobal
    );
    if (get_size(driver, device, related, 0, NULL) != sizeof(AudioObjectID)
        || get_object(driver, device, related, 0, NULL) != device) {
      fail("RelatedDevices must contain the device itself");
    }
    AudioObjectPropertyAddress hidden = address(
      kAudioDevicePropertyIsHidden,
      kAudioObjectPropertyScopeGlobal
    );
    if (get_size(driver, device, hidden, 0, NULL) != sizeof(UInt32)
        || get_uint32(driver, device, hidden) != 0) {
      fail("published Cortex devices must not be hidden");
    }

    owned = address(kAudioObjectPropertyOwnedObjects, kAudioObjectPropertyScopeGlobal);
    if (!(*driver)->HasProperty(driver, stream, 0, &owned)
        || get_size(driver, stream, owned, 0, NULL) != 0) {
      fail("a stream must publish an empty global OwnedObjects list");
    }
    UInt32 emptyBytes = UINT32_MAX;
    AudioObjectID unusedObject = kAudioObjectUnknown;
    expect_status(
      (*driver)->GetPropertyData(driver, stream, 0, &owned, 0, NULL, 0, &emptyBytes, &unusedObject),
      kAudioHardwareNoError,
      "empty stream OwnedObjects must be readable without storage"
    );
    if (emptyBytes != 0) fail("empty stream OwnedObjects returned bytes");
    AudioObjectPropertyAddress wrongStreamScope = address(
      kAudioObjectPropertyOwnedObjects,
      endpoints[index].streamScope
    );
    if ((*driver)->HasProperty(driver, stream, 0, &wrongStreamScope)) {
      fail("stream OwnedObjects must only exist in global scope");
    }

    AudioObjectPropertyAddress active = address(
      kAudioStreamPropertyIsActive,
      kAudioObjectPropertyScopeGlobal
    );
    Boolean settable = false;
    expect_status(
      (*driver)->IsPropertySettable(driver, stream, 0, &active, &settable),
      kAudioHardwareNoError,
      "stream active settable query failed"
    );
    if (!settable || get_uint32(driver, stream, active) != 1) {
      fail("a newly published stream must be active and settable");
    }
    UInt32 activeValue = 0;
    expect_status(
      (*driver)->SetPropertyData(driver, stream, 0, &active, 0, NULL, sizeof(activeValue), &activeValue),
      kAudioHardwareNoError,
      "stream active disable failed"
    );
    if (get_uint32(driver, stream, active) != 0) fail("stream active disable did not persist");
    activeValue = 7;
    expect_status(
      (*driver)->SetPropertyData(driver, stream, 0, &active, 0, NULL, sizeof(activeValue), &activeValue),
      kAudioHardwareNoError,
      "stream active enable failed"
    );
    if (get_uint32(driver, stream, active) != 1) fail("stream active must normalize non-zero to one");
    expect_status(
      (*driver)->SetPropertyData(driver, stream, 0, &active, 0, NULL, sizeof(UInt16), &activeValue),
      kAudioHardwareBadPropertySizeError,
      "stream active setter must reject a wrong data size"
    );
  }
}

int main(int argc, const char *argv[]) {
  if (argc != 2) fail("expected a driver binary path");
  void *bundle = dlopen(argv[1], RTLD_NOW | RTLD_LOCAL);
  if (!bundle) {
    fprintf(stderr, "FAIL: cannot load test bundle: %s\n", dlerror());
    return 1;
  }
  CortexFactory factory = (CortexFactory)dlsym(bundle, "CortexCallAudioFactory");
  if (!factory) fail("factory symbol is absent");

  AudioServerPlugInDriverRef driver = (AudioServerPlugInDriverRef)factory(kCFAllocatorDefault, kAudioServerPlugInTypeUUID);
  if (!driver || !*driver) fail("factory did not return an AudioServerPlugIn driver interface");
  const AudioServerPlugInHostInterface emptyHost = { 0 };
  expect_status((*driver)->Initialize(driver, &emptyHost), kAudioHardwareNoError, "Initialize must accept a local host interface");

  verify_object_tree(driver);

  AudioObjectPropertyAddress deviceListAddress = address(kAudioPlugInPropertyDeviceList, kAudioObjectPropertyScopeGlobal);
  AudioObjectID devices[4] = { 0, 0, 0, 0 };
  UInt32 deviceBytes = sizeof(devices);
  expect_status(
    (*driver)->GetPropertyData(driver, kAudioObjectPlugInObject, 0, &deviceListAddress, 0, NULL, deviceBytes, &deviceBytes, devices),
    kAudioHardwareNoError,
    "plugin device list must be readable"
  );
  if (deviceBytes != sizeof(devices)
      || devices[0] != kCortexAIVoiceDeviceObject
      || devices[1] != kCortexPhoneMicDeviceObject
      || devices[2] != kCortexCallOutputDeviceObject
      || devices[3] != kCortexCallCaptureDeviceObject) {
    fail("plugin device list must contain exactly the canonical four endpoints");
  }

  expect_string(
    get_string(driver, kCortexAIVoiceDeviceObject, address(kAudioObjectPropertyName, kAudioObjectPropertyScopeGlobal)),
    CFSTR("Cortex AI Voice"),
    "AI device name mismatch"
  );
  expect_string(
    get_string(driver, kCortexPhoneMicDeviceObject, address(kAudioObjectPropertyName, kAudioObjectPropertyScopeGlobal)),
    CFSTR("Cortex Phone Mic"),
    "phone mic device name mismatch"
  );
  expect_string(
    get_string(driver, kCortexAIVoiceDeviceObject, address(kAudioDevicePropertyDeviceUID, kAudioObjectPropertyScopeGlobal)),
    CFSTR("com.local.cortex.call-audio.ai-voice"),
    "AI device UID mismatch"
  );
  expect_string(
    get_string(driver, kCortexPhoneMicDeviceObject, address(kAudioDevicePropertyDeviceUID, kAudioObjectPropertyScopeGlobal)),
    CFSTR("com.local.cortex.call-audio.phone-mic"),
    "phone mic device UID mismatch"
  );
  expect_string(
    get_string(driver, kCortexCallOutputDeviceObject, address(kAudioObjectPropertyName, kAudioObjectPropertyScopeGlobal)),
    CFSTR("Cortex Call Output"),
    "call output device name mismatch"
  );
  expect_string(
    get_string(driver, kCortexCallCaptureDeviceObject, address(kAudioObjectPropertyName, kAudioObjectPropertyScopeGlobal)),
    CFSTR("Cortex Call Capture"),
    "call capture device name mismatch"
  );
  expect_string(
    get_string(driver, kCortexCallOutputDeviceObject, address(kAudioDevicePropertyDeviceUID, kAudioObjectPropertyScopeGlobal)),
    CFSTR("com.local.cortex.call-audio.call-output"),
    "call output device UID mismatch"
  );
  expect_string(
    get_string(driver, kCortexCallCaptureDeviceObject, address(kAudioDevicePropertyDeviceUID, kAudioObjectPropertyScopeGlobal)),
    CFSTR("com.local.cortex.call-audio.call-capture"),
    "call capture device UID mismatch"
  );

  AudioObjectID stream = 0;
  UInt32 streamBytes = sizeof(stream);
  AudioObjectPropertyAddress aiStreams = address(kAudioDevicePropertyStreams, kAudioObjectPropertyScopeOutput);
  expect_status(
    (*driver)->GetPropertyData(driver, kCortexAIVoiceDeviceObject, 0, &aiStreams, 0, NULL, streamBytes, &streamBytes, &stream),
    kAudioHardwareNoError,
    "AI device must expose one output stream"
  );
  if (stream != kCortexAIVoiceOutputStreamObject) fail("AI output stream object mismatch");
  AudioObjectPropertyAddress phoneStreams = address(kAudioDevicePropertyStreams, kAudioObjectPropertyScopeInput);
  stream = 0;
  streamBytes = sizeof(stream);
  expect_status(
    (*driver)->GetPropertyData(driver, kCortexPhoneMicDeviceObject, 0, &phoneStreams, 0, NULL, streamBytes, &streamBytes, &stream),
    kAudioHardwareNoError,
    "Phone device must expose one input stream"
  );
  if (stream != kCortexPhoneMicInputStreamObject) fail("phone microphone input stream object mismatch");

  expect_status(
    (*driver)->StartIO(driver, kCortexAIVoiceDeviceObject, 99),
    kAudioHardwareNotReadyError,
    "source scaffold must reject live I/O"
  );
  expect_status(
    (*driver)->StartIO(driver, kCortexPhoneMicDeviceObject, 99),
    kAudioHardwareNotReadyError,
    "source scaffold must reject live I/O"
  );

  dlclose(bundle);
  puts("PASS: driver bundle exposes a qualified HAL object tree, active streams, and fail-closed live I/O.");
  return 0;
}
