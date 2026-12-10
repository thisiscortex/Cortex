# Cortex Call Audio Windows driver contract

This directory records the Windows virtual-audio contract used by the Local
Concierge development path. It is not a driver binary, installer, signed
package, or proof that a Windows machine has the endpoints installed.

The future Cortex-owned Windows driver must expose four active WASAPI
endpoints:

| Endpoint | Direction | Flow |
| --- | --- | --- |
| `Cortex AI Voice` | output/render | Cortex Realtime audio into the Phone microphone bridge |
| `Cortex Phone Mic` | input/capture | Phone Link microphone input |
| `Cortex Call Output` | output/render | Phone Link remote-call audio into the Cortex bridge |
| `Cortex Call Capture` | input/capture | Chromium Realtime microphone input |

The two one-way routes are therefore:

```text
Cortex AI Voice -> Cortex Phone Mic
Cortex Call Output -> Cortex Call Capture
```

The current Electron proof enumerates active Windows Core Audio endpoints with
the system MMDevice API and accepts only those four exact name/direction pairs.
Its boolean start gate is paired with a bounded status doctor that reports only
missing canonical endpoint names; it never exposes endpoint IDs, arbitrary
device names, or PowerShell output to the renderer. The browser then resolves only the
`Cortex Call Capture` input and `Cortex AI Voice` output for the sealed
Realtime route. No system default is changed and BlackHole is not accepted on
Windows.

The current supported development substitute is the explicit
`voicemeeter-banana-development-v1` profile. Cortex now owns three bounded
pieces around that third-party endpoint layer:

- Layer A starts VoiceMeeter Banana through `VBVMR_RunVoicemeeter`, records
  only a process it started, and disposes that process during host teardown.
- Layer B applies the fixed VAIO/B1 and AUX/B2 virtual-strip assignments and
  requires `VBVMR_GetParameterFloat` readback for all four routing values.
- The Windows communications-default lease selects the fixed VoiceMeeter
  render/capture endpoints for Phone Link and restores the prior endpoint IDs
  in Electron main memory on every terminal path.

Layer C is still an evidence gate: no endpoint enumeration, bus readback, or
default-device mutation proves that a real Phone Link call carries audio in
both directions. A consenting physical call or no-call test-tone round trip,
plus clean-machine installer verification, is still required before this
path can be described as production-ready. The future Cortex-owned WDM/WaveRT
driver remains a separate option and is not required for this development
substitute.
