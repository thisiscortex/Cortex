#if CORTEX_EXPERIMENTAL_PHONE_OUTPUT_CAPTURE
import CoreAudio
import Foundation
import Synchronization

private let aiVoiceDeviceUID = "com.local.cortex.call-audio.ai-voice"
private let aggregateUID = "com.local.cortex.call-audio.phone-output-route"

@available(macOS 15.0, *)
private final class RealtimeMuteState: @unchecked Sendable {
  let value = Atomic<Bool>(true)
}

/// Explicitly gated fallback for capturing Phone output with Apple's public
/// process-tap APIs. The primary product route uses the user-selected virtual
/// Call Output/Call Capture pair; this controller exists for OS/app variants
/// where that selector is unavailable.
///
/// Object ownership is exact and linear: prepare creates tap -> aggregate ->
/// IOProc; connect starts the same IOProc; teardown stops, destroys the IOProc,
/// destroys and reconciles the aggregate, then destroys the tap. PCM exists
/// only inside the Core Audio callback and is never persisted or logged.
@available(macOS 26.0, *)
final class LivePhoneOutputRouteController: PhoneOutputRouteControlling {
  private let lock = NSLock()
  private let muteState = RealtimeMuteState()
  private var tapID: AudioObjectID = kAudioObjectUnknown
  private var aggregateID: AudioObjectID = kAudioObjectUnknown
  private var aggregateDestroyPending = false
  private var ioProcID: AudioDeviceIOProcID?
  private var started = false

  deinit {
    _ = try? teardown()
  }

  func statusObject() -> [String: Any] {
    lock.lock()
    defer { lock.unlock() }
    return statusObjectLocked()
  }

  func prepare() throws -> [String: Any] {
    lock.lock()
    defer { lock.unlock() }
    if aggregateID != kAudioObjectUnknown, tapID != kAudioObjectUnknown, ioProcID != nil {
      return statusObjectLocked()
    }
    if tapID != kAudioObjectUnknown || aggregateDestroyPending || ioProcID != nil {
      guard cleanupLocked() == nil else { throw PhoneOutputRouteError.teardownPending }
    }
    guard ProcessInfo.processInfo.environment["CORTEX_CALL_AUDIO_LIVE_CAPTURE"] == "1" else {
      throw PhoneOutputRouteError.activationDisabled
    }

    _ = try exactDeviceID(uid: aiVoiceDeviceUID)
    let description = ProcessTapPreparation.makePrivatePhoneOutputDescription()
    description.name = "Cortex Phone Output Capture"
    var createdTap = AudioObjectID(kAudioObjectUnknown)
    try check(AudioHardwareCreateProcessTap(description, &createdTap))
    tapID = createdTap

    do {
      let tapEntry: [String: Any] = [
        kAudioSubTapUIDKey as String: description.uuid.uuidString,
        kAudioSubTapDriftCompensationKey as String: true,
      ]
      let subDeviceEntry: [String: Any] = [
        kAudioSubDeviceUIDKey as String: aiVoiceDeviceUID,
        kAudioSubDeviceDriftCompensationKey as String: false,
      ]
      let aggregateDescription: [String: Any] = [
        kAudioAggregateDeviceNameKey as String: "Cortex Private Phone Output Route",
        kAudioAggregateDeviceUIDKey as String: aggregateUID,
        kAudioAggregateDeviceIsPrivateKey as String: true,
        kAudioAggregateDeviceTapAutoStartKey as String: false,
        kAudioAggregateDeviceSubDeviceListKey as String: [subDeviceEntry],
        kAudioAggregateDeviceMainSubDeviceKey as String: aiVoiceDeviceUID,
        kAudioAggregateDeviceTapListKey as String: [tapEntry],
      ]
      var createdAggregate = AudioObjectID(kAudioObjectUnknown)
      try check(AudioHardwareCreateAggregateDevice(aggregateDescription as CFDictionary, &createdAggregate))
      aggregateID = createdAggregate

      var createdIOProc: AudioDeviceIOProcID?
      let muteState = self.muteState
      try check(AudioDeviceCreateIOProcIDWithBlock(&createdIOProc, createdAggregate, nil) {
        _, inputData, _, outputData, _ in
        Self.copyTransientPCM(inputData: inputData, outputData: outputData, muted: muteState.value.load(ordering: .relaxed))
      })
      guard createdIOProc != nil else { throw PhoneOutputRouteError.coreAudioFailure(kAudioHardwareUnspecifiedError) }
      ioProcID = createdIOProc
      muteState.value.store(true, ordering: .releasing)
      started = false
      return statusObjectLocked()
    } catch {
      _ = cleanupLocked()
      throw error
    }
  }

  func connect() throws -> [String: Any] {
    lock.lock()
    defer { lock.unlock() }
    guard aggregateID != kAudioObjectUnknown, let ioProcID else {
      throw PhoneOutputRouteError.activationDisabled
    }
    if !started {
      try check(AudioDeviceStart(aggregateID, ioProcID))
      started = true
    }
    return statusObjectLocked()
  }

  func setMuted(_ muted: Bool) throws -> [String: Any] {
    lock.lock()
    defer { lock.unlock() }
    guard aggregateID != kAudioObjectUnknown else { throw PhoneOutputRouteError.activationDisabled }
    muteState.value.store(muted, ordering: .releasing)
    return statusObjectLocked()
  }

  func teardown() throws -> [String: Any] {
    lock.lock()
    defer { lock.unlock() }
    let firstFailure = cleanupLocked()
    if let firstFailure { throw PhoneOutputRouteError.coreAudioFailure(firstFailure) }
    return statusObjectLocked()
  }

