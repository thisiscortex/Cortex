export function cuaResponse(code, message, extra = {}, isError = true) {
  return {
    content: [{ type: 'text', text: JSON.stringify({
      verified: false,
      effect: 'none',
      escalation: 'electron_service',
      path: 'cua-driver',
      degraded: true,
      delivery_mode: 'none',
      verdict: 'escalate',
      code,
      message,
      ...extra,
    }) }],
    isError,
  };
}
