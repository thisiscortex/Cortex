## Installed response styles

Manifest API 1.6 add-ons can declare one `surfaces.responseStyles` entry. Cortex
reads its bounded body only from a successfully installed package and resolves
the current default plus a per-session override at each ordinary typed Claude or
Codex provider run. Voice, Chat HUD, Builder, web sources, and unsupported local
providers do not receive this prompt layer.

Style-body reads canonicalize the installed root (so an intentionally linked
Cortex state root remains supported) but reject symlinked package ancestors or
final files, non-regular files, and bodies above the 16 KiB ceiling.

