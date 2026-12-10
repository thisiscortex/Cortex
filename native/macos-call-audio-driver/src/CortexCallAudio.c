/*
 * Cortex Call Audio -- clean-room Core Audio HAL virtual-device foundation.
 *
 * The default build intentionally only describes four virtual devices. It
 * refuses StartIO and has no transport, helper, process tap, network, or
 * Phone UI integration. An explicit live build enables a bounded local
 * SPSC bridge with exact AudioServerPlugIn client ownership and an ABA-proof
 * lifecycle epoch. See ../README.md before treating it as a release artifact.
 */

#include <CoreAudio/AudioHardware.h>
#include <CoreAudio/AudioServerPlugIn.h>
#include <CoreFoundation/CoreFoundation.h>
#include <AudioToolbox/AudioFormat.h>

#include <stdatomic.h>
#include <string.h>

#if defined(CORTEX_CALL_AUDIO_EXPERIMENTAL_IO) \
  || defined(CORTEX_CALL_AUDIO_EXPERIMENTAL_RING_CAPACITY_FRAMES)
#error "Legacy CORTEX_CALL_AUDIO_EXPERIMENTAL_* macros are forbidden"
#endif

#ifndef CORTEX_CALL_AUDIO_LIVE_IO
#define CORTEX_CALL_AUDIO_LIVE_IO 0
#endif

#if CORTEX_CALL_AUDIO_LIVE_IO != 0 && CORTEX_CALL_AUDIO_LIVE_IO != 1
#error "CORTEX_CALL_AUDIO_LIVE_IO must be 0 or 1"
#endif

#if CORTEX_CALL_AUDIO_LIVE_IO
#include <limits.h>
#include <mach/mach_time.h>
#include <pthread.h>
#include <sched.h>
#include <stdint.h>

#ifndef CORTEX_CALL_AUDIO_LIVE_RING_CAPACITY_FRAMES
#define CORTEX_CALL_AUDIO_LIVE_RING_CAPACITY_FRAMES 4096U
#endif

#if CORTEX_CALL_AUDIO_LIVE_RING_CAPACITY_FRAMES < 2U \
  || CORTEX_CALL_AUDIO_LIVE_RING_CAPACITY_FRAMES > 65536U \
  || (CORTEX_CALL_AUDIO_LIVE_RING_CAPACITY_FRAMES \
      & (CORTEX_CALL_AUDIO_LIVE_RING_CAPACITY_FRAMES - 1U)) != 0U
#error "CORTEX_CALL_AUDIO_LIVE_RING_CAPACITY_FRAMES must be a power of two from 2 through 65536"
#endif

/* The supported macOS CPU targets provide lock-free callback-path atomics. */
_Static_assert(ATOMIC_LLONG_LOCK_FREE == 2, "live SPSC positions require lock-free 64-bit atomics");
_Static_assert(ATOMIC_INT_LOCK_FREE == 2, "live client ownership requires lock-free 32-bit atomics");
#endif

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

static const Float64 kCortexSampleRate = 48000.0;
static const UInt32 kCortexZeroTimestampPeriod = 12288;
/* All four devices are driven by the same virtual monotonic clock grid. */
static const UInt32 kCortexClockDomain = 0x43545831U; /* 'CTX1' */

typedef struct CortexDeviceDescription {
  AudioObjectID deviceObject;
  AudioObjectID streamObject;
  AudioObjectPropertyScope streamScope;
  CFStringRef name;
  CFStringRef uid;
  CFStringRef modelUID;
  CFStringRef streamName;
  UInt32 streamDirection;
  UInt32 terminalType;
} CortexDeviceDescription;

static const CortexDeviceDescription kCortexDevices[] = {
  {
    kCortexAIVoiceDeviceObject,
    kCortexAIVoiceOutputStreamObject,
    kAudioObjectPropertyScopeOutput,
    CFSTR("Cortex AI Voice"),
    CFSTR("com.local.cortex.call-audio.ai-voice"),
    CFSTR("com.local.cortex.call-audio.ai-voice.model"),
    CFSTR("Cortex AI Voice Output"),
    0,
    kAudioStreamTerminalTypeSpeaker,
  },
  {
    kCortexPhoneMicDeviceObject,
    kCortexPhoneMicInputStreamObject,
    kAudioObjectPropertyScopeInput,
    CFSTR("Cortex Phone Mic"),
    CFSTR("com.local.cortex.call-audio.phone-mic"),
    CFSTR("com.local.cortex.call-audio.phone-mic.model"),
    CFSTR("Cortex Phone Mic Input"),
    1,
    kAudioStreamTerminalTypeMicrophone,
  },
  {
    kCortexCallOutputDeviceObject,
    kCortexCallOutputStreamObject,
    kAudioObjectPropertyScopeOutput,
    CFSTR("Cortex Call Output"),
    CFSTR("com.local.cortex.call-audio.call-output"),
    CFSTR("com.local.cortex.call-audio.call-output.model"),
    CFSTR("Cortex Call Output Stream"),
    0,
    kAudioStreamTerminalTypeSpeaker,
  },
  {
    kCortexCallCaptureDeviceObject,
    kCortexCallCaptureInputStreamObject,
    kAudioObjectPropertyScopeInput,
    CFSTR("Cortex Call Capture"),
    CFSTR("com.local.cortex.call-audio.call-capture"),
    CFSTR("com.local.cortex.call-audio.call-capture.model"),
    CFSTR("Cortex Call Capture Input"),
    1,
    kAudioStreamTerminalTypeMicrophone,
  },
};

static const AudioStreamBasicDescription kCortexPCMFormat = {
  .mSampleRate = 48000.0,
  .mFormatID = kAudioFormatLinearPCM,
  .mFormatFlags = kAudioFormatFlagIsFloat | kAudioFormatFlagIsPacked,
  .mBytesPerPacket = sizeof(Float32) * 2,
  .mFramesPerPacket = 1,
  .mBytesPerFrame = sizeof(Float32) * 2,
  .mChannelsPerFrame = 2,
  .mBitsPerChannel = sizeof(Float32) * 8,
  .mReserved = 0,
};

static const AudioStreamRangedDescription kCortexPCMRangedFormat = {
  .mFormat = {
    .mSampleRate = 48000.0,
    .mFormatID = kAudioFormatLinearPCM,
    .mFormatFlags = kAudioFormatFlagIsFloat | kAudioFormatFlagIsPacked,
    .mBytesPerPacket = sizeof(Float32) * 2,
    .mFramesPerPacket = 1,
    .mBytesPerFrame = sizeof(Float32) * 2,
    .mChannelsPerFrame = 2,
    .mBitsPerChannel = sizeof(Float32) * 8,
    .mReserved = 0,
  },
  .mSampleRateRange = { .mMinimum = 48000.0, .mMaximum = 48000.0 },
};

static const AudioValueRange kCortexSampleRateRange = {
  .mMinimum = 48000.0,
  .mMaximum = 48000.0,
};

static const AudioObjectID kCortexDeviceObjects[] = {
  kCortexAIVoiceDeviceObject,
  kCortexPhoneMicDeviceObject,
  kCortexCallOutputDeviceObject,
  kCortexCallCaptureDeviceObject,
};

static const UInt32 kCortexStereoChannels[] = { 1, 2 };

/*
 * A stream's active state is an enable bit owned by the stream object. It is
 * deliberately independent from StartIO/StopIO and DeviceIsRunning. Core
 * Audio expects a newly published stream to be active before any client can
 * start it, including in the default build that still refuses live I/O.
 */
static atomic_uint gCortexStreamIsActive[] = {
  ATOMIC_VAR_INIT(1U),
  ATOMIC_VAR_INIT(1U),
  ATOMIC_VAR_INIT(1U),
  ATOMIC_VAR_INIT(1U),
};
static AudioServerPlugInHostRef gCortexHost = NULL;

#if CORTEX_CALL_AUDIO_LIVE_IO
/*
 * Explicit compile-gated live bridge. AddDeviceClient tracks a bounded set of
 * Host clients per endpoint because Core Audio can register observers that do
 * not own I/O. Exactly one registered client may own started I/O on an
 * endpoint, and the callback path confirms that exact owner ID before touching
 * PCM. Adding or removing an observer does not perturb a running route.
 *
 * The lifecycle epoch is even while stable and odd while a control-path
 * transition is draining callbacks. Every transition advances to a new even
 * value and never reuses a generation. A callback increments the active lease
 * count and then rechecks the exact epoch and owners, so Stop/Remove cannot
 * reset the ring underneath a callback and a stop/start ABA cannot revive an
 * old lease. The control mutex is never acquired by an audio callback.
 */
enum {
  kCortexLiveChannels = 2,
  kCortexLiveRingCapacityFrames = CORTEX_CALL_AUDIO_LIVE_RING_CAPACITY_FRAMES,
  kCortexEndpointAIVoice = 0,
  kCortexEndpointPhoneMic = 1,
  kCortexEndpointCallOutput = 2,
  kCortexEndpointCallCapture = 3,
  kCortexEndpointCount = 4,
  kCortexMaxRegisteredClientsPerEndpoint = 64,
  kCortexStartedAIVoice = 1U << kCortexEndpointAIVoice,
  kCortexStartedPhoneMic = 1U << kCortexEndpointPhoneMic,
  kCortexStartedCallOutput = 1U << kCortexEndpointCallOutput,
  kCortexStartedCallCapture = 1U << kCortexEndpointCallCapture,
};

