#include <ApplicationServices/ApplicationServices.h>
#include <node_api.h>

// A text input method (e.g. Telex) need not provide Unicode layout data.
// Post physical shortcut transitions directly, without querying the IME.
static napi_value Toggle(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value argv[3];
  uint32_t code, flags;
  bool down;
  if (napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr) != napi_ok ||
      argc != 3 || napi_get_value_uint32(env, argv[0], &code) != napi_ok ||
      code > 126 || napi_get_value_bool(env, argv[1], &down) != napi_ok ||
      napi_get_value_uint32(env, argv[2], &flags) != napi_ok ||
      (flags & ~(kCGEventFlagMaskCommand | kCGEventFlagMaskShift |
                 kCGEventFlagMaskControl | kCGEventFlagMaskAlternate))) {
    napi_throw_type_error(env, nullptr, "Invalid macOS key transition");
    return nullptr;
  }
  if (down && !CGPreflightPostEventAccess()) {
    napi_throw_error(env, "accessibility_denied", "macOS Accessibility permission is required for keyboard input");
    return nullptr;
  }
  CGEventRef event = CGEventCreateKeyboardEvent(nullptr, (CGKeyCode)code, down);
  if (!event) {
    napi_throw_error(env, "keyboard_event_failed", "Could not create a macOS keyboard event");
    return nullptr;
  }
  CGEventSetFlags(event, flags);
  CGEventPost(kCGHIDEventTap, event);
  CFRelease(event);
  return nullptr;
}

static napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor method = {"toggle", nullptr, Toggle, nullptr, nullptr, nullptr, napi_default, nullptr};
  napi_define_properties(env, exports, 1, &method);
  return exports;
}
NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
