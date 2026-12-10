import CryptoKit
import Foundation
import Security

let protocolVersion = 1
let tokenEnvironmentKey = "CORTEX_CALL_AUDIO_HELPER_TOKEN"
let maximumLineBytes = 16 * 1024
let maximumBufferedInputBytes = 64 * 1024
let maximumRequestsPerProcess = 256
let maximumSeenRequestIDs = 256

enum HelperProtocolError: Error {
  case invalidRequest
  case unauthorized
  case sessionRequired
  case sessionAlreadyEstablished
  case replayDetected
  case requestLimitReached
  case invalidToken
  case unsupportedOperation
  case unsupportedOS
  case routeNotPrepared
  case mediaRelayUnavailable

  var code: String {
    switch self {
    case .invalidRequest: return "invalid_request"
    case .unauthorized: return "unauthorized"
    case .sessionRequired: return "session_required"
    case .sessionAlreadyEstablished: return "session_already_established"
    case .replayDetected: return "replay_detected"
    case .requestLimitReached: return "request_limit_reached"
    case .invalidToken: return "helper_token_invalid"
    case .unsupportedOperation: return "unsupported_operation"
    case .unsupportedOS: return "unsupported_os"
    case .routeNotPrepared: return "route_not_prepared"
    case .mediaRelayUnavailable: return "media_relay_unavailable"
    }
  }
}

private enum RequestOperation: String {
  case hello
  case probe
  case selfTest = "self_test"
  case prepare
  case connect
  case mute
  case teardown
}

private enum HelperRequest {
  case hello(id: String, clientNonce: Data, proof: Data)
  case authenticated(
    id: String,
    operation: RequestOperation,
    sessionID: String,
    serverNonce: Data,
    muted: Bool?,
    proof: Data,
  )

  var id: String {
    switch self {
    case let .hello(id, _, _): return id
    case let .authenticated(id, _, _, _, _, _): return id
    }
  }
}

private struct HelperSession {
  let id: String
  let serverNonce: Data
}

private let requestIDPattern = try! NSRegularExpression(pattern: "^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$")
private let sessionIDPattern = try! NSRegularExpression(pattern: "^[A-Za-z0-9_-]{43}$")
private let base64URLPattern = try! NSRegularExpression(pattern: "^[A-Za-z0-9_-]+$")
private let maximumJSONNesting = 32

private func matches(_ regex: NSRegularExpression, _ value: String) -> Bool {
  let range = NSRange(value.startIndex..., in: value)
  return regex.firstMatch(in: value, options: [], range: range)?.range == range
}

private func exactKeys(_ object: [String: Any], _ expected: Set<String>) throws {
  guard object.count == expected.count, Set(object.keys) == expected else {
    throw HelperProtocolError.invalidRequest
  }
}

private func exactInteger(_ value: Any?) -> Int? {
  guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else { return nil }
  let integer = number.intValue
  return number.doubleValue == Double(integer) ? integer : nil
}

private func exactBoolean(_ value: Any?) -> Bool? {
  // Foundation bridges JSON `0`/`1` through NSNumber in a way that can also
  // satisfy `as? Bool`.  This protocol signs the shape as well as its meaning,
  // so accept only the JSON boolean representation.
  guard let number = value as? NSNumber, CFGetTypeID(number) == CFBooleanGetTypeID() else { return nil }
  return number.boolValue
}

private func exactString(_ value: Any?, pattern: NSRegularExpression, maximum: Int) -> String? {
  guard let string = value as? String, string.count <= maximum, matches(pattern, string) else { return nil }
  return string
}

private func decodeBase64URL(_ value: Any?, bytes: Int) -> Data? {
  guard let text = value as? String, matches(base64URLPattern, text) else { return nil }
  let padded = text.replacingOccurrences(of: "-", with: "+")
    .replacingOccurrences(of: "_", with: "/")
    .padding(toLength: ((text.count + 3) / 4) * 4, withPad: "=", startingAt: 0)
  guard let decoded = Data(base64Encoded: padded), decoded.count == bytes else { return nil }
  return encodeBase64URL(decoded) == text ? decoded : nil
}