typedef struct CortexLiveSPSCRing {
  atomic_ullong writeFrame;
  atomic_ullong readFrame;
  Float32 frames[kCortexLiveRingCapacityFrames][kCortexLiveChannels];
} CortexLiveSPSCRing;

typedef struct CortexLiveClientRegistration {
  Boolean occupied;
  UInt32 clientID;
} CortexLiveClientRegistration;

typedef struct CortexLiveEndpointControl {
  CortexLiveClientRegistration registrations[kCortexMaxRegisteredClientsPerEndpoint];
  Boolean started;
  Boolean hasLastRemovedClient;
  UInt32 startedClientID;
  UInt32 lastRemovedClientID;
} CortexLiveEndpointControl;

typedef struct CortexLiveIOLease {
  UInt32 endpoint;
  unsigned long long epoch;
  Boolean held;
} CortexLiveIOLease;

static CortexLiveSPSCRing gCortexLivePlaybackRing;
static CortexLiveSPSCRing gCortexLiveCaptureRing;
static CortexLiveEndpointControl gCortexLiveEndpoints[kCortexEndpointCount];
static pthread_mutex_t gCortexLiveControlMutex = PTHREAD_MUTEX_INITIALIZER;
/* Epoch zero is never published; two is the first stable generation. */
static atomic_ullong gCortexLiveEpoch = ATOMIC_VAR_INIT(2ULL);
static atomic_uint gCortexLiveActiveIOCallbacks;
static atomic_uint gCortexLivePublishedOwners[kCortexEndpointCount];
static atomic_uint gCortexLiveStartedMask;
static atomic_ullong gCortexLiveClockAnchorHostTime;
static atomic_ullong gCortexLiveClockPeriodHostTime;
static atomic_flag gCortexLiveCallbackBusy[kCortexEndpointCount] = {
  ATOMIC_FLAG_INIT,
  ATOMIC_FLAG_INIT,
  ATOMIC_FLAG_INIT,
  ATOMIC_FLAG_INIT,
};

static UInt32 CortexLiveEndpointForDevice(AudioObjectID deviceObject) {
  switch (deviceObject) {
    case kCortexAIVoiceDeviceObject:
      return kCortexEndpointAIVoice;
    case kCortexPhoneMicDeviceObject:
      return kCortexEndpointPhoneMic;
    case kCortexCallOutputDeviceObject:
      return kCortexEndpointCallOutput;
    case kCortexCallCaptureDeviceObject:
      return kCortexEndpointCallCapture;
    default:
      return UINT32_MAX;
  }
}

static UInt32 CortexLiveStartedBit(UInt32 endpoint) {
  return 1U << endpoint;
}

static Boolean CortexLiveEpochIsStable(unsigned long long epoch) {
  return epoch != 0ULL && (epoch & 1ULL) == 0ULL;
}

static Boolean CortexLiveBridgeIsReadyForEndpoint(UInt32 endpoint) {
  if (endpoint >= kCortexEndpointCount) return false;
  const unsigned long long epoch = atomic_load_explicit(&gCortexLiveEpoch, memory_order_acquire);
  if (!CortexLiveEpochIsStable(epoch)) return false;
  const UInt32 startedBit = CortexLiveStartedBit(endpoint);
  if ((atomic_load_explicit(&gCortexLiveStartedMask, memory_order_acquire) & startedBit) == 0U) return false;
  return atomic_load_explicit(&gCortexLiveEpoch, memory_order_acquire) == epoch;
}

/* Called only while the transition gate denies every I/O callback. */
static void CortexLiveResetOneRing(CortexLiveSPSCRing *ring) {
  /* This runs in StartIO/StopIO, never the realtime callback. */
  memset(ring->frames, 0, sizeof(ring->frames));
  atomic_store_explicit(&ring->readFrame, 0, memory_order_relaxed);
  atomic_store_explicit(&ring->writeFrame, 0, memory_order_relaxed);
}

static void CortexLiveResetRings(void) {
  CortexLiveResetOneRing(&gCortexLivePlaybackRing);
  CortexLiveResetOneRing(&gCortexLiveCaptureRing);
}

/*
 * All four virtual devices share one monotonic clock grid. Timestamp polling
 * never advances the clock: the current host time selects the next zero-time
 * boundary. This keeps route peers coherent even when Core Audio polls them
 * in a different order or at different frequencies.
 */
static UInt64 CortexLiveClockPeriodHostTime(void) {
  UInt64 period = atomic_load_explicit(&gCortexLiveClockPeriodHostTime, memory_order_acquire);
  if (period != 0U) return period;

  mach_timebase_info_data_t timebase = { 0 };
  if (mach_timebase_info(&timebase) != KERN_SUCCESS || timebase.numer == 0U || timebase.denom == 0U) {
    return 0U;
  }
  const long double hostTicksPerSecond = 1000000000.0L
    * (long double)timebase.denom / (long double)timebase.numer;
  const long double computed = hostTicksPerSecond
    * (long double)kCortexZeroTimestampPeriod / (long double)kCortexSampleRate;
  if (computed < 1.0L || computed > (long double)ULLONG_MAX) return 0U;
  const UInt64 candidate = (UInt64)(computed + 0.5L);
  UInt64 expected = 0U;
  if (atomic_compare_exchange_strong_explicit(
        &gCortexLiveClockPeriodHostTime,
        &expected,
        candidate,
        memory_order_release,
        memory_order_acquire)) {
    return candidate;
  }
  return expected;
}

static UInt64 CortexLiveClockAnchorHostTime(UInt64 now) {
  UInt64 anchor = atomic_load_explicit(&gCortexLiveClockAnchorHostTime, memory_order_acquire);
  if (anchor != 0U) return anchor;
  UInt64 expected = 0U;
  if (atomic_compare_exchange_strong_explicit(
        &gCortexLiveClockAnchorHostTime,
        &expected,
        now,
        memory_order_release,
        memory_order_acquire)) {
    return now;
  }
  return expected;
}

static void CortexLiveWaitForActiveIO(void) {
  while (atomic_load_explicit(&gCortexLiveActiveIOCallbacks, memory_order_acquire) != 0U) {
    sched_yield();
  }
}

static OSStatus CortexLivePublishControlState(void) {
  unsigned long long epoch = atomic_load_explicit(&gCortexLiveEpoch, memory_order_relaxed);
  if (!CortexLiveEpochIsStable(epoch) || epoch > ULLONG_MAX - 2ULL) {
    atomic_store_explicit(&gCortexLiveEpoch, ULLONG_MAX, memory_order_release);
    return kAudioHardwareIllegalOperationError;
  }

  atomic_store_explicit(&gCortexLiveEpoch, epoch + 1ULL, memory_order_release);
  CortexLiveWaitForActiveIO();
  CortexLiveResetRings();

  UInt32 startedMask = 0;
  for (UInt32 endpoint = 0; endpoint < kCortexEndpointCount; endpoint += 1) {
    const CortexLiveEndpointControl *control = &gCortexLiveEndpoints[endpoint];
    atomic_store_explicit(
      &gCortexLivePublishedOwners[endpoint],
      control->started ? control->startedClientID : 0U,
      memory_order_relaxed
    );
    if (control->started) startedMask |= CortexLiveStartedBit(endpoint);
    atomic_flag_clear_explicit(&gCortexLiveCallbackBusy[endpoint], memory_order_relaxed);
  }
  atomic_store_explicit(&gCortexLiveStartedMask, startedMask, memory_order_relaxed);
  atomic_store_explicit(&gCortexLiveEpoch, epoch + 2ULL, memory_order_release);
  return kAudioHardwareNoError;
}

static Boolean CortexLiveClientIsReady(AudioObjectID deviceObject, UInt32 clientID) {
  const UInt32 endpoint = CortexLiveEndpointForDevice(deviceObject);
  if (endpoint == UINT32_MAX) return false;
  const unsigned long long epoch = atomic_load_explicit(&gCortexLiveEpoch, memory_order_acquire);
  if (!CortexLiveEpochIsStable(epoch)) return false;
  const UInt32 startedBit = CortexLiveStartedBit(endpoint);
  if ((atomic_load_explicit(&gCortexLiveStartedMask, memory_order_acquire) & startedBit) == 0U) return false;
  if (atomic_load_explicit(&gCortexLivePublishedOwners[endpoint], memory_order_relaxed) != clientID) return false;
  return atomic_load_explicit(&gCortexLiveEpoch, memory_order_acquire) == epoch;
}

