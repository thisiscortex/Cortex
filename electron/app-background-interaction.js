// The separate browser:interact host grant controls this operation. It only
// targets a named button on an existing app-owned background page.
async function clickBackgroundButton(page, body) {
  const buttonText = String(body.buttonText || '').trim();
  if (!buttonText || buttonText.length > 120) throw new Error('Invalid button text');
  if (page.webContents.getURL() !== body.expectedUrl) throw new Error('The background page has changed; read it again.');
  const result = await page.webContents.executeJavaScript(`(() => {
    if (location.href !== ${JSON.stringify(body.expectedUrl)}) return { error: 'The background page has changed; read it again.' };
    const clean = value => String(value || '').replace(/\\s+/g, ' ').trim();
    const matches = Array.from(document.querySelectorAll('button')).filter(button => {
      const style = getComputedStyle(button);
      return clean(button.innerText) === ${JSON.stringify(buttonText)}
        && button.getClientRects().length && style.visibility !== 'hidden' && style.display !== 'none';
    });
    if (matches.length !== 1) return { error: 'Expected exactly one visible button.' };
    const button = matches[0];
    if (button.disabled || button.getAttribute('aria-disabled') === 'true'
      || button.form || button.closest('form') || ['submit', 'reset'].includes(button.getAttribute('type'))) {
      return { error: 'Form, submit, reset and disabled buttons are not supported.' };
    }
    button.click();
    return { clicked: true };
  })()`, true);
  if (result?.error) throw new Error(result.error);
  await new Promise(resolve => setTimeout(resolve, 200));
  return result;
}

module.exports = { clickBackgroundButton };
