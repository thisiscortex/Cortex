import CoreAudio
import Foundation

/// A capability-only description of the future app-output capture leg.
///
/// The default helper never enumerates devices, changes a default device, opens
/// an application, or selects an application input/output. The explicitly
/// gated fallback resolves only the hard-coded Cortex AI Voice UID. The one
/// accepted app target is a fixed product role, not a caller-supplied PID,
/// bundle ID, or UI device name.
struct ProcessTapCapabilities: Equatable {
  let publicAPIAvailable: Bool
  let appOutputTargetingAvailable: Bool
  let activationState: String

  func responseObject() -> [String: Any] {
    [
      "publicApi": publicAPIAvailable,
      "appOutputTargeting": appOutputTargetingAvailable,
      "activationState": activationState,
    ]
  }
}

enum ProcessTapPreparationError: Error {
  case unsupportedOS
}

enum PhoneOutputRouteError: Error {
  case unsupportedOS
  case activationDisabled
  case exactDeviceUnavailable
  case unsupportedFormat
  case coreAudioFailure(OSStatus)
  case teardownPending
}

protocol PhoneOutputRouteControlling: AnyObject {
  func statusObject() -> [String: Any]
  func prepare() throws -> [String: Any]
  func connect() throws -> [String: Any]
  func setMuted(_ muted: Bool) throws -> [String: Any]
  func teardown() throws -> [String: Any]
}

/// Default/fail-closed implementation. It preserves the authenticated logical
/// protocol without linking any object-activation path into production builds.
final class DisabledPhoneOutputRouteController: PhoneOutputRouteControlling {
  private var prepared = false
  private var muted = true

  func statusObject() -> [String: Any] {
    [
      "routeState": prepared ? "prepared" : "idle",
      "mediaState": "inactive",
      "desiredMuted": muted,
      "activationGate": "compile_disabled",
    ]
  }

  func prepare() throws -> [String: Any] {
    let capabilities = try ProcessTapPreparation.preparePhoneOutputCapture()
    prepared = capabilities.appOutputTargetingAvailable
    return statusObject().merging([
      "processTap": capabilities.responseObject(),
      "capture": "not_started",
    ]) { _, new in new }
  }

  func connect() throws -> [String: Any] {
    guard prepared else { throw PhoneOutputRouteError.activationDisabled }
    throw PhoneOutputRouteError.activationDisabled
  }

  func setMuted(_ muted: Bool) throws -> [String: Any] {
    guard prepared else { throw PhoneOutputRouteError.activationDisabled }
    self.muted = muted
    return statusObject()
  }

  func teardown() throws -> [String: Any] {
    prepared = false
    muted = true
    return statusObject()
  }
}

enum PhoneOutputRouteFactory {
  static func make() -> PhoneOutputRouteControlling {
    #if CORTEX_EXPERIMENTAL_PHONE_OUTPUT_CAPTURE
    if #available(macOS 26.0, *),
      ProcessInfo.processInfo.environment["CORTEX_CALL_AUDIO_LIVE_CAPTURE"] == "1" {
      return LivePhoneOutputRouteController()
    }
    #endif
    return DisabledPhoneOutputRouteController()
  }
}

/// The only app-output role this scaffold recognizes.  It is intentionally a
/// product role rather than a generic "tap any process" facility.  The helper
/// never launches or automates that app.
private let phoneOutputBundleIdentifier = "com.apple.mobilephone"

enum ProcessTapPreparation {
  static func capabilities() -> ProcessTapCapabilities {
    guard #available(macOS 14.2, *) else {
      return ProcessTapCapabilities(
        publicAPIAvailable: false,
        appOutputTargetingAvailable: false,
        activationState: "unsupported_os",
      )
    }

    guard #available(macOS 26.0, *) else {
      // The public process-tap functions exist from macOS 14.2, but this
      // scaffold refuses PID-based targeting.  The public bundle-ID property
      // added in macOS 26 makes the target immutable and non-UI-derived.
      return ProcessTapCapabilities(
        publicAPIAvailable: true,
        appOutputTargetingAvailable: false,
        activationState: "bundle_targeting_unsupported",
      )
    }

    return ProcessTapCapabilities(
      publicAPIAvailable: true,
      appOutputTargetingAvailable: true,
      activationState: "inactive",
    )
  }

  /// Build a private, unmuted app-output tap description in memory only.
  ///
  /// Description construction itself creates no Core Audio object. The
  /// separate compile-and-runtime-gated controller is the only activation
  /// owner and still requires system audio-capture consent.
  @available(macOS 26.0, *)
  static func makePrivatePhoneOutputDescription() -> CATapDescription {
    let description = CATapDescription()
    description.name = "Cortex Private Phone Output Tap"
    description.bundleIDs = [phoneOutputBundleIdentifier]
    description.isPrivate = true
    description.isExclusive = false
    description.isMixdown = true
    description.isMono = false
    description.muteBehavior = .unmuted
    return description
  }

  /// Validate that the public header/API needed for the immutable app-output
  /// description is usable on this OS.  It creates no system object and emits
  /// no media; the returned capability is safe to expose over the protocol.
  static func preparePhoneOutputCapture() throws -> ProcessTapCapabilities {
    guard #available(macOS 14.2, *) else {
      throw ProcessTapPreparationError.unsupportedOS
    }
    guard #available(macOS 26.0, *) else {
      return ProcessTapCapabilities(
        publicAPIAvailable: true,
        appOutputTargetingAvailable: false,
        activationState: "bundle_targeting_unsupported",
      )
    }

    _ = makePrivatePhoneOutputDescription()
    return ProcessTapCapabilities(
      publicAPIAvailable: true,
      appOutputTargetingAvailable: true,
      activationState: "prepared_not_started",
    )
  }
}