static Boolean CortexLiveAcquireBridgeIO(
  AudioObjectID deviceObject,
  UInt32 clientID,
  CortexLiveIOLease *lease
) {
  if (!lease) return false;
  lease->held = false;
  const UInt32 endpoint = CortexLiveEndpointForDevice(deviceObject);
  if (endpoint == UINT32_MAX) return false;

  const unsigned long long epoch = atomic_load_explicit(&gCortexLiveEpoch, memory_order_acquire);
  if (!CortexLiveEpochIsStable(epoch)) return false;
  const UInt32 startedBit = CortexLiveStartedBit(endpoint);
  if ((atomic_load_explicit(&gCortexLiveStartedMask, memory_order_acquire) & startedBit) == 0U) return false;
  if (atomic_load_explicit(&gCortexLivePublishedOwners[endpoint], memory_order_relaxed) != clientID) return false;

  atomic_fetch_add_explicit(&gCortexLiveActiveIOCallbacks, 1U, memory_order_acquire);
  if (atomic_load_explicit(&gCortexLiveEpoch, memory_order_acquire) != epoch
      || (atomic_load_explicit(&gCortexLiveStartedMask, memory_order_acquire) & startedBit) == 0U
      || atomic_load_explicit(&gCortexLivePublishedOwners[endpoint], memory_order_relaxed) != clientID) {
    atomic_fetch_sub_explicit(&gCortexLiveActiveIOCallbacks, 1U, memory_order_release);
    return false;
  }

  if (atomic_flag_test_and_set_explicit(&gCortexLiveCallbackBusy[endpoint], memory_order_acquire)) {
    atomic_fetch_sub_explicit(&gCortexLiveActiveIOCallbacks, 1U, memory_order_release);
    return false;
  }

  lease->endpoint = endpoint;
  lease->epoch = epoch;
  lease->held = true;
  return true;
}

static void CortexLiveReleaseBridgeIO(CortexLiveIOLease *lease) {
  if (!lease || !lease->held) return;
  atomic_flag_clear_explicit(&gCortexLiveCallbackBusy[lease->endpoint], memory_order_release);
  atomic_fetch_sub_explicit(&gCortexLiveActiveIOCallbacks, 1U, memory_order_release);
  lease->held = false;
}

static CortexLiveClientRegistration *CortexLiveFindRegistration(
  CortexLiveEndpointControl *control,
  UInt32 clientID
) {
  if (!control) return NULL;
  for (UInt32 index = 0; index < kCortexMaxRegisteredClientsPerEndpoint; index += 1) {
    CortexLiveClientRegistration *registration = &control->registrations[index];
    if (registration->occupied && registration->clientID == clientID) return registration;
  }
  return NULL;
}

static CortexLiveClientRegistration *CortexLiveFindFreeRegistration(
  CortexLiveEndpointControl *control
) {
  if (!control) return NULL;
  for (UInt32 index = 0; index < kCortexMaxRegisteredClientsPerEndpoint; index += 1) {
    CortexLiveClientRegistration *registration = &control->registrations[index];
    if (!registration->occupied) return registration;
  }
  return NULL;
}

static OSStatus CortexLiveAddClient(AudioObjectID deviceObject, UInt32 clientID) {
  const UInt32 endpoint = CortexLiveEndpointForDevice(deviceObject);
  if (endpoint == UINT32_MAX) return kAudioHardwareBadDeviceError;
  pthread_mutex_lock(&gCortexLiveControlMutex);
  CortexLiveEndpointControl *control = &gCortexLiveEndpoints[endpoint];
  OSStatus status = kAudioHardwareNoError;
  CortexLiveClientRegistration *registration = CortexLiveFindRegistration(control, clientID);
  if (registration) {
    /* The Host can repeat registration notifications; keep them idempotent. */
  } else if (!(registration = CortexLiveFindFreeRegistration(control))) {
    status = kAudioHardwareIllegalOperationError;
  } else {
    registration->occupied = true;
    registration->clientID = clientID;
    control->hasLastRemovedClient = false;
  }
  pthread_mutex_unlock(&gCortexLiveControlMutex);
  return status;
}

static OSStatus CortexLiveRemoveClient(AudioObjectID deviceObject, UInt32 clientID) {
  const UInt32 endpoint = CortexLiveEndpointForDevice(deviceObject);
  if (endpoint == UINT32_MAX) return kAudioHardwareBadDeviceError;
  pthread_mutex_lock(&gCortexLiveControlMutex);
  CortexLiveEndpointControl *control = &gCortexLiveEndpoints[endpoint];
  OSStatus status = kAudioHardwareNoError;
  CortexLiveClientRegistration *registration = CortexLiveFindRegistration(control, clientID);
  if (!registration) {
    status = control->hasLastRemovedClient && control->lastRemovedClientID == clientID
      ? kAudioHardwareNoError
      : kAudioHardwareIllegalOperationError;
  } else {
    const Boolean removedStartedOwner = control->started && control->startedClientID == clientID;
    registration->occupied = false;
    registration->clientID = 0U;
    control->hasLastRemovedClient = true;
    control->lastRemovedClientID = clientID;
    if (control->startedClientID == clientID) {
      control->started = false;
      control->startedClientID = 0U;
    }
    if (removedStartedOwner) {
      status = CortexLivePublishControlState();
    }
  }
  pthread_mutex_unlock(&gCortexLiveControlMutex);
  return status;
}

static OSStatus CortexLiveStartDevice(AudioObjectID deviceObject, UInt32 clientID) {
  const UInt32 endpoint = CortexLiveEndpointForDevice(deviceObject);
  if (endpoint == UINT32_MAX) return kAudioHardwareBadDeviceError;
  pthread_mutex_lock(&gCortexLiveControlMutex);
  CortexLiveEndpointControl *control = &gCortexLiveEndpoints[endpoint];
  OSStatus status = kAudioHardwareNoError;
  if (!CortexLiveFindRegistration(control, clientID)) {
    status = kAudioHardwareIllegalOperationError;
  } else if (!control->started) {
    control->started = true;
    control->startedClientID = clientID;
    status = CortexLivePublishControlState();
  } else if (control->startedClientID != clientID) {
    status = kAudioHardwareIllegalOperationError;
  }
  pthread_mutex_unlock(&gCortexLiveControlMutex);
  return status;
}

static OSStatus CortexLiveStopDevice(AudioObjectID deviceObject, UInt32 clientID) {
  const UInt32 endpoint = CortexLiveEndpointForDevice(deviceObject);
  if (endpoint == UINT32_MAX) return kAudioHardwareBadDeviceError;
  pthread_mutex_lock(&gCortexLiveControlMutex);
  CortexLiveEndpointControl *control = &gCortexLiveEndpoints[endpoint];
  OSStatus status = kAudioHardwareNoError;
  if (!CortexLiveFindRegistration(control, clientID)
      || control->startedClientID != clientID) {
    status = kAudioHardwareIllegalOperationError;
  } else if (control->started) {
    control->started = false;
    status = CortexLivePublishControlState();
  }
  pthread_mutex_unlock(&gCortexLiveControlMutex);
  return status;
}

static Boolean CortexLiveSupportsIOOperation(AudioObjectID deviceObject, UInt32 operationID) {
  return (deviceObject == kCortexAIVoiceDeviceObject && operationID == kAudioServerPlugInIOOperationWriteMix)
    || (deviceObject == kCortexPhoneMicDeviceObject && operationID == kAudioServerPlugInIOOperationReadInput)
    || (deviceObject == kCortexCallOutputDeviceObject && operationID == kAudioServerPlugInIOOperationWriteMix)
    || (deviceObject == kCortexCallCaptureDeviceObject && operationID == kAudioServerPlugInIOOperationReadInput);
}

/* Returns the number of source frames accepted. Full rings drop newest data. */
static UInt32 CortexLiveWriteMix(
  CortexLiveSPSCRing *ring,
  const Float32 *source,
  UInt32 frameCount
) {
  if (!ring || !source || frameCount == 0) return 0;

  const unsigned long long readFrame = atomic_load_explicit(&ring->readFrame, memory_order_acquire);
  const unsigned long long writeFrame = atomic_load_explicit(&ring->writeFrame, memory_order_relaxed);
  const unsigned long long usedFrames = writeFrame - readFrame;
  if (usedFrames > kCortexLiveRingCapacityFrames) return 0;

  const UInt32 availableFrames = (UInt32)(kCortexLiveRingCapacityFrames - usedFrames);
  const UInt32 acceptedFrames = frameCount < availableFrames ? frameCount : availableFrames;
  for (UInt32 frame = 0; frame < acceptedFrames; frame += 1) {
    const UInt32 slot = (UInt32)((writeFrame + frame) & (kCortexLiveRingCapacityFrames - 1U));
    ring->frames[slot][0] = source[(size_t)frame * kCortexLiveChannels];
    ring->frames[slot][1] = source[(size_t)frame * kCortexLiveChannels + 1U];
  }

  /* Publish only fully written frames to the single consumer. */
  atomic_store_explicit(&ring->writeFrame, writeFrame + acceptedFrames, memory_order_release);
  return acceptedFrames;
}

/* Zero-fills an underflow and returns the number of ring frames consumed. */
static UInt32 CortexLiveReadInput(
  CortexLiveSPSCRing *ring,
  Float32 *destination,
  UInt32 frameCount
) {
  if (!ring || !destination || frameCount == 0) return 0;

  memset(
    destination,
    0,
    (size_t)frameCount * kCortexLiveChannels * sizeof(Float32)
  );

  const unsigned long long writeFrame = atomic_load_explicit(&ring->writeFrame, memory_order_acquire);
  const unsigned long long readFrame = atomic_load_explicit(&ring->readFrame, memory_order_relaxed);
  const unsigned long long availableFrames = writeFrame - readFrame;
  if (availableFrames > kCortexLiveRingCapacityFrames) return 0;

  const UInt32 consumedFrames = frameCount < availableFrames ? frameCount : (UInt32)availableFrames;
  for (UInt32 frame = 0; frame < consumedFrames; frame += 1) {
    const UInt32 slot = (UInt32)((readFrame + frame) & (kCortexLiveRingCapacityFrames - 1U));
    destination[(size_t)frame * kCortexLiveChannels] = ring->frames[slot][0];
    destination[(size_t)frame * kCortexLiveChannels + 1U] = ring->frames[slot][1];
  }

  /* Release consumed slots only after their samples have been copied. */
  atomic_store_explicit(&ring->readFrame, readFrame + consumedFrames, memory_order_release);
  return consumedFrames;
}
#endif

