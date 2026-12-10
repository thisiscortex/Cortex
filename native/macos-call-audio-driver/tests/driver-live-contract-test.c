/* Hermetic bundle probe for the explicit development-live build. */

#include <CoreAudio/AudioHardware.h>
#include <CoreAudio/AudioServerPlugIn.h>
#include <CoreFoundation/CoreFoundation.h>

#include <dlfcn.h>
#include <math.h>
#include <pthread.h>
#include <stdio.h>
#include <stdatomic.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

enum {
  kCortexAIVoiceDeviceObject = 2,
  kCortexPhoneMicDeviceObject = 3,
  kCortexAIVoiceOutputStreamObject = 4,
  kCortexPhoneMicInputStreamObject = 5,
  kCortexCallOutputDeviceObject = 6,
  kCortexCallCaptureDeviceObject = 7,
  kCortexCallOutputStreamObject = 8,
  kCortexCallCaptureInputStreamObject = 9,
  kExpectedMaxRegisteredClientsPerEndpoint = 64,
};

typedef void *(*CortexFactory)(CFAllocatorRef allocator, CFUUIDRef typeUUID);

typedef struct StressContext {
  AudioServerPlugInDriverRef driver;
  AudioObjectID device;
  AudioObjectID stream;
  UInt32 clientID;
  UInt32 operation;
  atomic_bool stop;
  atomic_bool failed;
} StressContext;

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

static AudioServerPlugInClientInfo client(UInt32 clientID) {
  return (AudioServerPlugInClientInfo) {
    .mClientID = clientID,
    .mProcessID = (pid_t)clientID,
    .mIsNativeEndian = true,
    .mBundleID = CFSTR("com.local.cortex.driver-test"),
  };
}

static void register_client(
  AudioServerPlugInDriverRef driver,
  AudioObjectID device,
  AudioServerPlugInClientInfo *info
) {
  expect_status((*driver)->AddDeviceClient(driver, device, info), kAudioHardwareNoError, "client registration failed");
}

static void start_client(AudioServerPlugInDriverRef driver, AudioObjectID device, UInt32 clientID) {
  expect_status((*driver)->StartIO(driver, device, clientID), kAudioHardwareNoError, "client start failed");
}

static void stop_client(AudioServerPlugInDriverRef driver, AudioObjectID device, UInt32 clientID) {
  expect_status((*driver)->StopIO(driver, device, clientID), kAudioHardwareNoError, "client stop failed");
}

static void remove_client(
  AudioServerPlugInDriverRef driver,
  AudioObjectID device,
  AudioServerPlugInClientInfo *info
) {
  expect_status((*driver)->RemoveDeviceClient(driver, device, info), kAudioHardwareNoError, "client removal failed");
}

