#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#import <CommonCrypto/CommonDigest.h>
#include <unistd.h>
#include <node_api.h>
#include <chrono>
#include <string>
#include <vector>
#include <cstdio>

// Fixed Claude Desktop surface only. Never traverse transcript messages or an
// embedded site's AXWebArea, and never ask macOS to grant Accessibility.
static id Attribute(AXUIElementRef element, CFStringRef name) {
  CFTypeRef value = nullptr;
  if (AXUIElementCopyAttributeValue(element, name, &value) != kAXErrorSuccess) return nil;
  return CFBridgingRelease(value);
}
static NSString* Text(id value) {
  if ([value isKindOfClass:NSString.class]) return value;
  if ([value isKindOfClass:NSURL.class]) return [value absoluteString];
  return @"";
}
static NSString* Label(AXUIElementRef element) {
  NSString* title = Text(Attribute(element, kAXTitleAttribute));
  return title.length ? title : Text(Attribute(element, kAXDescriptionAttribute));
}
static NSArray* Children(AXUIElementRef element) {
  id value = Attribute(element, kAXChildrenAttribute);
  return [value isKindOfClass:NSArray.class] ? value : @[];
}
static bool Enabled(AXUIElementRef element) {
  id value = Attribute(element, kAXEnabledAttribute);
  return [value isKindOfClass:NSNumber.class] && [value boolValue];
}
static bool Pressable(AXUIElementRef element) {
  CFArrayRef actions = nullptr;
  if (AXUIElementCopyActionNames(element, &actions) != kAXErrorSuccess) return false;
  bool result = [(__bridge NSArray*)actions containsObject:(__bridge NSString*)kAXPressAction];
  CFRelease(actions);
  return result;
}
struct Walk {
  int count = 0;
  bool complete = true;
  std::chrono::steady_clock::time_point deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(1500);
  bool next(int depth) {
    if (depth > 32 || ++count > 6000 || std::chrono::steady_clock::now() > deadline) { complete = false; return false; }
    return true;
  }
};
static void FindDocument(AXUIElementRef element, NSString* wanted, Walk& walk, int depth, NSMutableArray* matches) {
  if (!walk.next(depth)) return;
  NSString* role = Text(Attribute(element, kAXRoleAttribute));
  NSString* url = Text(Attribute(element, CFSTR("AXURL")));
  if ([role isEqualToString:@"AXWebArea"] && [url isEqualToString:wanted]) {
    [matches addObject:(__bridge id)element];
    return;
  }
  if ([Label(element) isEqualToString:@"Chat messages"]) return;
  for (id child in Children(element)) FindDocument((__bridge AXUIElementRef)child, wanted, walk, depth + 1, matches);
}
struct Surface {
  NSMutableArray* buttons = [NSMutableArray array];
  NSMutableArray* texts = [NSMutableArray array];
  NSMutableArray* permissions = [NSMutableArray array];
  bool hasPrompt = false;
  bool textComplete = true;
};
static void ReadSurface(AXUIElementRef element, Walk& walk, int depth, Surface& surface, bool inPermission = false) {
  if (!walk.next(depth)) return;
  NSString* role = Text(Attribute(element, kAXRoleAttribute));
  NSString* label = Label(element);
  if ([role isEqualToString:@"AXWebArea"] || [label isEqualToString:@"Chat messages"]) return;
  bool permission = [label hasPrefix:@"Permission request:"];
  if (permission) [surface.permissions addObject:(__bridge id)element];
  if ([role isEqualToString:@"AXTextArea"] && [label isEqualToString:@"Prompt"]) surface.hasPrompt = true;
  if ([role isEqualToString:@"AXButton"] && Enabled(element) && Pressable(element)) {
    [surface.buttons addObject:@{ @"element": (__bridge id)element, @"label": label, @"permission": @(inPermission || permission) }];
    return;
  }
  if (inPermission || permission) {
    NSString* text = Text(Attribute(element, kAXValueAttribute));
    if (!text.length && [role isEqualToString:@"AXStaticText"]) text = label;
    if (text.length > 4096 || text.length && surface.texts.count >= 64) surface.textComplete = false;
    if (text.length && text.length <= 4096 && surface.texts.count < 64) [surface.texts addObject:text];
  }
  for (id child in Children(element)) ReadSurface((__bridge AXUIElementRef)child, walk, depth + 1, surface, inPermission || permission);
}
static NSDictionary* Snapshot(NSDictionary* input) {
  if (!AXIsProcessTrusted()) return @{ @"status": @"accessibility_required" };
  NSString* sessionId = Text(input[@"sessionId"]);
  NSRegularExpression* idPattern = [NSRegularExpression regularExpressionWithPattern:@"^local_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$" options:0 error:nil];
  if (![idPattern numberOfMatchesInString:sessionId options:0 range:NSMakeRange(0, sessionId.length)]) return @{ @"status": @"invalid_request" };
  NSArray* apps = [NSRunningApplication runningApplicationsWithBundleIdentifier:@"com.anthropic.claudefordesktop"];
  if (apps.count != 1) return @{ @"status": @"desktop_unavailable" };
  NSRunningApplication* app = apps.firstObject;
  NSString* wanted = [@"https://claude.ai/epitaxy/" stringByAppendingString:sessionId];
  AXUIElementRef application = AXUIElementCreateApplication(app.processIdentifier);
  AXUIElementSetMessagingTimeout(application, 0.15);
  Walk walk;
  NSMutableArray* matches = [NSMutableArray array];
  FindDocument(application, wanted, walk, 0, matches);
  // A few AX clients expose the document URL without its https prefix.
  if (!matches.count && walk.complete) FindDocument(application, [wanted substringFromIndex:8], walk, 0, matches);
  if (!walk.complete || matches.count != 1) {
    CFRelease(application);
    return @{ @"status": matches.count > 1 ? @"session_ambiguous" : @"session_not_visible" };
  }
  AXUIElementRef document = (__bridge AXUIElementRef)matches.firstObject;
  Surface surface;
  for (id child in Children(document)) ReadSurface((__bridge AXUIElementRef)child, walk, 0, surface);
  int stopCount = 0;
  for (NSDictionary* button in surface.buttons) {
    if ([button[@"label"] isEqualToString:@"Stop"] && ![button[@"permission"] boolValue]) stopCount++;
  }
  NSString* body = [surface.texts componentsJoinedByString:@"\n"];
  bool bodyComplete = surface.textComplete && body.length <= 16384;
  if (body.length > 16384) body = [body substringToIndex:16384];
  NSDictionary* result = @{
    @"status": walk.complete && surface.permissions.count <= 1 ? @"available" : @"surface_unavailable",
    @"sessionId": sessionId,
    @"appVersion": Text([[NSBundle bundleWithURL:app.bundleURL] objectForInfoDictionaryKey:@"CFBundleShortVersionString"]),
    @"adapterRevision": @"stop-only-v16",
    @"ownerKey": [NSString stringWithFormat:@"%d:%.6f", app.processIdentifier, app.launchDate.timeIntervalSince1970],
    @"phase": surface.permissions.count == 1 ? @"waiting_approval" : stopCount == 1 ? @"running" : surface.hasPrompt ? @"idle" : @"unknown",
    @"canStop": @(stopCount == 1 && surface.hasPrompt),
    @"permission": surface.permissions.count == 1 ? @{ @"title": Label((__bridge AXUIElementRef)surface.permissions.firstObject), @"body": body, @"complete": @(bodyComplete) } : (id)NSNull.null,
  };
  NSData* canonical = [NSJSONSerialization dataWithJSONObject:result options:NSJSONWritingSortedKeys error:nil];
  unsigned char digest[CC_SHA256_DIGEST_LENGTH];
  CC_SHA256(canonical.bytes, static_cast<CC_LONG>(canonical.length), digest);
  NSMutableString* signature = [NSMutableString string];
  for (unsigned char byte : digest) [signature appendFormat:@"%02x", byte];
  NSMutableDictionary* signedResult = [result mutableCopy];
  signedResult[@"signature"] = signature;
  NSString* action = Text(input[@"action"]);
  if (action.length) {
    // Permission replies go through the PermissionRequest hook; the only native action is Stop.
    if (![action isEqualToString:@"stop"]) signedResult = [@{ @"status": @"invalid_request" } mutableCopy];
    else if (![result[@"status"] isEqualToString:@"available"]
      || ![result[@"appVersion"] isEqualToString:@"2.26454.0"]
      || ![signature isEqualToString:Text(input[@"expectedSignature"])]) signedResult = [@{ @"status": @"stale_request" } mutableCopy];
    else {
      NSMutableArray* targets = [NSMutableArray array];
      for (NSDictionary* button in surface.buttons) {
        if ([result[@"canStop"] boolValue] && ![button[@"permission"] boolValue] && [button[@"label"] isEqualToString:@"Stop"]) [targets addObject:button[@"element"]];
      }
      if (targets.count != 1) signedResult = [@{ @"status": @"action_unavailable" } mutableCopy];
      else {
        AXError error = AXUIElementPerformAction((__bridge AXUIElementRef)targets.firstObject, kAXPressAction);
        signedResult = [@{ @"status": error == kAXErrorSuccess ? @"action_requested" : @"action_failed" } mutableCopy];
      }
    }
  }
  CFRelease(application);
  return signedResult;
}
struct Work { napi_async_work work; napi_deferred deferred; std::string input; std::string output; };
static void Execute(napi_env, void* raw) {
  Work* work = static_cast<Work*>(raw);
  @autoreleasepool {
    @try {
      NSData* data = [NSData dataWithBytes:work->input.data() length:work->input.size()];
      id input = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
      NSDictionary* result = [input isKindOfClass:NSDictionary.class] ? Snapshot(input) : @{ @"status": @"invalid_request" };
      NSData* output = [NSJSONSerialization dataWithJSONObject:result options:NSJSONWritingSortedKeys error:nil];
      work->output.assign(static_cast<const char*>(output.bytes), output.length);
    } @catch (NSException*) { work->output = "{\"status\":\"native_unavailable\"}"; }
  }
}
static void Complete(napi_env env, napi_status status, void* raw) {
  Work* work = static_cast<Work*>(raw);
  napi_value value;
  const std::string output = status == napi_ok ? work->output : "{\"status\":\"native_unavailable\"}";
  napi_create_string_utf8(env, output.c_str(), output.size(), &value);
  napi_resolve_deferred(env, work->deferred, value);
  napi_delete_async_work(env, work->work);
  delete work;
}
static napi_value Run(napi_env env, napi_callback_info info) {
  size_t argc = 1, length = 0; napi_value argument;
  napi_get_cb_info(env, info, &argc, &argument, nullptr, nullptr);
  if (argc != 1 || napi_get_value_string_utf8(env, argument, nullptr, 0, &length) != napi_ok || length > 16384) {
    napi_throw_type_error(env, nullptr, "Expected bounded JSON input"); return nullptr;
  }
  auto* work = new Work{}; std::vector<char> buffer(length + 1);
  napi_get_value_string_utf8(env, argument, buffer.data(), buffer.size(), &length); work->input.assign(buffer.data(), length);
  napi_value promise, name; napi_create_promise(env, &work->deferred, &promise);
  napi_create_string_utf8(env, "claude-desktop-bridge", NAPI_AUTO_LENGTH, &name);
  napi_create_async_work(env, nullptr, name, Execute, Complete, work, &work->work); napi_queue_async_work(env, work->work);
  return promise;
}
static napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor method = {"run", nullptr, Run, nullptr, nullptr, nullptr, napi_default, nullptr};
  napi_define_properties(env, exports, 1, &method); return exports;
}
NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