static const CortexDeviceDescription *CortexDeviceForObject(AudioObjectID objectID) {
  for (size_t index = 0; index < sizeof(kCortexDevices) / sizeof(kCortexDevices[0]); index += 1) {
    if (kCortexDevices[index].deviceObject == objectID) return &kCortexDevices[index];
  }
  return NULL;
}

static const CortexDeviceDescription *CortexDeviceForStream(AudioObjectID objectID) {
  for (size_t index = 0; index < sizeof(kCortexDevices) / sizeof(kCortexDevices[0]); index += 1) {
    if (kCortexDevices[index].streamObject == objectID) return &kCortexDevices[index];
  }
  return NULL;
}

static size_t CortexDeviceIndex(const CortexDeviceDescription *device) {
  if (!device) return sizeof(kCortexDevices) / sizeof(kCortexDevices[0]);
  return (size_t)(device - kCortexDevices);
}

static Boolean CortexScopeIs(
  const AudioObjectPropertyAddress *address,
  AudioObjectPropertyScope scope
) {
  return address->mScope == scope || address->mScope == kAudioObjectPropertyScopeWildcard;
}

static Boolean CortexScopeIsDeviceObjectTreeScope(const AudioObjectPropertyAddress *address) {
  return address->mScope == kAudioObjectPropertyScopeGlobal
    || address->mScope == kAudioObjectPropertyScopeInput
    || address->mScope == kAudioObjectPropertyScopeOutput
    || address->mScope == kAudioObjectPropertyScopeWildcard;
}

static OSStatus CortexClassQualifierIncludes(
  UInt32 qualifierSize,
  const void *qualifierData,
  AudioClassID objectClass,
  Boolean *outIncludes
) {
  if (!outIncludes) return kAudioHardwareIllegalOperationError;
  if (qualifierSize == 0) {
    *outIncludes = true;
    return kAudioHardwareNoError;
  }
  if (!qualifierData || qualifierSize % sizeof(AudioClassID) != 0) {
    return kAudioHardwareBadPropertySizeError;
  }

  *outIncludes = false;
  const AudioClassID *classes = (const AudioClassID *)qualifierData;
  const UInt32 classCount = qualifierSize / sizeof(AudioClassID);
  for (UInt32 index = 0; index < classCount; index += 1) {
    if (classes[index] == kAudioObjectClassID || classes[index] == objectClass) {
      *outIncludes = true;
      break;
    }
  }
  return kAudioHardwareNoError;
}

static OSStatus CortexOwnedObjectCount(
  AudioObjectID ownerObject,
  const AudioObjectPropertyAddress *address,
  UInt32 qualifierSize,
  const void *qualifierData,
  UInt32 *outCount
) {
  if (!address || !outCount) return kAudioHardwareIllegalOperationError;
  *outCount = 0;

  AudioClassID ownedClass = kAudioObjectClassID;
  UInt32 unfilteredCount = 0;
  if (ownerObject == kAudioObjectPlugInObject) {
    if (!CortexScopeIs(address, kAudioObjectPropertyScopeGlobal)) {
      return kAudioHardwareUnknownPropertyError;
    }
    ownedClass = kAudioDeviceClassID;
    unfilteredCount = (UInt32)(sizeof(kCortexDeviceObjects) / sizeof(kCortexDeviceObjects[0]));
  } else {
    const CortexDeviceDescription *device = CortexDeviceForObject(ownerObject);
    if (device) {
      if (!CortexScopeIsDeviceObjectTreeScope(address)) {
        return kAudioHardwareUnknownPropertyError;
      }
      ownedClass = kAudioStreamClassID;
      if (address->mScope == kAudioObjectPropertyScopeGlobal
          || address->mScope == kAudioObjectPropertyScopeWildcard
          || address->mScope == device->streamScope) {
        unfilteredCount = 1;
      }
    } else if (CortexDeviceForStream(ownerObject)) {
      if (!CortexScopeIs(address, kAudioObjectPropertyScopeGlobal)) {
        return kAudioHardwareUnknownPropertyError;
      }
      ownedClass = kAudioObjectClassID;
      unfilteredCount = 0;
    } else {
      return kAudioHardwareBadObjectError;
    }
  }

  Boolean qualifierIncludes = false;
  const OSStatus qualifierStatus = CortexClassQualifierIncludes(
    qualifierSize,
    qualifierData,
    ownedClass,
    &qualifierIncludes
  );
  if (qualifierStatus != kAudioHardwareNoError) return qualifierStatus;
  *outCount = qualifierIncludes ? unfilteredCount : 0;
  return kAudioHardwareNoError;
}

static OSStatus CortexWriteObjectList(
  UInt32 inDataSize,
  UInt32 *outDataSize,
  void *outData,
  const AudioObjectID *objects,
  UInt32 objectCount
) {
  if (!outDataSize) return kAudioHardwareIllegalOperationError;
  UInt32 objectsToWrite = inDataSize / sizeof(AudioObjectID);
  if (objectsToWrite > objectCount) objectsToWrite = objectCount;
  if (objectsToWrite > 0 && (!outData || !objects)) return kAudioHardwareIllegalOperationError;
  if (objectsToWrite > 0) {
    memcpy(outData, objects, (size_t)objectsToWrite * sizeof(AudioObjectID));
  }
  *outDataSize = objectsToWrite * sizeof(AudioObjectID);
  return kAudioHardwareNoError;
}

static Boolean CortexAddressHasScope(const AudioObjectPropertyAddress *address, AudioObjectPropertyScope scope) {
  return CortexScopeIs(address, scope);
}

static Boolean CortexHasPlugInProperty(const AudioObjectPropertyAddress *address) {
  if (!CortexAddressHasScope(address, kAudioObjectPropertyScopeGlobal)) return false;
  switch (address->mSelector) {
    case kAudioObjectPropertyBaseClass:
    case kAudioObjectPropertyClass:
    case kAudioObjectPropertyOwner:
    case kAudioObjectPropertyName:
    case kAudioObjectPropertyManufacturer:
    case kAudioObjectPropertyOwnedObjects:
    case kAudioPlugInPropertyBundleID:
    case kAudioPlugInPropertyDeviceList:
    case kAudioPlugInPropertyTranslateUIDToDevice:
      return true;
    default:
      return false;
  }
}

static Boolean CortexHasDeviceProperty(
  const CortexDeviceDescription *device,
  const AudioObjectPropertyAddress *address
) {
  if (!device) return false;
  if (address->mSelector == kAudioObjectPropertyOwnedObjects) {
    return CortexScopeIsDeviceObjectTreeScope(address);
  }
  if (address->mSelector == kAudioDevicePropertyStreams) {
    return CortexAddressHasScope(address, device->streamScope);
  }
  if (address->mSelector == kAudioDevicePropertyLatency
      || address->mSelector == kAudioDevicePropertySafetyOffset
      || address->mSelector == kAudioDevicePropertyDeviceCanBeDefaultDevice) {
    return CortexAddressHasScope(address, device->streamScope);
  }
  if (!CortexAddressHasScope(address, kAudioObjectPropertyScopeGlobal)) return false;
  switch (address->mSelector) {
    case kAudioObjectPropertyBaseClass:
    case kAudioObjectPropertyClass:
    case kAudioObjectPropertyOwner:
    case kAudioObjectPropertyName:
    case kAudioObjectPropertyModelName:
    case kAudioObjectPropertyManufacturer:
    case kAudioDevicePropertyDeviceUID:
    case kAudioDevicePropertyModelUID:
    case kAudioDevicePropertyTransportType:
    case kAudioDevicePropertyRelatedDevices:
    case kAudioDevicePropertyClockDomain:
    case kAudioDevicePropertyDeviceIsAlive:
    case kAudioDevicePropertyDeviceIsRunning:
    case kAudioDevicePropertyDeviceCanBeDefaultSystemDevice:
    case kAudioObjectPropertyControlList:
    case kAudioDevicePropertyNominalSampleRate:
    case kAudioDevicePropertyAvailableNominalSampleRates:
    case kAudioDevicePropertyIsHidden:
    case kAudioDevicePropertyPreferredChannelsForStereo:
    case kAudioDevicePropertyZeroTimeStampPeriod:
    case kAudioDevicePropertyClockAlgorithm:
    case kAudioDevicePropertyClockIsStable:
      return true;
    default:
      return false;
  }
}

static Boolean CortexHasStreamProperty(
  const CortexDeviceDescription *device,
  const AudioObjectPropertyAddress *address
) {
  if (!device) return false;
  if (address->mSelector == kAudioObjectPropertyOwnedObjects) {
    return CortexAddressHasScope(address, kAudioObjectPropertyScopeGlobal);
  }
  if (!CortexAddressHasScope(address, kAudioObjectPropertyScopeGlobal)) return false;
  switch (address->mSelector) {
    case kAudioObjectPropertyBaseClass:
    case kAudioObjectPropertyClass:
    case kAudioObjectPropertyOwner:
    case kAudioObjectPropertyName:
    case kAudioObjectPropertyManufacturer:
    case kAudioObjectPropertyOwnedObjects:
    case kAudioStreamPropertyIsActive:
    case kAudioStreamPropertyDirection:
    case kAudioStreamPropertyTerminalType:
    case kAudioStreamPropertyStartingChannel:
    case kAudioStreamPropertyLatency:
    case kAudioStreamPropertyVirtualFormat:
    case kAudioStreamPropertyAvailableVirtualFormats:
    case kAudioStreamPropertyPhysicalFormat:
    case kAudioStreamPropertyAvailablePhysicalFormats:
      return true;
    default:
      return false;
  }
}