static void exercise_multi_client_registry(AudioServerPlugInDriverRef driver) {
  const AudioObjectID device = kCortexAIVoiceDeviceObject;
  const AudioObjectID stream = kCortexAIVoiceOutputStreamObject;
  AudioServerPlugInClientInfo owner = client(11);
  AudioServerPlugInClientInfo observer = client(12);
  AudioServerPlugInClientInfo disposableObserver = client(13);
  AudioServerPlugInClientInfo unknown = client(14);

  register_client(driver, device, &owner);
  /* Repeated registration for an existing client is idempotent. */
  register_client(driver, device, &owner);
  register_client(driver, device, &observer);
  register_client(driver, device, &disposableObserver);
  start_client(driver, device, owner.mClientID);

  expect_status(
    (*driver)->StartIO(driver, device, observer.mClientID),
    kAudioHardwareIllegalOperationError,
    "a registered observer must not displace the started owner"
  );
  expect_status(
    (*driver)->StopIO(driver, device, observer.mClientID),
    kAudioHardwareIllegalOperationError,
    "a registered observer must not stop the started owner"
  );

  Float32 samples[8] = { 0 };
  const AudioServerPlugInIOCycleInfo cycle = { 0 };
  expect_status(
    (*driver)->DoIOOperation(
      driver,
      device,
      stream,
      observer.mClientID,
      kAudioServerPlugInIOOperationWriteMix,
      4,
      &cycle,
      samples,
      NULL
    ),
    kAudioHardwareNotReadyError,
    "a registered observer must not enter the owner callback path"
  );

  /* Removing an observer must not disturb a running owner. */
  remove_client(driver, device, &disposableObserver);
  remove_client(driver, device, &disposableObserver);
  expect_status(
    (*driver)->DoIOOperation(
      driver,
      device,
      stream,
      owner.mClientID,
      kAudioServerPlugInIOOperationWriteMix,
      4,
      &cycle,
      samples,
      NULL
    ),
    kAudioHardwareNoError,
    "observer removal perturbed the running owner"
  );
  expect_status(
    (*driver)->RemoveDeviceClient(driver, device, &unknown),
    kAudioHardwareIllegalOperationError,
    "an unknown client removal must fail closed"
  );

  /* Losing the owner force-stops I/O but leaves other registrations intact. */
  remove_client(driver, device, &owner);
  remove_client(driver, device, &owner);
  expect_status(
    (*driver)->StartIO(driver, device, owner.mClientID),
    kAudioHardwareIllegalOperationError,
    "a removed owner must not restart without registration"
  );
  register_client(driver, device, &owner);
  expect_status(
    (*driver)->StopIO(driver, device, owner.mClientID),
    kAudioHardwareIllegalOperationError,
    "a reused client ID must not inherit the removed owner's stopped state"
  );
  remove_client(driver, device, &owner);
  start_client(driver, device, observer.mClientID);
  stop_client(driver, device, observer.mClientID);
  remove_client(driver, device, &observer);

  /* The registry is bounded, rejects overflow, and reuses a released slot. */
  AudioServerPlugInClientInfo registrations[kExpectedMaxRegisteredClientsPerEndpoint];
  for (UInt32 index = 0; index < kExpectedMaxRegisteredClientsPerEndpoint; index += 1) {
    registrations[index] = client(1000U + index);
    register_client(driver, device, &registrations[index]);
  }
  register_client(driver, device, &registrations[0]);
  AudioServerPlugInClientInfo overflow = client(2000);
  expect_status(
    (*driver)->AddDeviceClient(driver, device, &overflow),
    kAudioHardwareIllegalOperationError,
    "the bounded registry must reject a sixty-fifth client"
  );
  remove_client(driver, device, &registrations[17]);
  register_client(driver, device, &overflow);
  for (UInt32 index = 0; index < kExpectedMaxRegisteredClientsPerEndpoint; index += 1) {
    if (index != 17U) remove_client(driver, device, &registrations[index]);
  }
  remove_client(driver, device, &overflow);
}

static void *stress_io(void *opaque) {
  StressContext *context = (StressContext *)opaque;
  Float32 samples[64] = { 0 };
  const AudioServerPlugInIOCycleInfo cycle = { 0 };
  while (!atomic_load_explicit(&context->stop, memory_order_acquire)) {
    const OSStatus status = (*context->driver)->DoIOOperation(
      context->driver,
      context->device,
      context->stream,
      context->clientID,
      context->operation,
      32,
      &cycle,
      samples,
      NULL
    );
    if (status != kAudioHardwareNoError && status != kAudioHardwareNotReadyError) {
      atomic_store_explicit(&context->failed, true, memory_order_release);
      break;
    }
  }
  return NULL;
}

