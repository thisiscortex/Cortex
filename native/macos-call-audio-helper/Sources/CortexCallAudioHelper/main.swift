import Foundation

private func printUsage() {
  #if CORTEX_EXPERIMENTAL_PHONE_OUTPUT_CAPTURE
  let experimentalUsage = """
    cortex-call-audio-helper --experimental-phone-output-plan

  This build contains a fixed Phone-output process-tap route. Authenticated
  prepare/connect activation additionally requires CORTEX_CALL_AUDIO_LIVE_CAPTURE=1.
  """
  #else
  let experimentalUsage = ""
  #endif
  let usage = """
  cortex-call-audio-helper

  Usage:
    cortex-call-audio-helper --self-test
    CORTEX_CALL_AUDIO_HELPER_TOKEN=<base64url-32-bytes> cortex-call-audio-helper --stdio
  \(experimentalUsage)

  The stdio service accepts authenticated, newline-delimited JSON only.
  It never opens or automates Phone/FaceTime, changes a default device,
  enumerates/selects devices by caller-supplied name, persists PCM, or contacts
  a network API. The normal build cannot activate a process tap.
  """
  FileHandle.standardError.write(Data((usage + "\n").utf8))
}

let arguments = Array(CommandLine.arguments.dropFirst())
switch arguments {
case ["--self-test"]:
  exit(runSelfTest())
case ["--stdio"]:
  do {
    try serveStandardInput(secret: readTokenForService())
    exit(0)
  } catch {
    FileHandle.standardError.write(Data("cortex-call-audio-helper refused to start.\n".utf8))
    exit(64)
  }
#if CORTEX_EXPERIMENTAL_PHONE_OUTPUT_CAPTURE
case ["--experimental-phone-output-plan"]:
  exit(runExperimentalPhoneOutputCapturePlanSelfTest())
#endif
case ["--help"], ["-h"]:
  printUsage()
  exit(0)
default:
  printUsage()
  exit(64)
}