static Boolean CortexObjectHasProperty(AudioObjectID objectID, const AudioObjectPropertyAddress *address) {
  if (!address) return false;
  if (objectID == kAudioObjectPlugInObject) return CortexHasPlugInProperty(address);
  const CortexDeviceDescription *device = CortexDeviceForObject(objectID);
  if (device) return CortexHasDeviceProperty(device, address);
  return CortexHasStreamProperty(CortexDeviceForStream(objectID), address);
}

static OSStatus CortexWriteData(
  UInt32 inDataSize,
  UInt32 *outDataSize,
  void *outData,
  const void *source,
  UInt32 sourceSize
) {
  if (!outDataSize || !outData || inDataSize < sourceSize) return kAudioHardwareBadPropertySizeError;
  memcpy(outData, source, sourceSize);
  *outDataSize = sourceSize;
  return kAudioHardwareNoError;
}

static OSStatus CortexWriteString(UInt32 inDataSize, UInt32 *outDataSize, void *outData, CFStringRef value) {
  if (!outDataSize || !outData || inDataSize < sizeof(CFStringRef)) return kAudioHardwareBadPropertySizeError;
  CFRetain(value);
  *((CFStringRef *)outData) = value;
  *outDataSize = sizeof(CFStringRef);
  return kAudioHardwareNoError;
}

static OSStatus CortexPropertyDataSize(
  AudioObjectID objectID,
  const AudioObjectPropertyAddress *address,
  UInt32 qualifierSize,
  const void *qualifierData,
  UInt32 *outDataSize
) {
  if (!outDataSize || !CortexObjectHasProperty(objectID, address)) return kAudioHardwareUnknownPropertyError;
  const CortexDeviceDescription *device = CortexDeviceForObject(objectID);

  switch (address->mSelector) {
    case kAudioObjectPropertyBaseClass:
    case kAudioObjectPropertyClass:
    case kAudioObjectPropertyOwner:
    case kAudioDevicePropertyTransportType:
    case kAudioDevicePropertyClockDomain:
    case kAudioDevicePropertyDeviceIsAlive:
    case kAudioDevicePropertyDeviceIsRunning:
    case kAudioDevicePropertyDeviceCanBeDefaultDevice:
    case kAudioDevicePropertyDeviceCanBeDefaultSystemDevice:
    case kAudioDevicePropertyLatency:
    case kAudioDevicePropertySafetyOffset:
    case kAudioDevicePropertyZeroTimeStampPeriod:
    case kAudioDevicePropertyClockAlgorithm:
    case kAudioDevicePropertyClockIsStable:
    case kAudioDevicePropertyIsHidden:
    case kAudioStreamPropertyIsActive:
    case kAudioStreamPropertyDirection:
    case kAudioStreamPropertyTerminalType:
    case kAudioStreamPropertyStartingChannel:
      *outDataSize = sizeof(UInt32);
      return kAudioHardwareNoError;
    case kAudioObjectPropertyName:
    case kAudioObjectPropertyModelName:
    case kAudioObjectPropertyManufacturer:
    case kAudioPlugInPropertyBundleID:
    case kAudioDevicePropertyDeviceUID:
    case kAudioDevicePropertyModelUID:
      *outDataSize = sizeof(CFStringRef);
      return kAudioHardwareNoError;
    case kAudioObjectPropertyOwnedObjects: {
      UInt32 objectCount = 0;
      const OSStatus status = CortexOwnedObjectCount(
        objectID,
        address,
        qualifierSize,
        qualifierData,
        &objectCount
      );
      if (status != kAudioHardwareNoError) return status;
      *outDataSize = objectCount * sizeof(AudioObjectID);
      return kAudioHardwareNoError;
    }
    case kAudioPlugInPropertyDeviceList:
      *outDataSize = sizeof(kCortexDeviceObjects);
      return kAudioHardwareNoError;
    case kAudioPlugInPropertyTranslateUIDToDevice:
      *outDataSize = sizeof(AudioObjectID);
      return kAudioHardwareNoError;
    case kAudioDevicePropertyRelatedDevices:
      *outDataSize = sizeof(AudioObjectID);
      return kAudioHardwareNoError;
    case kAudioObjectPropertyControlList:
      *outDataSize = 0;
      return kAudioHardwareNoError;
    case kAudioDevicePropertyStreams:
      *outDataSize = device ? sizeof(AudioObjectID) : 0;
      return kAudioHardwareNoError;
    case kAudioDevicePropertyNominalSampleRate:
      *outDataSize = sizeof(Float64);
      return kAudioHardwareNoError;
    case kAudioDevicePropertyAvailableNominalSampleRates:
      *outDataSize = sizeof(AudioValueRange);
      return kAudioHardwareNoError;
    case kAudioDevicePropertyPreferredChannelsForStereo:
      *outDataSize = sizeof(kCortexStereoChannels);
      return kAudioHardwareNoError;
    case kAudioStreamPropertyVirtualFormat:
    case kAudioStreamPropertyPhysicalFormat:
      *outDataSize = sizeof(AudioStreamBasicDescription);
      return kAudioHardwareNoError;
    case kAudioStreamPropertyAvailableVirtualFormats:
    case kAudioStreamPropertyAvailablePhysicalFormats:
      *outDataSize = sizeof(AudioStreamRangedDescription);
      return kAudioHardwareNoError;
    default:
      return kAudioHardwareUnknownPropertyError;
  }
}

static OSStatus CortexPlugInPropertyData(
  const AudioObjectPropertyAddress *address,
  UInt32 qualifierSize,
  const void *qualifierData,
  UInt32 inDataSize,
  UInt32 *outDataSize,
  void *outData
) {
  switch (address->mSelector) {
    case kAudioObjectPropertyBaseClass: {
      const AudioClassID value = kAudioObjectClassID;
      return CortexWriteData(inDataSize, outDataSize, outData, &value, sizeof(value));
    }
    case kAudioObjectPropertyClass: {
      const AudioClassID value = kAudioPlugInClassID;
      return CortexWriteData(inDataSize, outDataSize, outData, &value, sizeof(value));
    }
    case kAudioObjectPropertyOwner: {
      const AudioObjectID value = kAudioObjectUnknown;
      return CortexWriteData(inDataSize, outDataSize, outData, &value, sizeof(value));
    }
    case kAudioObjectPropertyName:
      return CortexWriteString(inDataSize, outDataSize, outData, CFSTR("Cortex Call Audio"));
    case kAudioObjectPropertyManufacturer:
      return CortexWriteString(inDataSize, outDataSize, outData, CFSTR("Cortex"));
    case kAudioObjectPropertyOwnedObjects: {
      UInt32 objectCount = 0;
      const OSStatus status = CortexOwnedObjectCount(
        kAudioObjectPlugInObject,
        address,
        qualifierSize,
        qualifierData,
        &objectCount
      );
      if (status != kAudioHardwareNoError) return status;
      return CortexWriteObjectList(
        inDataSize,
        outDataSize,
        outData,
        kCortexDeviceObjects,
        objectCount
      );
    }
    case kAudioPlugInPropertyDeviceList:
      return CortexWriteData(inDataSize, outDataSize, outData, kCortexDeviceObjects, sizeof(kCortexDeviceObjects));
    case kAudioPlugInPropertyBundleID:
      return CortexWriteString(inDataSize, outDataSize, outData, CFSTR("com.local.cortex.call-audio"));
    case kAudioPlugInPropertyTranslateUIDToDevice: {
      if (!qualifierData || qualifierSize != sizeof(CFStringRef)) return kAudioHardwareBadPropertySizeError;
      const CFStringRef uid = *((const CFStringRef *)qualifierData);
      AudioObjectID value = kAudioObjectUnknown;
      for (size_t index = 0; index < sizeof(kCortexDevices) / sizeof(kCortexDevices[0]); index += 1) {
        if (uid && CFEqual(uid, kCortexDevices[index].uid)) value = kCortexDevices[index].deviceObject;
      }
      return CortexWriteData(inDataSize, outDataSize, outData, &value, sizeof(value));
    }
    default:
      return kAudioHardwareUnknownPropertyError;
  }
}