func encodeBase64URL(_ data: Data) -> String {
  data.base64EncodedString()
    .replacingOccurrences(of: "+", with: "-")
    .replacingOccurrences(of: "/", with: "_")
    .replacingOccurrences(of: "=", with: "")
}

/// `JSONSerialization` intentionally follows JSON's permissive interoperability
/// behavior and keeps only one value when an object repeats a member name.  That
/// is unsuitable for an authenticated command protocol: a parent and helper
/// could otherwise authenticate different interpretations of the same line.
///
/// This bounded structural pass rejects duplicate keys before Foundation turns
/// the document into a dictionary.  It scans every nested object too, even
/// though this protocol later rejects nested request values, so an unexpected
/// structure cannot become an ambiguity if the request shape evolves.
private struct DuplicateJSONMemberValidator {
  private let bytes: [UInt8]
  private var index = 0

  init(_ data: Data) {
    bytes = Array(data)
  }

  mutating func validate() throws {
    try skipWhitespace()
    try scanValue(depth: 0)
    try skipWhitespace()
    guard index == bytes.count else { throw HelperProtocolError.invalidRequest }
  }

  private mutating func skipWhitespace() throws {
    while index < bytes.count {
      switch bytes[index] {
      case 0x20, 0x09, 0x0A, 0x0D:
        index += 1
      default:
        return
      }
    }
  }

  private mutating func scanValue(depth: Int) throws {
    guard depth <= maximumJSONNesting, index < bytes.count else {
      throw HelperProtocolError.invalidRequest
    }
    switch bytes[index] {
    case 0x7B: // {
      try scanObject(depth: depth + 1)
    case 0x5B: // [
      try scanArray(depth: depth + 1)
    case 0x22: // "
      _ = try scanStringData()
    case 0x74: // true
      try scanLiteral([0x74, 0x72, 0x75, 0x65])
    case 0x66: // false
      try scanLiteral([0x66, 0x61, 0x6C, 0x73, 0x65])
    case 0x6E: // null
      try scanLiteral([0x6E, 0x75, 0x6C, 0x6C])
    case 0x2D, 0x30...0x39:
      try scanNumber()
    default:
      throw HelperProtocolError.invalidRequest
    }
  }

  private mutating func scanObject(depth: Int) throws {
    guard depth <= maximumJSONNesting else { throw HelperProtocolError.invalidRequest }
    try consume(0x7B)
    try skipWhitespace()
    if try consumeIf(0x7D) { return }

    var members = Set<String>()
    while true {
      try skipWhitespace()
      let rawKey = try scanStringData()
      guard let key = try JSONSerialization.jsonObject(with: rawKey, options: [.fragmentsAllowed]) as? String,
        members.insert(key).inserted else {
        throw HelperProtocolError.invalidRequest
      }
      try skipWhitespace()
      try consume(0x3A) // :
      try skipWhitespace()
      try scanValue(depth: depth)
      try skipWhitespace()
      if try consumeIf(0x7D) { return }
      try consume(0x2C) // ,
      try skipWhitespace()
      // JSON does not allow a trailing comma.  Reject it explicitly rather
      // than letting a later parser select an implementation-specific result.
      guard index < bytes.count, bytes[index] != 0x7D else {
        throw HelperProtocolError.invalidRequest
      }
    }
  }

  private mutating func scanArray(depth: Int) throws {
    guard depth <= maximumJSONNesting else { throw HelperProtocolError.invalidRequest }
    try consume(0x5B)
    try skipWhitespace()
    if try consumeIf(0x5D) { return }
    while true {
      try scanValue(depth: depth)
      try skipWhitespace()
      if try consumeIf(0x5D) { return }
      try consume(0x2C)
      try skipWhitespace()
      guard index < bytes.count, bytes[index] != 0x5D else {
        throw HelperProtocolError.invalidRequest
      }
    }
  }

