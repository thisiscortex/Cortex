// Reads and sets the macOS default audio devices, so Call Assistant does not
// depend on Homebrew having installed SwitchAudioSource. It accepts exactly the
// three forms Cortex uses, with the same output:
//
//   cortex-audio-switch -a -t input|output|system   list device names
//   cortex-audio-switch -c -t input|output|system   current device name
//   cortex-audio-switch -s NAME -t input|output|system
//
// Plus one of its own: `-r -t input` prints 1 while any app is using the
// current device, which is how an ongoing call is noticed, and `-p` prints 1
// while the call daemon itself is recording or playing (macOS 14.2 and later).

import CoreAudio
import Foundation

func fail(_ message: String) -> Never {
  FileHandle.standardError.write(Data((message + "\n").utf8))
  exit(1)
}

func address(_ selector: AudioObjectPropertySelector,
             _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal) -> AudioObjectPropertyAddress {
  AudioObjectPropertyAddress(mSelector: selector, mScope: scope, mElement: kAudioObjectPropertyElementMain)
}

let system = AudioObjectID(kAudioObjectSystemObject)

func devices() -> [AudioDeviceID] {
  var property = address(kAudioHardwarePropertyDevices)
  var size: UInt32 = 0
  guard AudioObjectGetPropertyDataSize(system, &property, 0, nil, &size) == noErr else { fail("Cannot list devices.") }
  var ids = [AudioDeviceID](repeating: 0, count: Int(size) / MemoryLayout<AudioDeviceID>.size)
  guard AudioObjectGetPropertyData(system, &property, 0, nil, &size, &ids) == noErr else { fail("Cannot list devices.") }
  return ids
}

func name(_ device: AudioDeviceID) -> String {
  var property = address(kAudioObjectPropertyName)
  var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
  var value: Unmanaged<CFString>?
  guard AudioObjectGetPropertyData(device, &property, 0, nil, &size, &value) == noErr, let text = value else { return "" }
  return text.takeRetainedValue() as String
}

func hasStreams(_ device: AudioDeviceID, _ scope: AudioObjectPropertyScope) -> Bool {
  var property = address(kAudioDevicePropertyStreams, scope)
  var size: UInt32 = 0
  return AudioObjectGetPropertyDataSize(device, &property, 0, nil, &size) == noErr && size > 0
}

@available(macOS 14.2, *)
func callAudioActive() -> Bool {
  var property = address(kAudioHardwarePropertyProcessObjectList)
  var size: UInt32 = 0
  guard AudioObjectGetPropertyDataSize(system, &property, 0, nil, &size) == noErr else { fail("Cannot list processes.") }
  var processes = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
  guard AudioObjectGetPropertyData(system, &property, 0, nil, &size, &processes) == noErr else {
    fail("Cannot list processes.")
  }
  func running(_ process: AudioObjectID, _ selector: AudioObjectPropertySelector) -> Bool {
    var property = address(selector)
    var value: UInt32 = 0
    var size = UInt32(MemoryLayout<UInt32>.size)
    return AudioObjectGetPropertyData(process, &property, 0, nil, &size, &value) == noErr && value != 0
  }
  return processes.contains { process in
    var property = address(kAudioProcessPropertyBundleID)
    var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
    var bundle: Unmanaged<CFString>?
    guard AudioObjectGetPropertyData(process, &property, 0, nil, &size, &bundle) == noErr,
          bundle?.takeRetainedValue() as String? == "com.apple.avconferenced" else { return false }
    return running(process, kAudioProcessPropertyIsRunningInput)
      || running(process, kAudioProcessPropertyIsRunningOutput)
  }
}

var arguments = Array(CommandLine.arguments.dropFirst())
if arguments == ["-p"] {
  guard #available(macOS 14.2, *) else { fail("Needs macOS 14.2.") }
  print(callAudioActive() ? 1 : 0)
  exit(0)
}
guard let typeFlag = arguments.firstIndex(of: "-t"), typeFlag + 1 < arguments.count else {
  fail("Usage: cortex-audio-switch (-a | -c | -s NAME) -t input|output|system")
}
let type = arguments[typeFlag + 1]
arguments.removeSubrange(typeFlag...(typeFlag + 1))

let selector: AudioObjectPropertySelector
let scope: AudioObjectPropertyScope
switch type {
case "input": (selector, scope) = (kAudioHardwarePropertyDefaultInputDevice, kAudioObjectPropertyScopeInput)
case "output": (selector, scope) = (kAudioHardwarePropertyDefaultOutputDevice, kAudioObjectPropertyScopeOutput)
case "system": (selector, scope) = (kAudioHardwarePropertyDefaultSystemOutputDevice, kAudioObjectPropertyScopeOutput)
default: fail("Unknown device type.")
}
let usable = devices().filter { hasStreams($0, scope) }

func defaultDevice() -> AudioDeviceID {
  var property = address(selector)
  var device = AudioDeviceID(0)
  var size = UInt32(MemoryLayout<AudioDeviceID>.size)
  guard AudioObjectGetPropertyData(system, &property, 0, nil, &size, &device) == noErr else { fail("Cannot read the device.") }
  return device
}

switch arguments.first {
case "-r" where arguments.count == 1:
  var property = address(kAudioDevicePropertyDeviceIsRunningSomewhere)
  var running: UInt32 = 0
  var size = UInt32(MemoryLayout<UInt32>.size)
  guard AudioObjectGetPropertyData(defaultDevice(), &property, 0, nil, &size, &running) == noErr else {
    fail("Cannot read the device state.")
  }
  print(running == 0 ? 0 : 1)
case "-a" where arguments.count == 1:
  usable.map(name).forEach { print($0) }
case "-c" where arguments.count == 1:
  print(name(defaultDevice()))
case "-s" where arguments.count == 2:
  let matches = usable.filter { name($0) == arguments[1] }
  guard matches.count == 1 else { fail("Expected exactly one device with that name.") }
  var property = address(selector)
  var device = matches[0]
  let size = UInt32(MemoryLayout<AudioDeviceID>.size)
  guard AudioObjectSetPropertyData(system, &property, 0, nil, size, &device) == noErr else { fail("Cannot set the device.") }
default:
  fail("Usage: cortex-audio-switch (-a | -c | -s NAME) -t input|output|system")
}