static void stress_epoch_transitions(
  AudioServerPlugInDriverRef driver,
  AudioObjectID producerDevice,
  AudioObjectID producerStream,
  UInt32 producerClientID,
  AudioObjectID consumerDevice,
  AudioObjectID consumerStream,
  UInt32 consumerClientID
) {
  StressContext producer = {
    .driver = driver,
    .device = producerDevice,
    .stream = producerStream,
    .clientID = producerClientID,
    .operation = kAudioServerPlugInIOOperationWriteMix,
  };
  StressContext consumer = {
    .driver = driver,
    .device = consumerDevice,
    .stream = consumerStream,
    .clientID = consumerClientID,
    .operation = kAudioServerPlugInIOOperationReadInput,
  };
  pthread_t producerThread;
  pthread_t consumerThread;
  if (pthread_create(&producerThread, NULL, stress_io, &producer) != 0
      || pthread_create(&consumerThread, NULL, stress_io, &consumer) != 0) {
    fail("failed to create lifecycle stress threads");
  }
  AudioServerPlugInClientInfo observer = client(producerClientID + 9000U);
  for (UInt32 iteration = 0; iteration < 500; iteration += 1) {
    register_client(driver, producerDevice, &observer);
    remove_client(driver, producerDevice, &observer);
    stop_client(driver, producerDevice, producerClientID);
    start_client(driver, producerDevice, producerClientID);
  }
  atomic_store_explicit(&producer.stop, true, memory_order_release);
  atomic_store_explicit(&consumer.stop, true, memory_order_release);
  pthread_join(producerThread, NULL);
  pthread_join(consumerThread, NULL);
  if (atomic_load_explicit(&producer.failed, memory_order_acquire)
      || atomic_load_explicit(&consumer.failed, memory_order_acquire)) {
    fail("callback/lifecycle interleaving returned an unexpected status");
  }
}

static void exercise_shared_clock(
  AudioServerPlugInDriverRef driver,
  AudioObjectID firstDevice,
  UInt32 firstClientID,
  AudioObjectID secondDevice,
  UInt32 secondClientID
) {
  const AudioObjectPropertyAddress clockDomainAddress = {
    .mSelector = kAudioDevicePropertyClockDomain,
    .mScope = kAudioObjectPropertyScopeGlobal,
    .mElement = kAudioObjectPropertyElementMain,
  };
  UInt32 firstClockDomain = 0;
  UInt32 peerClockDomain = 0;
  UInt32 propertySize = sizeof(UInt32);
  expect_status(
    (*driver)->GetPropertyData(
      driver,
      firstDevice,
      0,
      &clockDomainAddress,
      0,
      NULL,
      propertySize,
      &propertySize,
      &firstClockDomain
    ),
    kAudioHardwareNoError,
    "first clock-domain property failed"
  );
  propertySize = sizeof(UInt32);
  expect_status(
    (*driver)->GetPropertyData(
      driver,
      secondDevice,
      0,
      &clockDomainAddress,
      0,
      NULL,
      propertySize,
      &propertySize,
      &peerClockDomain
    ),
    kAudioHardwareNoError,
    "peer clock-domain property failed"
  );
  if (firstClockDomain == 0U || peerClockDomain != firstClockDomain) {
    fail("route peers must advertise the same nonzero clock domain");
  }

  Float64 firstSample = 0;
  Float64 peerSample = 0;
  Float64 laterSample = 0;
  UInt64 firstHost = 0;
  UInt64 peerHost = 0;
  UInt64 laterHost = 0;
  UInt64 firstSeed = 0;
  UInt64 peerSeed = 0;
  UInt64 laterSeed = 0;
  expect_status(
    (*driver)->GetZeroTimeStamp(
      driver, firstDevice, firstClientID, &firstSample, &firstHost, &firstSeed
    ),
    kAudioHardwareNoError,
    "first shared-clock timestamp failed"
  );
  expect_status(
    (*driver)->GetZeroTimeStamp(
      driver, secondDevice, secondClientID, &peerSample, &peerHost, &peerSeed
    ),
    kAudioHardwareNoError,
    "peer shared-clock timestamp failed"
  );
  if (firstSeed == 0U || peerSeed != firstSeed) fail("route peers must share one nonzero clock seed");
  if (fabs(firstSample - peerSample) > 12288.0) fail("route peer sample clocks differ by more than one zero-timestamp period");
  if ((peerSample > firstSample && peerHost <= firstHost)
      || (peerSample < firstSample && peerHost >= firstHost)
      || (peerSample == firstSample && peerHost != firstHost)) {
    fail("route peer sample and host clocks are not coherent");
  }

  usleep(300000);
  expect_status(
    (*driver)->GetZeroTimeStamp(
      driver, firstDevice, firstClientID, &laterSample, &laterHost, &laterSeed
    ),
    kAudioHardwareNoError,
    "later shared-clock timestamp failed"
  );
  if (laterSample <= firstSample || laterHost <= firstHost) fail("shared clock did not advance monotonically with host time");
  if (laterSeed != firstSeed) fail("continuous shared clock unexpectedly changed seed");
}

