/** This marker only suppresses alerts; it grants no execution/control authority. */
export function sessionNotificationsEnabled(request: Request): boolean {
  return request.headers.get('x-cortex-native-automation') !== '1'
    && !['remote-resume', 'messenger', 'product', 'browser-bridge'].includes(request.headers.get('x-cortex-notification-owner') || '');
}