  /// Returns the exact quoted token. Foundation decodes it afterward so
  /// escaped spellings such as `"id"` and `"\\u0069d"` compare as one key.
  private mutating func scanStringData() throws -> Data {
    let start = index
    try consume(0x22)
    while index < bytes.count {
      let byte = bytes[index]
      switch byte {
      case 0x22: // "
        index += 1
        return Data(bytes[start..<index])
      case 0x5C: // \
        index += 1
        guard index < bytes.count else { throw HelperProtocolError.invalidRequest }
        switch bytes[index] {
        case 0x22, 0x5C, 0x2F, 0x62, 0x66, 0x6E, 0x72, 0x74:
          index += 1
        case 0x75: // uXXXX
          index += 1
          for _ in 0..<4 {
            guard index < bytes.count, isHexDigit(bytes[index]) else {
              throw HelperProtocolError.invalidRequest
            }
            index += 1
          }
        default:
          throw HelperProtocolError.invalidRequest
        }
      case 0x00...0x1F:
        throw HelperProtocolError.invalidRequest
      default:
        index += 1
      }
    }
    throw HelperProtocolError.invalidRequest
  }

  private mutating func scanNumber() throws {
    _ = try consumeIf(0x2D)
    guard index < bytes.count else { throw HelperProtocolError.invalidRequest }
    if bytes[index] == 0x30 {
      index += 1
    } else {
      guard isDigitOneThroughNine(bytes[index]) else { throw HelperProtocolError.invalidRequest }
      repeat { index += 1 } while index < bytes.count && isDigit(bytes[index])
    }
    if try consumeIf(0x2E) {
      guard index < bytes.count, isDigit(bytes[index]) else { throw HelperProtocolError.invalidRequest }
      repeat { index += 1 } while index < bytes.count && isDigit(bytes[index])
    }
    if index < bytes.count, bytes[index] == 0x45 || bytes[index] == 0x65 {
      index += 1
      if index < bytes.count, bytes[index] == 0x2B || bytes[index] == 0x2D { index += 1 }
      guard index < bytes.count, isDigit(bytes[index]) else { throw HelperProtocolError.invalidRequest }
      repeat { index += 1 } while index < bytes.count && isDigit(bytes[index])
    }
  }

  private mutating func scanLiteral(_ literal: [UInt8]) throws {
    guard index + literal.count <= bytes.count,
      Array(bytes[index..<(index + literal.count)]) == literal else {
      throw HelperProtocolError.invalidRequest
    }
    index += literal.count
  }

  private mutating func consume(_ byte: UInt8) throws {
    guard try consumeIf(byte) else { throw HelperProtocolError.invalidRequest }
  }

  private mutating func consumeIf(_ byte: UInt8) throws -> Bool {
    guard index < bytes.count, bytes[index] == byte else { return false }
    index += 1
    return true
  }

  private func isDigit(_ byte: UInt8) -> Bool {
    byte >= 0x30 && byte <= 0x39
  }

  private func isDigitOneThroughNine(_ byte: UInt8) -> Bool {
    byte >= 0x31 && byte <= 0x39
  }

  private func isHexDigit(_ byte: UInt8) -> Bool {
    (byte >= 0x30 && byte <= 0x39)
      || (byte >= 0x41 && byte <= 0x46)
      || (byte >= 0x61 && byte <= 0x66)
  }
}

private func rejectDuplicateJSONMembers(_ line: Data) throws {
  var validator = DuplicateJSONMemberValidator(line)
  try validator.validate()
}