static void exercise_route(
  AudioServerPlugInDriverRef driver,
  AudioObjectID producerDevice,
  AudioObjectID producerStream,
  UInt32 producerClientID,
  AudioObjectID consumerDevice,
  AudioObjectID consumerStream,
  UInt32 consumerClientID,
  Float32 offset
) {
  AudioServerPlugInClientInfo producer = client(producerClientID);
  AudioServerPlugInClientInfo consumer = client(consumerClientID);
  register_client(driver, producerDevice, &producer);
  register_client(driver, consumerDevice, &consumer);

  expect_status(
    (*driver)->StartIO(driver, producerDevice, producerClientID + 1000U),
    kAudioHardwareIllegalOperationError,
    "an unregistered client must not start a device"
  );
  start_client(driver, producerDevice, producerClientID);

  Boolean willDo = true;
  Boolean inPlace = true;
  expect_status(
    (*driver)->WillDoIOOperation(
      driver,
      producerDevice,
      producerClientID,
      kAudioServerPlugInIOOperationWriteMix,
      &willDo,
      &inPlace
    ),
    kAudioHardwareNoError,
    "WillDo before peer start failed"
  );
  if (!willDo || !inPlace) fail("WillDo must advertise the supported operation before StartIO");

  start_client(driver, consumerDevice, consumerClientID);
  /* Repeated StartIO for the exact owner is idempotent. */
  start_client(driver, consumerDevice, consumerClientID);
  exercise_shared_clock(
    driver,
    producerDevice,
    producerClientID,
    consumerDevice,
    consumerClientID
  );

  Float32 source[16];
  Float32 destination[16];
  const AudioServerPlugInIOCycleInfo cycle = { 0 };
  for (UInt32 index = 0; index < 16; index += 1) source[index] = offset + (Float32)index / 32.0F;
  memset(destination, 0x7f, sizeof(destination));

  expect_status(
    (*driver)->DoIOOperation(
      driver,
      producerDevice,
      producerStream,
      producerClientID,
      kAudioServerPlugInIOOperationWriteMix,
      8,
      &cycle,
      source,
      NULL
    ),
    kAudioHardwareNoError,
    "route producer write failed"
  );
  AudioServerPlugInClientInfo routeObserver = client(producerClientID + 5000U);
  register_client(driver, producerDevice, &routeObserver);
  remove_client(driver, producerDevice, &routeObserver);
  expect_status(
    (*driver)->DoIOOperation(
      driver,
      consumerDevice,
      consumerStream,
      consumerClientID,
      kAudioServerPlugInIOOperationReadInput,
      8,
      &cycle,
      destination,
      NULL
    ),
    kAudioHardwareNoError,
    "route consumer read failed"
  );
  for (UInt32 index = 0; index < 16; index += 1) {
    if (fabsf(source[index] - destination[index]) > 0.000001F) {
      fail("observer registration churn reset or corrupted in-flight route PCM");
    }
  }

  stress_epoch_transitions(
    driver,
    producerDevice,
    producerStream,
    producerClientID,
    consumerDevice,
    consumerStream,
    consumerClientID
  );

  expect_status(
    (*driver)->StopIO(driver, producerDevice, producerClientID + 1U),
    kAudioHardwareIllegalOperationError,
    "a non-owner must not stop a device"
  );
  stop_client(driver, producerDevice, producerClientID);
  memset(destination, 0x7f, sizeof(destination));
  expect_status(
    (*driver)->DoIOOperation(
      driver,
      consumerDevice,
      consumerStream,
      consumerClientID,
      kAudioServerPlugInIOOperationReadInput,
      8,
      &cycle,
      destination,
      NULL
    ),
    kAudioHardwareNoError,
    "a still-started input must continue with silence when its peer stops"
  );
  for (UInt32 index = 0; index < 16; index += 1) {
    if (destination[index] != 0.0F) fail("a stopped peer must yield silence");
  }

  start_client(driver, producerDevice, producerClientID);
  memset(destination, 0x7f, sizeof(destination));
  expect_status(
    (*driver)->DoIOOperation(
      driver,
      consumerDevice,
      consumerStream,
      consumerClientID,
      kAudioServerPlugInIOOperationReadInput,
      8,
      &cycle,
      destination,
      NULL
    ),
    kAudioHardwareNoError,
    "restarted route read failed"
  );
  for (UInt32 index = 0; index < 16; index += 1) {
    if (destination[index] != 0.0F) fail("new lifecycle epoch must not expose stale PCM");
  }

  /* Host-side client loss must force-stop and unregister the exact owner. */
  expect_status((*driver)->RemoveDeviceClient(driver, producerDevice, &producer), kAudioHardwareNoError, "started producer removal failed");
  expect_status((*driver)->RemoveDeviceClient(driver, producerDevice, &producer), kAudioHardwareNoError, "repeated exact removal must be idempotent");
  expect_status(
    (*driver)->StartIO(driver, producerDevice, producerClientID),
    kAudioHardwareIllegalOperationError,
    "a removed client must not restart without registration"
  );
  stop_client(driver, consumerDevice, consumerClientID);
  expect_status((*driver)->RemoveDeviceClient(driver, consumerDevice, &consumer), kAudioHardwareNoError, "consumer removal failed");
}

