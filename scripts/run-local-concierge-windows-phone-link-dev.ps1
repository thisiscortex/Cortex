$ErrorActionPreference = 'Stop'

# Call-only Windows development launcher. It enables the reviewed direct-number
# staging, final Phone Link handoff, and the sealed Realtime media path. The
# native endpoint probe remains a hard gate before any call audio is opened.
$env:CORTEX_LOCAL_CONCIERGE_ENABLED = '1'
$env:CORTEX_LOCAL_CONCIERGE_UI = '1'
$env:CORTEX_LOCAL_CONCIERGE_MCP = '1'
$env:CORTEX_LOCAL_CONCIERGE_DIRECT_CALL = '1'
$env:CORTEX_LOCAL_CONCIERGE_ASSISTED_DIAL = '1'
$env:CORTEX_LOCAL_CONCIERGE_AUTOMATIC_DIAL = '1'
$env:CORTEX_LOCAL_CONCIERGE_WINDOWS_PHONE_LINK_HANDOFF = '1'
$env:CORTEX_LOCAL_CONCIERGE_WINDOWS_PHONE_AUTOMATION = '1'
$env:CORTEX_LOCAL_CONCIERGE_DEV_ASSISTED_HANDOFF = '1'
$env:CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME = '1'
$env:CORTEX_LOCAL_CONCIERGE_WINDOWS_CALL_AUDIO = '1'
$env:CORTEX_LOCAL_CONCIERGE_WINDOWS_VOICEMEETER = '1'

& npm.cmd exec -- bun run electron:dev
exit $LASTEXITCODE