static OSStatus CortexDevicePropertyData(
  const CortexDeviceDescription *device,
  const AudioObjectPropertyAddress *address,
  UInt32 qualifierSize,
  const void *qualifierData,
  UInt32 inDataSize,
  UInt32 *outDataSize,
  void *outData
) {
  if (!device) return kAudioHardwareBadDeviceError;
  switch (address->mSelector) {
    case kAudioObjectPropertyBaseClass: {
      const AudioClassID value = kAudioObjectClassID;
      return CortexWriteData(inDataSize, outDataSize, outData, &value, sizeof(value));
    }
    case kAudioObjectPropertyClass: {
      const AudioClassID value = kAudioDeviceClassID;
      return CortexWriteData(inDataSize, outDataSize, outData, &value, sizeof(value));
    }
    case kAudioObjectPropertyOwner: {
      const AudioObjectID value = kAudioObjectPlugInObject;
      return CortexWriteData(inDataSize, outDataSize, outData, &value, sizeof(value));
    }
    case kAudioObjectPropertyName:
      return CortexWriteString(inDataSize, outDataSize, outData, device->name);
    case kAudioObjectPropertyModelName:
      return CortexWriteString(inDataSize, outDataSize, outData, CFSTR("Cortex Call Audio"));
    case kAudioObjectPropertyManufacturer:
      return CortexWriteString(inDataSize, outDataSize, outData, CFSTR("Cortex"));
    case kAudioObjectPropertyOwnedObjects: {
      UInt32 objectCount = 0;
      const OSStatus status = CortexOwnedObjectCount(
        device->deviceObject,
        address,
        qualifierSize,
        qualifierData,
        &objectCount
      );
      if (status != kAudioHardwareNoError) return status;
      return CortexWriteObjectList(
        inDataSize,
        outDataSize,
        outData,
        &device->streamObject,
        objectCount
      );
    }
    case kAudioDevicePropertyDeviceUID:
      return CortexWriteString(inDataSize, outDataSize, outData, device->uid);
    case kAudioDevicePropertyModelUID:
      return CortexWriteString(inDataSize, outDataSize, outData, device->modelUID);
    case kAudioDevicePropertyTransportType: {
      const UInt32 value = kAudioDeviceTransportTypeVirtual;
      return CortexWriteData(inDataSize, outDataSize, outData, &value, sizeof(value));
    }
    case kAudioDevicePropertyRelatedDevices:
      return CortexWriteData(
        inDataSize,
        outDataSize,
        outData,
        &device->deviceObject,
        sizeof(device->deviceObject)
      );
    case kAudioObjectPropertyControlList:
      if (!outDataSize || inDataSize != 0) return kAudioHardwareBadPropertySizeError;
      *outDataSize = 0;
      return kAudioHardwareNoError;
    case kAudioDevicePropertyClockDomain: {
      return CortexWriteData(
        inDataSize,
        outDataSize,
        outData,
        &kCortexClockDomain,
        sizeof(kCortexClockDomain)
      );
    }
    case kAudioDevicePropertyDeviceIsAlive: {
      const UInt32 value = 1;
      return CortexWriteData(inDataSize, outDataSize, outData, &value, sizeof(value));
    }
    case kAudioDevicePropertyDeviceIsRunning: {
#if CORTEX_CALL_AUDIO_LIVE_IO
      const UInt32 endpoint = CortexLiveEndpointForDevice(device->deviceObject);
      const UInt32 value = CortexLiveBridgeIsReadyForEndpoint(endpoint) ? 1U : 0U;
#else
      const UInt32 value = 0;
#endif
      return CortexWriteData(inDataSize, outDataSize, outData, &value, sizeof(value));
    }
    case kAudioDevicePropertyDeviceCanBeDefaultDevice:
    case kAudioDevicePropertyDeviceCanBeDefaultSystemDevice: {
      const UInt32 value = 0;
      return CortexWriteData(inDataSize, outDataSize, outData, &value, sizeof(value));
    }
    case kAudioDevicePropertyIsHidden: {
      const UInt32 value = 0;
      return CortexWriteData(inDataSize, outDataSize, outData, &value, sizeof(value));
    }
    case kAudioDevicePropertyStreams:
      return CortexWriteData(inDataSize, outDataSize, outData, &device->streamObject, sizeof(device->streamObject));
    case kAudioDevicePropertyLatency:
    case kAudioDevicePropertySafetyOffset: {
      const UInt32 value = 0;
      return CortexWriteData(inDataSize, outDataSize, outData, &value, sizeof(value));
    }
    case kAudioDevicePropertyNominalSampleRate:
      return CortexWriteData(inDataSize, outDataSize, outData, &kCortexSampleRate, sizeof(kCortexSampleRate));
    case kAudioDevicePropertyAvailableNominalSampleRates:
      return CortexWriteData(inDataSize, outDataSize, outData, &kCortexSampleRateRange, sizeof(kCortexSampleRateRange));
    case kAudioDevicePropertyPreferredChannelsForStereo:
      return CortexWriteData(inDataSize, outDataSize, outData, kCortexStereoChannels, sizeof(kCortexStereoChannels));
    case kAudioDevicePropertyZeroTimeStampPeriod:
      return CortexWriteData(inDataSize, outDataSize, outData, &kCortexZeroTimestampPeriod, sizeof(kCortexZeroTimestampPeriod));
    case kAudioDevicePropertyClockAlgorithm: {
      const UInt32 value = kAudioDeviceClockAlgorithmRaw;
      return CortexWriteData(inDataSize, outDataSize, outData, &value, sizeof(value));
    }
    case kAudioDevicePropertyClockIsStable: {
      const UInt32 value = 1;
      return CortexWriteData(inDataSize, outDataSize, outData, &value, sizeof(value));
    }
    default:
      return kAudioHardwareUnknownPropertyError;
  }
}

static OSStatus CortexStreamPropertyData(
  const CortexDeviceDescription *device,
  const AudioObjectPropertyAddress *address,
  UInt32 qualifierSize,
  const void *qualifierData,
  UInt32 inDataSize,
  UInt32 *outDataSize,
  void *outData
) {
  if (!device) return kAudioHardwareBadStreamError;
  switch (address->mSelector) {
    case kAudioObjectPropertyBaseClass: {
      const AudioClassID value = kAudioObjectClassID;
      return CortexWriteData(inDataSize, outDataSize, outData, &value, sizeof(value));
    }
    case kAudioObjectPropertyClass: {
      const AudioClassID value = kAudioStreamClassID;
      return CortexWriteData(inDataSize, outDataSize, outData, &value, sizeof(value));
    }
    case kAudioObjectPropertyOwner:
      return CortexWriteData(inDataSize, outDataSize, outData, &device->deviceObject, sizeof(device->deviceObject));
    case kAudioObjectPropertyName:
      return CortexWriteString(inDataSize, outDataSize, outData, device->streamName);
    case kAudioObjectPropertyManufacturer:
      return CortexWriteString(inDataSize, outDataSize, outData, CFSTR("Cortex"));
    case kAudioObjectPropertyOwnedObjects: {
      UInt32 objectCount = 0;
      const OSStatus status = CortexOwnedObjectCount(
        device->streamObject,
        address,
        qualifierSize,
        qualifierData,
        &objectCount
      );
      if (status != kAudioHardwareNoError) return status;
      return CortexWriteObjectList(inDataSize, outDataSize, outData, NULL, objectCount);
    }
    case kAudioStreamPropertyIsActive: {
      const size_t index = CortexDeviceIndex(device);
      const UInt32 value = atomic_load_explicit(&gCortexStreamIsActive[index], memory_order_acquire);
      return CortexWriteData(inDataSize, outDataSize, outData, &value, sizeof(value));
    }
    case kAudioStreamPropertyDirection:
      return CortexWriteData(inDataSize, outDataSize, outData, &device->streamDirection, sizeof(device->streamDirection));
    case kAudioStreamPropertyTerminalType:
      return CortexWriteData(inDataSize, outDataSize, outData, &device->terminalType, sizeof(device->terminalType));
    case kAudioStreamPropertyStartingChannel: {
      const UInt32 value = 1;
      return CortexWriteData(inDataSize, outDataSize, outData, &value, sizeof(value));
    }
    case kAudioStreamPropertyLatency: {
      const UInt32 value = 0;
      return CortexWriteData(inDataSize, outDataSize, outData, &value, sizeof(value));
    }
    case kAudioStreamPropertyVirtualFormat:
    case kAudioStreamPropertyPhysicalFormat:
      return CortexWriteData(inDataSize, outDataSize, outData, &kCortexPCMFormat, sizeof(kCortexPCMFormat));
    case kAudioStreamPropertyAvailableVirtualFormats:
    case kAudioStreamPropertyAvailablePhysicalFormats:
      return CortexWriteData(inDataSize, outDataSize, outData, &kCortexPCMRangedFormat, sizeof(kCortexPCMRangedFormat));
    default:
      return kAudioHardwareUnknownPropertyError;
  }
}

static HRESULT STDMETHODCALLTYPE CortexQueryInterface(void *inDriver, REFIID inUUID, LPVOID *outInterface) {
  (void)inDriver;
  if (!outInterface) return E_POINTER;
  *outInterface = NULL;
  const CFUUIDBytes unknownUUID = CFUUIDGetUUIDBytes(IUnknownUUID);
  const CFUUIDBytes driverUUID = CFUUIDGetUUIDBytes(kAudioServerPlugInDriverInterfaceUUID);
  if (memcmp(&inUUID, &unknownUUID, sizeof(CFUUIDBytes)) != 0
      && memcmp(&inUUID, &driverUUID, sizeof(CFUUIDBytes)) != 0) {
    return E_NOINTERFACE;
  }
  extern AudioServerPlugInDriverRef gCortexDriver;
  *outInterface = gCortexDriver;
  return S_OK;
}

static ULONG STDMETHODCALLTYPE CortexAddRef(void *inDriver) {
  (void)inDriver;
  return 1;
}

