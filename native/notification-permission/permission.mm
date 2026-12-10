// In-process Node-API bridge: permission belongs to the hosting Electron app.
#define NAPI_VERSION 8
#include <node_api.h>
#import <Foundation/Foundation.h>
#import <UserNotifications/UserNotifications.h>
#include <memory>
#include <mutex>
#include <string>

struct NativeResult {
  std::mutex mutex;
  std::string state = "unknown";
  dispatch_semaphore_t ready = dispatch_semaphore_create(0);
};
struct Work {
  napi_async_work work;
  napi_deferred deferred;
  bool request;
  std::string state;
};

static void CompleteNative(std::shared_ptr<NativeResult> result, const char* state) {
  { std::lock_guard<std::mutex> lock(result->mutex); result->state = state; }
  dispatch_semaphore_signal(result->ready);
}

static void ReadSettings(std::shared_ptr<NativeResult> result) {
  @try {
    [[UNUserNotificationCenter currentNotificationCenter]
      getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings* settings) {
        const char* state = "unknown";
        switch (settings.authorizationStatus) {
          case UNAuthorizationStatusNotDetermined: state = "default"; break;
          case UNAuthorizationStatusDenied: state = "denied"; break;
          case UNAuthorizationStatusAuthorized:
          case UNAuthorizationStatusProvisional:
            state = settings.alertSetting == UNNotificationSettingDisabled ? "denied" : "granted";
            break;
          default: break;
        }
        CompleteNative(result, state);
      }];
  } @catch (NSException* exception) { CompleteNative(result, "unknown"); }
}

static void Execute(napi_env, void* raw) {
  Work* work = static_cast<Work*>(raw);
  auto result = std::make_shared<NativeResult>();
  @autoreleasepool {
    @try {
      if (![[NSBundle mainBundle] bundleIdentifier]) {
        CompleteNative(result, "unknown");
      } else if (work->request) {
        // The JS owner calls this only following the visible Allow action.
        dispatch_async(dispatch_get_main_queue(), ^{
          @try {
            [[UNUserNotificationCenter currentNotificationCenter]
              requestAuthorizationWithOptions:(UNAuthorizationOptionAlert | UNAuthorizationOptionSound | UNAuthorizationOptionBadge)
              completionHandler:^(BOOL granted, NSError* error) {
                if (error) CompleteNative(result, "unknown");
                else ReadSettings(result);
              }];
          } @catch (NSException* exception) { CompleteNative(result, "unknown"); }
        });
      } else {
        ReadSettings(result);
      }
      const int seconds = work->request ? 120 : 5;
      if (dispatch_semaphore_wait(result->ready, dispatch_time(DISPATCH_TIME_NOW, seconds * NSEC_PER_SEC)) == 0) {
        std::lock_guard<std::mutex> lock(result->mutex);
        work->state = result->state;
      } else work->state = "unknown";
    } @catch (NSException* exception) { work->state = "unknown"; }
  }
}

static void Complete(napi_env env, napi_status status, void* raw) {
  Work* work = static_cast<Work*>(raw);
  napi_value value;
  napi_create_string_utf8(env, status == napi_ok ? work->state.c_str() : "unknown", NAPI_AUTO_LENGTH, &value);
  napi_resolve_deferred(env, work->deferred, value);
  napi_delete_async_work(env, work->work);
  delete work;
}

static napi_value Run(napi_env env, bool request) {
  auto* work = new Work{};
  work->request = request;
  napi_value promise, name;
  napi_create_promise(env, &work->deferred, &promise);
  napi_create_string_utf8(env, "notification-permission", NAPI_AUTO_LENGTH, &name);
  napi_create_async_work(env, nullptr, name, Execute, Complete, work, &work->work);
  napi_queue_async_work(env, work->work);
  return promise;
}
static napi_value Status(napi_env env, napi_callback_info) { return Run(env, false); }
static napi_value Request(napi_env env, napi_callback_info) { return Run(env, true); }
static napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor methods[] = {
    {"status", nullptr, Status, nullptr, nullptr, nullptr, napi_default, nullptr},
    {"request", nullptr, Request, nullptr, nullptr, nullptr, napi_default, nullptr},
  };
  napi_define_properties(env, exports, 2, methods);
  return exports;
}
NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