private func decodeRequest(_ line: Data) throws -> HelperRequest {
  try rejectDuplicateJSONMembers(line)
  let value = try JSONSerialization.jsonObject(with: line, options: [])
  guard let object = value as? [String: Any], exactInteger(object["version"]) == protocolVersion,
    let id = exactString(object["id"], pattern: requestIDPattern, maximum: 64),
    let rawOperation = object["op"] as? String,
    let operation = RequestOperation(rawValue: rawOperation) else {
    throw HelperProtocolError.invalidRequest
  }

  switch operation {
  case .hello:
    try exactKeys(object, ["version", "id", "op", "clientNonce", "proof"])
    guard let clientNonce = decodeBase64URL(object["clientNonce"], bytes: 32),
      let proof = decodeBase64URL(object["proof"], bytes: 32) else {
      throw HelperProtocolError.invalidRequest
    }
    return .hello(id: id, clientNonce: clientNonce, proof: proof)

  case .probe, .selfTest, .prepare, .connect, .teardown:
    try exactKeys(object, ["version", "id", "op", "sessionId", "serverNonce", "proof"])
    guard let sessionID = exactString(object["sessionId"], pattern: sessionIDPattern, maximum: 43),
      let serverNonce = decodeBase64URL(object["serverNonce"], bytes: 32),
      let proof = decodeBase64URL(object["proof"], bytes: 32) else {
      throw HelperProtocolError.invalidRequest
    }
    return .authenticated(id: id, operation: operation, sessionID: sessionID, serverNonce: serverNonce, muted: nil, proof: proof)

  case .mute:
    try exactKeys(object, ["version", "id", "op", "sessionId", "serverNonce", "muted", "proof"])
    guard let sessionID = exactString(object["sessionId"], pattern: sessionIDPattern, maximum: 43),
      let serverNonce = decodeBase64URL(object["serverNonce"], bytes: 32),
      let muted = exactBoolean(object["muted"]),
      let proof = decodeBase64URL(object["proof"], bytes: 32) else {
      throw HelperProtocolError.invalidRequest
    }
    return .authenticated(id: id, operation: operation, sessionID: sessionID, serverNonce: serverNonce, muted: muted, proof: proof)
  }
}

private func hmac(_ secret: Data, _ message: String) -> Data {
  let key = SymmetricKey(data: secret)
  return Data(HMAC<SHA256>.authenticationCode(for: Data(message.utf8), using: key))
}

private func constantTimeEquals(_ lhs: Data, _ rhs: Data) -> Bool {
  guard lhs.count == rhs.count else { return false }
  var difference: UInt8 = 0
  for (left, right) in zip(lhs, rhs) {
    difference |= left ^ right
  }
  return difference == 0
}

private func helloProof(secret: Data, id: String, clientNonce: Data) -> Data {
  hmac(secret, "cortex-call-audio-helper/v1|hello|\(id)|\(encodeBase64URL(clientNonce))")
}

private func requestProof(
  secret: Data,
  id: String,
  operation: RequestOperation,
  session: HelperSession,
  muted: Bool?,
) -> Data {
  let argument = muted.map { $0 ? "true" : "false" } ?? "-"
  return hmac(
    secret,
    "cortex-call-audio-helper/v1|request|\(id)|\(operation.rawValue)|\(session.id)|\(encodeBase64URL(session.serverNonce))|\(argument)",
  )
}

private func canonicalResponseDigest(result: [String: Any]?, error: HelperProtocolError?) -> String {
  let payload: Data
  if let result, let serialized = try? JSONSerialization.data(withJSONObject: result, options: [.sortedKeys]) {
    payload = serialized
  } else if let error {
    payload = Data(error.code.utf8)
  } else {
    payload = Data()
  }
  return encodeBase64URL(Data(SHA256.hash(data: payload)))
}

private func responseProof(
  secret: Data,
  id: String,
  session: HelperSession?,
  ok: Bool,
  result: [String: Any]?,
  error: HelperProtocolError?,
) -> String? {
  guard let session else { return nil }
  let status = ok ? "ok" : "error"
  let digest = canonicalResponseDigest(result: result, error: error)
  return encodeBase64URL(hmac(
    secret,
    "cortex-call-audio-helper/v1|response|\(id)|\(session.id)|\(encodeBase64URL(session.serverNonce))|\(status)|\(digest)",
  ))
}

private func secureRandomBytes(count: Int) throws -> Data {
  var bytes = [UInt8](repeating: 0, count: count)
  guard SecRandomCopyBytes(kSecRandomDefault, count, &bytes) == errSecSuccess else {
    throw HelperProtocolError.invalidToken
  }
  return Data(bytes)
}

func readTokenForService() throws -> Data {
  guard let rawToken = ProcessInfo.processInfo.environment[tokenEnvironmentKey],
    let token = decodeBase64URL(rawToken, bytes: 32) else {
    throw HelperProtocolError.invalidToken
  }
  // Do not leave the token visible to a later child process accidentally
  // spawned by a future helper extension.
  unsetenv(tokenEnvironmentKey)
  return token
}