static ULONG STDMETHODCALLTYPE CortexRelease(void *inDriver) {
  (void)inDriver;
  return 1;
}

static OSStatus STDMETHODCALLTYPE CortexInitialize(AudioServerPlugInDriverRef inDriver, AudioServerPlugInHostRef inHost) {
  (void)inDriver;
  gCortexHost = inHost;
  return kAudioHardwareNoError;
}

static OSStatus STDMETHODCALLTYPE CortexCreateDevice(
  AudioServerPlugInDriverRef inDriver,
  CFDictionaryRef inDescription,
  const AudioServerPlugInClientInfo *inClientInfo,
  AudioObjectID *outDeviceObjectID
) {
  (void)inDriver;
  (void)inDescription;
  (void)inClientInfo;
  if (outDeviceObjectID) *outDeviceObjectID = kAudioObjectUnknown;
  return kAudioHardwareUnsupportedOperationError;
}

static OSStatus STDMETHODCALLTYPE CortexDestroyDevice(AudioServerPlugInDriverRef inDriver, AudioObjectID inDeviceObjectID) {
  (void)inDriver;
  (void)inDeviceObjectID;
  return kAudioHardwareUnsupportedOperationError;
}

static OSStatus STDMETHODCALLTYPE CortexAddDeviceClient(
  AudioServerPlugInDriverRef inDriver,
  AudioObjectID inDeviceObjectID,
  const AudioServerPlugInClientInfo *inClientInfo
) {
  (void)inDriver;
  if (!CortexDeviceForObject(inDeviceObjectID)) return kAudioHardwareBadDeviceError;
#if CORTEX_CALL_AUDIO_LIVE_IO
  if (!inClientInfo) return kAudioHardwareIllegalOperationError;
  return CortexLiveAddClient(inDeviceObjectID, inClientInfo->mClientID);
#else
  (void)inClientInfo;
  return kAudioHardwareNoError;
#endif
}

static OSStatus STDMETHODCALLTYPE CortexRemoveDeviceClient(
  AudioServerPlugInDriverRef inDriver,
  AudioObjectID inDeviceObjectID,
  const AudioServerPlugInClientInfo *inClientInfo
) {
  (void)inDriver;
  if (!CortexDeviceForObject(inDeviceObjectID)) return kAudioHardwareBadDeviceError;
#if CORTEX_CALL_AUDIO_LIVE_IO
  if (!inClientInfo) return kAudioHardwareIllegalOperationError;
  return CortexLiveRemoveClient(inDeviceObjectID, inClientInfo->mClientID);
#else
  (void)inClientInfo;
  return kAudioHardwareNoError;
#endif
}

static OSStatus STDMETHODCALLTYPE CortexPerformDeviceConfigurationChange(
  AudioServerPlugInDriverRef inDriver,
  AudioObjectID inDeviceObjectID,
  UInt64 inChangeAction,
  void *inChangeInfo
) {
  (void)inDriver;
  (void)inDeviceObjectID;
  (void)inChangeAction;
  (void)inChangeInfo;
  return kAudioHardwareUnsupportedOperationError;
}

static OSStatus STDMETHODCALLTYPE CortexAbortDeviceConfigurationChange(
  AudioServerPlugInDriverRef inDriver,
  AudioObjectID inDeviceObjectID,
  UInt64 inChangeAction,
  void *inChangeInfo
) {
  (void)inDriver;
  (void)inDeviceObjectID;
  (void)inChangeAction;
  (void)inChangeInfo;
  return kAudioHardwareNoError;
}

static Boolean STDMETHODCALLTYPE CortexDriverHasProperty(
  AudioServerPlugInDriverRef inDriver,
  AudioObjectID inObjectID,
  pid_t inClientProcessID,
  const AudioObjectPropertyAddress *inAddress
) {
  (void)inDriver;
  (void)inClientProcessID;
  return CortexObjectHasProperty(inObjectID, inAddress);
}

static OSStatus STDMETHODCALLTYPE CortexIsPropertySettable(
  AudioServerPlugInDriverRef inDriver,
  AudioObjectID inObjectID,
  pid_t inClientProcessID,
  const AudioObjectPropertyAddress *inAddress,
  Boolean *outIsSettable
) {
  (void)inDriver;
  (void)inClientProcessID;
  if (!CortexObjectHasProperty(inObjectID, inAddress)) return kAudioHardwareUnknownPropertyError;
  if (!outIsSettable) return kAudioHardwareIllegalOperationError;
  *outIsSettable = CortexDeviceForStream(inObjectID) != NULL
    && inAddress->mSelector == kAudioStreamPropertyIsActive;
  return kAudioHardwareNoError;
}

static OSStatus STDMETHODCALLTYPE CortexGetPropertyDataSize(
  AudioServerPlugInDriverRef inDriver,
  AudioObjectID inObjectID,
  pid_t inClientProcessID,
  const AudioObjectPropertyAddress *inAddress,
  UInt32 inQualifierDataSize,
  const void *inQualifierData,
  UInt32 *outDataSize
) {
  (void)inDriver;
  (void)inClientProcessID;
  return CortexPropertyDataSize(
    inObjectID,
    inAddress,
    inQualifierDataSize,
    inQualifierData,
    outDataSize
  );
}

static OSStatus STDMETHODCALLTYPE CortexGetPropertyData(
  AudioServerPlugInDriverRef inDriver,
  AudioObjectID inObjectID,
  pid_t inClientProcessID,
  const AudioObjectPropertyAddress *inAddress,
  UInt32 inQualifierDataSize,
  const void *inQualifierData,
  UInt32 inDataSize,
  UInt32 *outDataSize,
  void *outData
) {
  (void)inDriver;
  (void)inClientProcessID;
  if (!CortexObjectHasProperty(inObjectID, inAddress)) return kAudioHardwareUnknownPropertyError;
  if (inObjectID == kAudioObjectPlugInObject) {
    return CortexPlugInPropertyData(inAddress, inQualifierDataSize, inQualifierData, inDataSize, outDataSize, outData);
  }
  const CortexDeviceDescription *device = CortexDeviceForObject(inObjectID);
  if (device) {
    return CortexDevicePropertyData(
      device,
      inAddress,
      inQualifierDataSize,
      inQualifierData,
      inDataSize,
      outDataSize,
      outData
    );
  }
  return CortexStreamPropertyData(
    CortexDeviceForStream(inObjectID),
    inAddress,
    inQualifierDataSize,
    inQualifierData,
    inDataSize,
    outDataSize,
    outData
  );
}

static OSStatus STDMETHODCALLTYPE CortexSetPropertyData(
  AudioServerPlugInDriverRef inDriver,
  AudioObjectID inObjectID,
  pid_t inClientProcessID,
  const AudioObjectPropertyAddress *inAddress,
  UInt32 inQualifierDataSize,
  const void *inQualifierData,
  UInt32 inDataSize,
  const void *inData
) {
  (void)inDriver;
  (void)inClientProcessID;
  (void)inQualifierDataSize;
  (void)inQualifierData;
  if (!CortexObjectHasProperty(inObjectID, inAddress)) return kAudioHardwareUnknownPropertyError;
  const CortexDeviceDescription *device = CortexDeviceForStream(inObjectID);
  if (!device || inAddress->mSelector != kAudioStreamPropertyIsActive) {
    return kAudioHardwareIllegalOperationError;
  }
  if (inDataSize != sizeof(UInt32) || !inData) return kAudioHardwareBadPropertySizeError;

  const size_t index = CortexDeviceIndex(device);
  const UInt32 newValue = *((const UInt32 *)inData) != 0 ? 1U : 0U;
  const UInt32 oldValue = atomic_exchange_explicit(
    &gCortexStreamIsActive[index],
    newValue,
    memory_order_acq_rel
  );
  if (oldValue != newValue && gCortexHost && gCortexHost->PropertiesChanged) {
    const AudioObjectPropertyAddress changedAddress = {
      .mSelector = kAudioStreamPropertyIsActive,
      .mScope = kAudioObjectPropertyScopeGlobal,
      .mElement = kAudioObjectPropertyElementMain,
    };
    gCortexHost->PropertiesChanged(gCortexHost, inObjectID, 1, &changedAddress);
  }
  return kAudioHardwareNoError;
}

static OSStatus STDMETHODCALLTYPE CortexStartIO(
  AudioServerPlugInDriverRef inDriver,
  AudioObjectID inDeviceObjectID,
  UInt32 inClientID
) {
  (void)inDriver;
  if (!CortexDeviceForObject(inDeviceObjectID)) return kAudioHardwareBadDeviceError;
#if CORTEX_CALL_AUDIO_LIVE_IO
  return CortexLiveStartDevice(inDeviceObjectID, inClientID);
#else
  (void)inClientID;
  return kAudioHardwareNotReadyError;
#endif
}

static OSStatus STDMETHODCALLTYPE CortexStopIO(
  AudioServerPlugInDriverRef inDriver,
  AudioObjectID inDeviceObjectID,
  UInt32 inClientID
) {
  (void)inDriver;
  if (!CortexDeviceForObject(inDeviceObjectID)) return kAudioHardwareBadDeviceError;
#if CORTEX_CALL_AUDIO_LIVE_IO
  return CortexLiveStopDevice(inDeviceObjectID, inClientID);
#else
  (void)inClientID;
#endif
  return kAudioHardwareNoError;
}

