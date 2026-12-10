// Clipboard for the Builder overlay: Electron bridge first, then the web API,
// then a hidden textarea (the overlay can run without clipboard permission).

export async function copyText(text: string): Promise<boolean> {
  try {
    const bridge = window.claudeSessions?.clipboard?.writeText;
    if (bridge) {
      await bridge(text);
      return true;
    }
  } catch {
    /* try the next route */
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    /* try the next route */
  }
  try {
    const field = document.createElement('textarea');
    field.value = text;
    field.setAttribute('readonly', '');
    field.style.position = 'fixed';
    field.style.opacity = '0';
    document.body.appendChild(field);
    field.select();
    const copied = document.execCommand('copy');
    document.body.removeChild(field);
    return copied;
  } catch {
    return false;
  }
}