private func makeResponse(
  id: String?,
  ok: Bool,
  result: [String: Any]? = nil,
  error: HelperProtocolError? = nil,
  secret: Data? = nil,
  session: HelperSession? = nil,
) -> Data {
  var object: [String: Any] = [
    "version": protocolVersion,
    "id": id ?? NSNull(),
    "ok": ok,
  ]
  if let result { object["result"] = result }
  if let error { object["error"] = ["code": error.code] }
  if let secret, let proof = responseProof(
    secret: secret,
    id: id ?? "",
    session: session,
    ok: ok,
    result: result,
    error: error,
  ) {
    object["proof"] = proof
  }
  // All response objects are locally constructed from fixed keys and bounded
  // values.  The serialized form is never used as an authentication input.
  return (try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])) ?? Data("{\"version\":1,\"id\":null,\"ok\":false,\"error\":{\"code\":\"invalid_request\"}}".utf8)
}

private func writeResponse(_ response: Data) {
  FileHandle.standardOutput.write(response)
  FileHandle.standardOutput.write(Data([0x0A]))
}

final class HelperProtocolServer {
  private let secret: Data
  private var session: HelperSession?
  private var seenRequestIDs = Set<String>()
  private var requestCount = 0
  private let routeController: PhoneOutputRouteControlling

  init(secret: Data, routeController: PhoneOutputRouteControlling = PhoneOutputRouteFactory.make()) {
    self.secret = secret
    self.routeController = routeController
  }

  func handle(_ line: Data) -> Data {
    var requestID: String?
    do {
      let request = try decodeRequest(line)
      requestID = request.id
      guard requestCount < maximumRequestsPerProcess else { throw HelperProtocolError.requestLimitReached }
      requestCount += 1

      switch request {
      case let .hello(id, clientNonce, proof):
        guard session == nil else { throw HelperProtocolError.sessionAlreadyEstablished }
        guard constantTimeEquals(proof, helloProof(secret: secret, id: id, clientNonce: clientNonce)) else {
          throw HelperProtocolError.unauthorized
        }
        let created = HelperSession(id: encodeBase64URL(try secureRandomBytes(count: 32)), serverNonce: try secureRandomBytes(count: 32))
        session = created
        return makeResponse(
          id: id,
          ok: true,
          result: [
            "sessionId": created.id,
            "serverNonce": encodeBase64URL(created.serverNonce),
            "protocol": "cortex-call-audio-helper-v1",
          ],
          secret: secret,
          session: created,
        )

      case let .authenticated(id, operation, sessionID, serverNonce, muted, proof):
        guard let currentSession = session else { throw HelperProtocolError.sessionRequired }
        guard sessionID == currentSession.id, constantTimeEquals(serverNonce, currentSession.serverNonce) else {
          throw HelperProtocolError.unauthorized
        }
        guard seenRequestIDs.count < maximumSeenRequestIDs, !seenRequestIDs.contains(id) else {
          throw HelperProtocolError.replayDetected
        }
        guard constantTimeEquals(
          proof,
          requestProof(
            secret: secret,
            id: id,
            operation: operation,
            session: currentSession,
            muted: muted,
          ),
        ) else {
          throw HelperProtocolError.unauthorized
        }
        seenRequestIDs.insert(id)

        switch operation {
        case .hello:
          throw HelperProtocolError.sessionAlreadyEstablished
        case .probe:
          let routeStatus = routeController.statusObject()
          return makeResponse(
            id: id,
            ok: true,
            result: [
              "endpointContract": [
                "aiVoiceUID": "com.local.cortex.call-audio.ai-voice",
                "phoneMicUID": "com.local.cortex.call-audio.phone-mic",
              ],
              "processTap": ProcessTapPreparation.capabilities().responseObject(),
              "mediaState": routeStatus["mediaState"] ?? "inactive",
              "routeState": routeStatus["routeState"] ?? "idle",
              "desiredMuted": routeStatus["desiredMuted"] ?? true,
              "activationGate": routeStatus["activationGate"] ?? "unknown",
            ],
            secret: secret,
            session: currentSession,
          )
        case .selfTest:
          return makeResponse(
            id: id,
            ok: true,
            result: [
              "tone": generatedToneSummary(),
              "pcmPersistence": "none",
              "mediaState": routeController.statusObject()["mediaState"] ?? "inactive",
              "routeState": routeController.statusObject()["routeState"] ?? "idle",
            ],
            secret: secret,
            session: currentSession,
          )
        case .prepare:
          do {
            let result = try routeController.prepare()
            return makeResponse(
              id: id,
              ok: true,
              result: result,
              secret: secret,
              session: currentSession,
            )
          } catch ProcessTapPreparationError.unsupportedOS {
            throw HelperProtocolError.unsupportedOS
          } catch PhoneOutputRouteError.unsupportedOS {
            throw HelperProtocolError.unsupportedOS
          } catch {
            throw HelperProtocolError.mediaRelayUnavailable
          }
        case .connect:
          do {
            return makeResponse(
              id: id,
              ok: true,
              result: try routeController.connect(),
              secret: secret,
              session: currentSession,
            )
          } catch PhoneOutputRouteError.activationDisabled {
            let state = routeController.statusObject()["routeState"] as? String
            if state != "prepared" { throw HelperProtocolError.routeNotPrepared }
            throw HelperProtocolError.mediaRelayUnavailable
          } catch {
            throw HelperProtocolError.mediaRelayUnavailable
          }
        case .mute:
          guard let muted else { throw HelperProtocolError.invalidRequest }
          do {
            return makeResponse(
              id: id,
              ok: true,
              result: try routeController.setMuted(muted),
              secret: secret,
              session: currentSession,
            )
          } catch {
            throw HelperProtocolError.routeNotPrepared
          }
        case .teardown:
          do {
            return makeResponse(
              id: id,
              ok: true,
              result: try routeController.teardown(),
              secret: secret,
              session: currentSession,
            )
          } catch {
            throw HelperProtocolError.mediaRelayUnavailable
          }
        }
      }
    } catch let error as HelperProtocolError {
      return makeResponse(id: requestID, ok: false, error: error, secret: secret, session: session)
    } catch {
      return makeResponse(id: requestID, ok: false, error: .invalidRequest, secret: secret, session: session)
    }
  }