static OSStatus STDMETHODCALLTYPE CortexGetZeroTimeStamp(
  AudioServerPlugInDriverRef inDriver,
  AudioObjectID inDeviceObjectID,
  UInt32 inClientID,
  Float64 *outSampleTime,
  UInt64 *outHostTime,
  UInt64 *outSeed
) {
  (void)inDriver;
#if CORTEX_CALL_AUDIO_LIVE_IO
  if (!CortexDeviceForObject(inDeviceObjectID)) return kAudioHardwareBadDeviceError;
  if (!outSampleTime || !outHostTime || !outSeed) return kAudioHardwareIllegalOperationError;
  if (!CortexLiveClientIsReady(inDeviceObjectID, inClientID)) return kAudioHardwareNotReadyError;
  const UInt64 periodHostTime = CortexLiveClockPeriodHostTime();
  const UInt64 now = mach_absolute_time();
  const UInt64 anchorHostTime = CortexLiveClockAnchorHostTime(now);
  if (periodHostTime == 0U || now < anchorHostTime) return kAudioHardwareUnspecifiedError;
  const UInt64 quantum = ((now - anchorHostTime) / periodHostTime) + 1U;
  if (quantum > ULLONG_MAX / periodHostTime
      || quantum > ULLONG_MAX / kCortexZeroTimestampPeriod) {
    return kAudioHardwareUnspecifiedError;
  }
  *outSampleTime = (Float64)(quantum * kCortexZeroTimestampPeriod);
  *outHostTime = anchorHostTime + quantum * periodHostTime;
  *outSeed = 1U;
  return kAudioHardwareNoError;
#else
  (void)inClientID;
  (void)outSampleTime;
  (void)outHostTime;
  (void)outSeed;
  return CortexDeviceForObject(inDeviceObjectID) ? kAudioHardwareNotReadyError : kAudioHardwareBadDeviceError;
#endif
}

static OSStatus STDMETHODCALLTYPE CortexWillDoIOOperation(
  AudioServerPlugInDriverRef inDriver,
  AudioObjectID inDeviceObjectID,
  UInt32 inClientID,
  UInt32 inOperationID,
  Boolean *outWillDo,
  Boolean *outWillDoInPlace
) {
  (void)inDriver;
  if (!CortexDeviceForObject(inDeviceObjectID)) return kAudioHardwareBadDeviceError;
  if (!outWillDo || !outWillDoInPlace) return kAudioHardwareIllegalOperationError;
#if CORTEX_CALL_AUDIO_LIVE_IO
  (void)inClientID;
  const Boolean willDo = CortexLiveSupportsIOOperation(inDeviceObjectID, inOperationID);
  *outWillDo = willDo;
  *outWillDoInPlace = willDo;
#else
  (void)inClientID;
  (void)inOperationID;
  *outWillDo = false;
  *outWillDoInPlace = false;
#endif
  return kAudioHardwareNoError;
}

static OSStatus STDMETHODCALLTYPE CortexBeginIOOperation(
  AudioServerPlugInDriverRef inDriver,
  AudioObjectID inDeviceObjectID,
  UInt32 inClientID,
  UInt32 inOperationID,
  UInt32 inIOBufferFrameSize,
  const AudioServerPlugInIOCycleInfo *inIOCycleInfo
) {
  (void)inDriver;
  (void)inIOBufferFrameSize;
  (void)inIOCycleInfo;
  if (!CortexDeviceForObject(inDeviceObjectID)) return kAudioHardwareBadDeviceError;
#if CORTEX_CALL_AUDIO_LIVE_IO
  if (!CortexLiveClientIsReady(inDeviceObjectID, inClientID)) return kAudioHardwareNotReadyError;
  if (inOperationID == kAudioServerPlugInIOOperationThread
      || inOperationID == kAudioServerPlugInIOOperationCycle
      || CortexLiveSupportsIOOperation(inDeviceObjectID, inOperationID)) {
    return kAudioHardwareNoError;
  }
  return kAudioHardwareUnsupportedOperationError;
#else
  (void)inClientID;
  (void)inOperationID;
  return kAudioHardwareNotReadyError;
#endif
}

static OSStatus STDMETHODCALLTYPE CortexDoIOOperation(
  AudioServerPlugInDriverRef inDriver,
  AudioObjectID inDeviceObjectID,
  AudioObjectID inStreamObjectID,
  UInt32 inClientID,
  UInt32 inOperationID,
  UInt32 inIOBufferFrameSize,
  const AudioServerPlugInIOCycleInfo *inIOCycleInfo,
  void *ioMainBuffer,
  void *ioSecondaryBuffer
) {
  (void)inDriver;
  (void)inIOCycleInfo;
  (void)ioSecondaryBuffer;
  const CortexDeviceDescription *device = CortexDeviceForObject(inDeviceObjectID);
  if (!device) return kAudioHardwareBadDeviceError;
  if (device->streamObject != inStreamObjectID) return kAudioHardwareBadStreamError;
#if CORTEX_CALL_AUDIO_LIVE_IO
  if (!CortexLiveSupportsIOOperation(inDeviceObjectID, inOperationID)) {
    return kAudioHardwareUnsupportedOperationError;
  }
  if (inIOBufferFrameSize > 0 && !ioMainBuffer) return kAudioHardwareIllegalOperationError;
  CortexLiveIOLease lease = { 0 };
  if (!CortexLiveAcquireBridgeIO(inDeviceObjectID, inClientID, &lease)) {
    return kAudioHardwareNotReadyError;
  }
  CortexLiveSPSCRing *ring = (
    inDeviceObjectID == kCortexAIVoiceDeviceObject
      || inDeviceObjectID == kCortexPhoneMicDeviceObject
  ) ? &gCortexLivePlaybackRing : &gCortexLiveCaptureRing;
  if (inOperationID == kAudioServerPlugInIOOperationWriteMix) {
    (void)CortexLiveWriteMix(ring, (const Float32 *)ioMainBuffer, inIOBufferFrameSize);
  } else {
    (void)CortexLiveReadInput(ring, (Float32 *)ioMainBuffer, inIOBufferFrameSize);
  }
  CortexLiveReleaseBridgeIO(&lease);
  return kAudioHardwareNoError;
#else
  (void)inClientID;
  (void)inOperationID;
  (void)inIOBufferFrameSize;
  (void)ioMainBuffer;
  return kAudioHardwareNotReadyError;
#endif
}

static OSStatus STDMETHODCALLTYPE CortexEndIOOperation(
  AudioServerPlugInDriverRef inDriver,
  AudioObjectID inDeviceObjectID,
  UInt32 inClientID,
  UInt32 inOperationID,
  UInt32 inIOBufferFrameSize,
  const AudioServerPlugInIOCycleInfo *inIOCycleInfo
) {
  (void)inDriver;
  (void)inIOBufferFrameSize;
  (void)inIOCycleInfo;
  if (!CortexDeviceForObject(inDeviceObjectID)) return kAudioHardwareBadDeviceError;
#if CORTEX_CALL_AUDIO_LIVE_IO
  if (!CortexLiveClientIsReady(inDeviceObjectID, inClientID)) return kAudioHardwareNotReadyError;
  if (inOperationID == kAudioServerPlugInIOOperationThread
      || inOperationID == kAudioServerPlugInIOOperationCycle
      || CortexLiveSupportsIOOperation(inDeviceObjectID, inOperationID)) {
    return kAudioHardwareNoError;
  }
  return kAudioHardwareUnsupportedOperationError;
#else
  (void)inClientID;
  (void)inOperationID;
  return kAudioHardwareNoError;
#endif
}

static AudioServerPlugInDriverInterface gCortexDriverInterface = {
  ._reserved = NULL,
  .QueryInterface = CortexQueryInterface,
  .AddRef = CortexAddRef,
  .Release = CortexRelease,
  .Initialize = CortexInitialize,
  .CreateDevice = CortexCreateDevice,
  .DestroyDevice = CortexDestroyDevice,
  .AddDeviceClient = CortexAddDeviceClient,
  .RemoveDeviceClient = CortexRemoveDeviceClient,
  .PerformDeviceConfigurationChange = CortexPerformDeviceConfigurationChange,
  .AbortDeviceConfigurationChange = CortexAbortDeviceConfigurationChange,
  .HasProperty = CortexDriverHasProperty,
  .IsPropertySettable = CortexIsPropertySettable,
  .GetPropertyDataSize = CortexGetPropertyDataSize,
  .GetPropertyData = CortexGetPropertyData,
  .SetPropertyData = CortexSetPropertyData,
  .StartIO = CortexStartIO,
  .StopIO = CortexStopIO,
  .GetZeroTimeStamp = CortexGetZeroTimeStamp,
  .WillDoIOOperation = CortexWillDoIOOperation,
  .BeginIOOperation = CortexBeginIOOperation,
  .DoIOOperation = CortexDoIOOperation,
  .EndIOOperation = CortexEndIOOperation,
};

AudioServerPlugInDriverInterface *gCortexDriverInterfacePointer = &gCortexDriverInterface;
AudioServerPlugInDriverRef gCortexDriver = &gCortexDriverInterfacePointer;

__attribute__((visibility("default")))
void *CortexCallAudioFactory(CFAllocatorRef allocator, CFUUIDRef typeUUID) {
  (void)allocator;
  if (!typeUUID || !CFEqual(typeUUID, kAudioServerPlugInTypeUUID)) return NULL;
  return gCortexDriver;
}