  private func cleanupLocked() -> OSStatus? {
    muteState.value.store(true, ordering: .releasing)
    if aggregateID != kAudioObjectUnknown, let ioProcID {
      if started {
        let status = AudioDeviceStop(aggregateID, ioProcID)
        if status != noErr { return status }
        started = false
      }
      let status = AudioDeviceDestroyIOProcID(aggregateID, ioProcID)
      if status != noErr { return status }
      self.ioProcID = nil
    }
    started = false

    if aggregateDestroyPending {
      guard waitForAggregateDisappearance(uid: aggregateUID) else {
        return kAudioHardwareNotReadyError
      }
      aggregateDestroyPending = false
    } else if aggregateID != kAudioObjectUnknown {
      let status = AudioHardwareDestroyAggregateDevice(aggregateID)
      if status != noErr { return status }
      aggregateID = kAudioObjectUnknown
      aggregateDestroyPending = true
      guard waitForAggregateDisappearance(uid: aggregateUID) else {
        return kAudioHardwareNotReadyError
      }
      aggregateDestroyPending = false
    }

    if tapID != kAudioObjectUnknown {
      let status = AudioHardwareDestroyProcessTap(tapID)
      if status != noErr { return status }
      tapID = kAudioObjectUnknown
    }
    return nil
  }

  private func statusObjectLocked() -> [String: Any] {
    let prepared = tapID != kAudioObjectUnknown && aggregateID != kAudioObjectUnknown && ioProcID != nil
    return [
      "routeState": aggregateDestroyPending ? "teardown_pending" : (started ? "connected" : (prepared ? "prepared" : "idle")),
      "mediaState": started ? "active" : "inactive",
      "desiredMuted": muteState.value.load(ordering: .acquiring),
      "activationGate": "compile_and_runtime_enabled",
      "processTap": tapID == kAudioObjectUnknown ? "not_created" : "created",
      "aggregate": aggregateID == kAudioObjectUnknown ? "not_created" : "created",
      "exactPlaybackUID": aiVoiceDeviceUID,
      "pcmPersistence": "none",
    ]
  }

  private static func copyTransientPCM(
    inputData: UnsafePointer<AudioBufferList>,
    outputData: UnsafeMutablePointer<AudioBufferList>,
    muted: Bool
  ) {
    let inputs = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: inputData))
    let outputs = UnsafeMutableAudioBufferListPointer(outputData)
    for outputIndex in outputs.indices {
      guard let destination = outputs[outputIndex].mData else { continue }
      let outputBytes = Int(outputs[outputIndex].mDataByteSize)
      guard !muted, outputIndex < inputs.count, let source = inputs[outputIndex].mData else {
        memset(destination, 0, outputBytes)
        continue
      }
      let copiedBytes = min(outputBytes, Int(inputs[outputIndex].mDataByteSize))
      memcpy(destination, source, copiedBytes)
      if copiedBytes < outputBytes {
        memset(destination.advanced(by: copiedBytes), 0, outputBytes - copiedBytes)
      }
    }
  }
}

@available(macOS 26.0, *)
private func exactDeviceID(uid: String) throws -> AudioObjectID {
  var address = AudioObjectPropertyAddress(
    mSelector: kAudioHardwarePropertyTranslateUIDToDevice,
    mScope: kAudioObjectPropertyScopeGlobal,
    mElement: kAudioObjectPropertyElementMain
  )
  var qualifier: CFString = uid as CFString
  var deviceID = AudioObjectID(kAudioObjectUnknown)
  var size = UInt32(MemoryLayout<AudioObjectID>.size)
  let status = withUnsafePointer(to: &qualifier) { qualifierPointer in
    AudioObjectGetPropertyData(
      AudioObjectID(kAudioObjectSystemObject),
      &address,
      UInt32(MemoryLayout<CFString>.size),
      qualifierPointer,
      &size,
      &deviceID
    )
  }
  try check(status)
  guard deviceID != kAudioObjectUnknown else { throw PhoneOutputRouteError.exactDeviceUnavailable }
  return deviceID
}

@available(macOS 26.0, *)
private func waitForAggregateDisappearance(uid: String) -> Bool {
  for _ in 0..<100 {
    if (try? exactDeviceID(uid: uid)) == nil { return true }
    Thread.sleep(forTimeInterval: 0.01)
  }
  return false
}

private func check(_ status: OSStatus) throws {
  guard status == noErr else { throw PhoneOutputRouteError.coreAudioFailure(status) }
}

private func writeExperimentalResult(_ object: [String: Any]) {
  let data = (try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]))
    ?? Data("{\"ok\":false,\"routeStatus\":\"invalid_result\"}".utf8)
  FileHandle.standardOutput.write(data)
  FileHandle.standardOutput.write(Data([0x0A]))
}

func runExperimentalPhoneOutputCapturePlanSelfTest() -> Int32 {
  let capabilities = ProcessTapPreparation.capabilities()
  writeExperimentalResult([
    "ok": true,
    "experimentalBuild": true,
    "routeStatus": capabilities.appOutputTargetingAvailable ? "activation_available_when_runtime_gated" : "bundle_targeting_unsupported",
    "activationGate": "CORTEX_CALL_AUDIO_LIVE_CAPTURE=1",
    "phoneLaunch": "not_requested",
    "mediaState": "inactive",
    "pcmPersistence": "none",
  ])
  return 0
}
#endif