  /// Framing failures occur before a line can be decoded, but after a verified
  /// session they still need the same response-integrity binding as a decoded
  /// request failure. The ID remains null because the unsafe frame has no
  /// trusted request identifier.
  func invalidFramingResponse() -> Data {
    makeResponse(id: nil, ok: false, error: .invalidRequest, secret: secret, session: session)
  }
}

/// Bounded, streaming NDJSON input. The server never reads arbitrary files,
/// rejects a complete request larger than 16 KiB, and fails closed when the
/// queued input after a pipe read exceeds 64 KiB. It emits one response per
/// complete line.
func serveStandardInput(secret: Data) {
  let server = HelperProtocolServer(secret: secret)
  var pending = Data()
  while true {
    // `availableData` returns promptly once a pipe writer supplies a short
    // NDJSON request; `read(upToCount:)` is permitted to wait for a larger
    // buffer on some pipe implementations and would make request/response
    // lockstep unnecessarily fragile.
    let chunk = FileHandle.standardInput.availableData
    guard !chunk.isEmpty else { break }
    pending.append(chunk)
    if pending.count > maximumBufferedInputBytes {
      writeResponse(server.invalidFramingResponse())
      return
    }
    while let newline = pending.firstIndex(of: 0x0A) {
      let line = pending.prefix(upTo: newline)
      pending.removeSubrange(...newline)
      let withoutCarriageReturn = line.last == 0x0D ? line.dropLast() : line[...]
      guard !withoutCarriageReturn.isEmpty, withoutCarriageReturn.count <= maximumLineBytes else {
        writeResponse(server.invalidFramingResponse())
        continue
      }
      writeResponse(server.handle(Data(withoutCarriageReturn)))
    }
  }
  if !pending.isEmpty {
    writeResponse(server.invalidFramingResponse())
  }
}

