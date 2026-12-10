// swift-tools-version: 6.0
import PackageDescription

let package = Package(
  name: "CortexCallAudioHelper",
  // The authenticated helper/protocol has a macOS 14 floor.  The immutable
  // `CATapDescription.bundleIDs` property is macOS 26-only and is referenced
  // exclusively behind `#available(macOS 26.0, *)`; do not raise the whole
  // package floor simply because the optional experimental build can use it.
  platforms: [
    .macOS(.v14),
  ],
  products: [
    .executable(
      name: "cortex-call-audio-helper",
      targets: ["CortexCallAudioHelper"],
    ),
  ],
  targets: [
    .executableTarget(
      name: "CortexCallAudioHelper",
      path: "Sources/CortexCallAudioHelper",
      linkerSettings: [
        .linkedFramework("CoreAudio"),
        .linkedFramework("CryptoKit"),
        .linkedFramework("Security"),
      ],
    ),
  ],
)