int main(int argc, const char *argv[]) {
  if (argc != 2) fail("expected a development-live driver binary path");
  void *bundle = dlopen(argv[1], RTLD_NOW | RTLD_LOCAL);
  if (!bundle) fail(dlerror());
  CortexFactory factory = (CortexFactory)dlsym(bundle, "CortexCallAudioFactory");
  if (!factory) fail("factory symbol is absent");
  AudioServerPlugInDriverRef driver = (AudioServerPlugInDriverRef)factory(kCFAllocatorDefault, kAudioServerPlugInTypeUUID);
  if (!driver || !*driver) fail("factory did not return a driver");
  const AudioServerPlugInHostInterface emptyHost = { 0 };
  expect_status((*driver)->Initialize(driver, &emptyHost), kAudioHardwareNoError, "Initialize failed");

  exercise_multi_client_registry(driver);

  exercise_route(
    driver,
    kCortexAIVoiceDeviceObject,
    kCortexAIVoiceOutputStreamObject,
    101,
    kCortexPhoneMicDeviceObject,
    kCortexPhoneMicInputStreamObject,
    201,
    0.1F
  );
  exercise_route(
    driver,
    kCortexCallOutputDeviceObject,
    kCortexCallOutputStreamObject,
    301,
    kCortexCallCaptureDeviceObject,
    kCortexCallCaptureInputStreamObject,
    401,
    0.6F
  );

  dlclose(bundle);
  puts("PASS: live driver accepts bounded observer registrations, enforces one exact started owner, shares one coherent monotonic clock, isolates two SPSC routes, resets PCM at every I/O epoch, survives callback/start-stop interleavings, and rejects wrong-client lifecycle calls.");
  return 0;
}