private func generatedToneSummary() -> [String: Any] {
  let sampleRate = 48_000.0
  let frequency = 997.0
  let frameCount = 4_800
  var sumOfSquares = 0.0
  var peak = 0.0
  var checksum: UInt64 = 0xcbf29ce484222325
  for frame in 0..<frameCount {
    let sample = sin((2.0 * Double.pi * frequency * Double(frame)) / sampleRate) * 0.25
    sumOfSquares += sample * sample
    peak = max(peak, abs(sample))
    let bits = sample.bitPattern
    for offset in stride(from: 0, to: 64, by: 8) {
      checksum ^= (bits >> UInt64(offset)) & 0xff
      checksum &*= 0x100000001b3
    }
  }
  return [
    "sampleRateHz": Int(sampleRate),
    "frequencyHz": Int(frequency),
    "frameCount": frameCount,
    "peak": peak,
    "rms": sqrt(sumOfSquares / Double(frameCount)),
    "checksum": String(checksum, radix: 16),
  ]
}

func runSelfTest() -> Int32 {
  // The test tone is generated, summarized, and discarded in memory.  It is
  // never sent to a Core Audio device, written to a file, or transmitted.
  let tone = generatedToneSummary()
  let capabilities = ProcessTapPreparation.capabilities()
  var result: [String: Any] = [
    "ok": true,
    "protocol": "cortex-call-audio-helper-v1",
    "tone": tone,
    "processTap": capabilities.responseObject(),
    "pcmPersistence": "none",
    "mediaState": "inactive",
  ]

  // Exercise strict unknown-field rejection with a synthetic in-memory line.
  let malformed = Data("{\"version\":1,\"id\":\"self-test\",\"op\":\"hello\",\"clientNonce\":\"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA\",\"proof\":\"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA\",\"extra\":true}".utf8)
  do {
    _ = try decodeRequest(malformed)
    result["ok"] = false
    result["failure"] = "strict_request_shape_not_enforced"
  } catch {
    result["strictRequestShape"] = "enforced"
  }
  // Foundation's JSON decoder accepts duplicate object members and keeps one
  // value.  The protocol's preflight validator must reject them before any
  // dictionary is formed, including when one spelling uses a JSON escape.
  let duplicateMember = Data("{\"version\":1,\"id\":\"self-test\",\"\\u0069d\":\"shadow-id\",\"op\":\"hello\",\"clientNonce\":\"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA\",\"proof\":\"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA\"}".utf8)
  do {
    _ = try decodeRequest(duplicateMember)
    result["ok"] = false
    result["failure"] = "duplicate_json_member_not_rejected"
  } catch {
    result["duplicateJSONMembers"] = "rejected"
  }
  let numericMute: [String: Any] = [
    "version": protocolVersion,
    "id": "self-test-mute",
    "op": "mute",
    "sessionId": String(repeating: "A", count: 43),
    "serverNonce": String(repeating: "A", count: 43),
    "muted": 1,
    "proof": String(repeating: "A", count: 43),
  ]
  do {
    let encoded = try JSONSerialization.data(withJSONObject: numericMute, options: [.sortedKeys])
    _ = try decodeRequest(encoded)
    result["ok"] = false
    result["failure"] = "numeric_boolean_not_rejected"
  } catch {
    result["numericBoolean"] = "rejected"
  }
  let selfTestSecret = Data(repeating: 0x41, count: 32)
  let selfTestNonce = Data(repeating: 0x42, count: 32)
  let validHello: [String: Any] = [
    "version": protocolVersion,
    "id": "self-test-hello",
    "op": "hello",
    "clientNonce": encodeBase64URL(selfTestNonce),
    "proof": encodeBase64URL(helloProof(secret: selfTestSecret, id: "self-test-hello", clientNonce: selfTestNonce)),
  ]
  do {
    let encoded = try JSONSerialization.data(withJSONObject: validHello, options: [.sortedKeys])
    guard case .hello = try decodeRequest(encoded) else { throw HelperProtocolError.invalidRequest }
    result["validRequestShape"] = "accepted"
  } catch {
    result["ok"] = false
    result["failure"] = "valid_request_shape_rejected"
  }
  writeResponse((try? JSONSerialization.data(withJSONObject: result, options: [.sortedKeys])) ?? Data("{\"ok\":false}".utf8))
  return result["ok"] as? Bool == true ? 0 : 1
}
