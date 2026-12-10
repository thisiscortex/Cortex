#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#import <CoreGraphics/CoreGraphics.h>
#import <ImageIO/ImageIO.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#include <node_api.h>
#include <unistd.h>
#include <chrono>
#include <cmath>
#include <mutex>
#include <set>
#include <string>
#include <vector>

// Pointer context: read-only look at whatever sits under a screen point.
// Never performs AX actions, never synthesizes input, never asks macOS for a
// permission and never writes to disk. Every call runs off the JS thread.
//
// Coordinates are global screen points with a top-left origin, which is what
// Electron's screen.getCursorScreenPoint(), kCGWindowBounds and the AX
// position/size attributes all use on macOS.

static const NSUInteger kValueLimit = 200;
static const int kMaxAncestors = 4;
static const int kMaxSiblings = 8;
static const int kMaxSiblingScan = 60;

// ── input helpers ─────────────────────────────────────────────

static bool Finite(id value, double* out) {
  if (![value isKindOfClass:NSNumber.class]) return false;
  double number = [value doubleValue];
  if (!std::isfinite(number)) return false;
  *out = number;
  return true;
}
static bool PositiveInt(id value, double max, int64_t* out) {
  double number = 0;
  if (!Finite(value, &number) || number < 1 || number > max || std::floor(number) != number) return false;
  *out = static_cast<int64_t>(number);
  return true;
}
static NSDictionary* RectJSON(CGRect rect) {
  return @{ @"x": @(rect.origin.x), @"y": @(rect.origin.y), @"width": @(rect.size.width), @"height": @(rect.size.height) };
}
static NSDictionary* Status(NSString* status) { return @{ @"status": status }; }

// ── accessibility ─────────────────────────────────────────────

// A hung target app answers every AX call with kAXErrorCannotComplete after the
// messaging timeout. The first such answer stops the whole read so one hung app
// costs one timeout, not one per attribute.
struct Budget {
  std::chrono::steady_clock::time_point deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(300);
  bool hung = false;
  bool ok() const { return !hung && std::chrono::steady_clock::now() < deadline; }
};
static id Attribute(AXUIElementRef element, CFStringRef name, Budget& budget) {
  if (!budget.ok()) return nil;
  CFTypeRef value = nullptr;
  AXError error = AXUIElementCopyAttributeValue(element, name, &value);
  if (error == kAXErrorCannotComplete) budget.hung = true;
  if (error != kAXErrorSuccess || !value) return nil;
  return CFBridgingRelease(value);
}
static NSString* Text(id value) {
  if ([value isKindOfClass:NSString.class]) return value;
  if ([value isKindOfClass:NSAttributedString.class]) return [value string];
  if ([value isKindOfClass:NSURL.class]) return [value absoluteString];
  if ([value isKindOfClass:NSNumber.class]) return [value stringValue];
  return @"";
}
static NSString* Clip(NSString* text) {
  NSString* trimmed = [text stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
  if (trimmed.length <= kValueLimit) return trimmed;
  NSRange range = [trimmed rangeOfComposedCharacterSequencesForRange:NSMakeRange(0, kValueLimit)];
  return [[trimmed substringWithRange:range] stringByAppendingString:@"…"];
}
static NSArray* Children(AXUIElementRef element, Budget& budget) {
  id value = Attribute(element, kAXChildrenAttribute, budget);
  return [value isKindOfClass:NSArray.class] ? value : @[];
}
static bool Secure(NSString* role, NSString* subrole) {
  return [role isEqualToString:@"AXSecureTextField"] || [subrole isEqualToString:@"AXSecureTextField"];
}
static CGRect Frame(AXUIElementRef element, Budget& budget) {
  CGPoint origin = CGPointZero; CGSize size = CGSizeZero;
  id position = Attribute(element, kAXPositionAttribute, budget);
  id extent = Attribute(element, kAXSizeAttribute, budget);
  if (position && CFGetTypeID((__bridge CFTypeRef)position) == AXValueGetTypeID())
    AXValueGetValue((__bridge AXValueRef)position, (AXValueType)kAXValueCGPointType, &origin);
  if (extent && CFGetTypeID((__bridge CFTypeRef)extent) == AXValueGetTypeID())
    AXValueGetValue((__bridge AXValueRef)extent, (AXValueType)kAXValueCGSizeType, &size);
  return CGRectMake(origin.x, origin.y, size.width, size.height);
}
// React buttons and tabs usually carry their label on an AXStaticText child, not
// on themselves. Look a few levels down for it so the node has readable text.
static void CollectText(AXUIElementRef element, Budget& budget, int depth, int& scanned, NSMutableArray* out) {
  if (depth > 3 || scanned > 20 || out.count >= 3 || !budget.ok()) return;
  for (id child in Children(element, budget)) {
    if (++scanned > 20 || out.count >= 3) return;
    AXUIElementRef node = (__bridge AXUIElementRef)child;
    NSString* role = Text(Attribute(node, kAXRoleAttribute, budget));
    NSString* subrole = Text(Attribute(node, kAXSubroleAttribute, budget));
    if (Secure(role, subrole)) continue;
    if ([role isEqualToString:@"AXStaticText"]) {
      NSString* text = Clip(Text(Attribute(node, kAXValueAttribute, budget)));
      if (text.length) [out addObject:text];
    } else {
      CollectText(node, budget, depth + 1, scanned, out);
    }
  }
}
static NSMutableDictionary* Node(AXUIElementRef element, Budget& budget, bool descend) {
  NSString* role = Text(Attribute(element, kAXRoleAttribute, budget));
  NSString* subrole = Text(Attribute(element, kAXSubroleAttribute, budget));
  NSMutableDictionary* node = [@{ @"role": role, @"frame": RectJSON(Frame(element, budget)) } mutableCopy];
  if (subrole.length) node[@"subrole"] = subrole;
  NSString* title = Clip(Text(Attribute(element, kAXTitleAttribute, budget)));
  NSString* description = Clip(Text(Attribute(element, kAXDescriptionAttribute, budget)));
  if (title.length) node[@"title"] = title;
  if (description.length) node[@"description"] = description;
  if (Secure(role, subrole)) {
    // Never read the value of a password field, not even to measure it.
    node[@"value"] = @"[redacted]";
    node[@"redacted"] = @YES;
    return node;
  }
  NSString* value = Clip(Text(Attribute(element, kAXValueAttribute, budget)));
  if (value.length) node[@"value"] = value;
  if (descend && !title.length && !description.length && !value.length) {
    NSMutableArray* texts = [NSMutableArray array];
    int scanned = 0;
    CollectText(element, budget, 0, scanned, texts);
    if (texts.count) node[@"text"] = Clip([texts componentsJoinedByString:@" "]);
  }
  return node;
}
static bool HasText(NSDictionary* node) {
  return node[@"title"] || node[@"description"] || node[@"value"] || node[@"text"];
}

// Chromium only builds its web accessibility tree once an assistive client asks
// for it. Electron listens to AXManualAccessibility; Chrome-family browsers to
// AXEnhancedUserInterface. Each process is switched on once, keyed by pid plus
// launch time so a reused pid is treated as a new process.
static std::mutex gEnabledMutex;
static std::set<std::string> gEnabled;
static const std::vector<std::string> kChromiumBrowsers = {
  "com.google.Chrome", "org.chromium.Chromium", "com.brave.Browser", "com.microsoft.edgemac", "com.vivaldi.Vivaldi", "company.thebrowser.Browser",
};
static bool EnableWebAccessibility(NSRunningApplication* app, AXUIElementRef application) {
  std::string key = std::to_string(app.processIdentifier) + ":" + std::to_string(app.launchDate.timeIntervalSince1970);
  {
    std::lock_guard<std::mutex> lock(gEnabledMutex);
    if (gEnabled.count(key)) return false;
    gEnabled.insert(key);
  }
  AXUIElementSetAttributeValue(application, CFSTR("AXManualAccessibility"), kCFBooleanTrue);
  std::string bundle = app.bundleIdentifier ? app.bundleIdentifier.UTF8String : "";
  for (const auto& prefix : kChromiumBrowsers) {
    if (bundle.rfind(prefix, 0) == 0) {
      AXUIElementSetAttributeValue(application, CFSTR("AXEnhancedUserInterface"), kCFBooleanTrue);
      break;
    }
  }
  return true;
}

static NSDictionary* ElementAt(NSDictionary* input) {
  double x = 0, y = 0; int64_t pid = 0;
  if (!Finite(input[@"x"], &x) || !Finite(input[@"y"], &y) || !PositiveInt(input[@"pid"], INT32_MAX, &pid)) return Status(@"invalid_request");
  // AX calls aimed at this very process are not sent as messages: AppKit runs
  // them in-process on the calling thread. This runs on a libuv worker, where
  // Electron's accessibility handlers touch V8 and crash (SIGSEGV). Never.
  if ((pid_t)pid == getpid()) return Status(@"self_process");
  if (!AXIsProcessTrusted()) return Status(@"accessibility_required");
  NSRunningApplication* app = [NSRunningApplication runningApplicationWithProcessIdentifier:(pid_t)pid];
  if (!app) return Status(@"app_gone");
  AXUIElementRef application = AXUIElementCreateApplication((pid_t)pid);
  if (!application) return Status(@"app_gone");
  AXUIElementSetMessagingTimeout(application, 0.15);
  bool warming = EnableWebAccessibility(app, application);
  AXUIElementRef hit = nullptr;
  AXError error = AXUIElementCopyElementAtPosition(application, (float)x, (float)y, &hit);
  if (error == kAXErrorCannotComplete) { CFRelease(application); return Status(@"timeout"); }
  pid_t owner = 0;
  if (error != kAXErrorSuccess || !hit || AXUIElementGetPid(hit, &owner) != kAXErrorSuccess || owner != (pid_t)pid) {
    if (hit) CFRelease(hit);
    CFRelease(application);
    return @{ @"status": @"ok", @"element": NSNull.null, @"axWarming": @(warming) };
  }
  Budget budget;
  NSMutableDictionary* element = Node(hit, budget, true);
  NSMutableArray* ancestors = [NSMutableArray array];
  NSMutableArray* siblings = [NSMutableArray array];
  id parent = Attribute(hit, kAXParentAttribute, budget);
  if (parent) {
    int scanned = 0;
    for (id child in Children((__bridge AXUIElementRef)parent, budget)) {
      if (++scanned > kMaxSiblingScan || siblings.count >= kMaxSiblings || !budget.ok()) break;
      if (CFEqual((__bridge CFTypeRef)child, hit)) continue;
      NSDictionary* node = Node((__bridge AXUIElementRef)child, budget, true);
      if (HasText(node)) [siblings addObject:node];
    }
  }
  for (id current = parent; current && ancestors.count < kMaxAncestors && budget.ok();) {
    NSDictionary* node = Node((__bridge AXUIElementRef)current, budget, false);
    if ([node[@"role"] isEqualToString:@"AXApplication"]) break;
    [ancestors addObject:node];
    current = Attribute((__bridge AXUIElementRef)current, kAXParentAttribute, budget);
  }
  element[@"ancestors"] = ancestors;
  element[@"siblings"] = siblings;
  CFRelease(hit);
  CFRelease(application);
  return @{ @"status": @"ok", @"element": element, @"axWarming": @(warming),
            @"complete": @(!budget.hung && budget.ok()) };
}

// ── windows ───────────────────────────────────────────────────

static NSDictionary* WindowJSON(NSDictionary* info) {
  CGRect bounds = CGRectZero;
  CGRectMakeWithDictionaryRepresentation((__bridge CFDictionaryRef)info[(__bridge NSString*)kCGWindowBounds], &bounds);
  return @{
    @"windowId": info[(__bridge NSString*)kCGWindowNumber] ?: @0,
    @"pid": info[(__bridge NSString*)kCGWindowOwnerPID] ?: @0,
    @"ownerName": Text(info[(__bridge NSString*)kCGWindowOwnerName]),
    // Empty without Screen Recording permission; that is expected.
    @"title": Text(info[(__bridge NSString*)kCGWindowName]),
    @"layer": info[(__bridge NSString*)kCGWindowLayer] ?: @0,
    @"onScreen": @([info[(__bridge NSString*)kCGWindowIsOnscreen] boolValue]),
    @"bounds": RectJSON(bounds),
  };
}
// Normal (0), floating (3) and modal panel (8) levels: documents, palettes and
// dialogs a user can point at. Menus, the Dock, the menu bar and screen savers
// sit higher. The host excludes its own overlays by window id.
static bool PointableLayer(NSDictionary* info) {
  int layer = [info[(__bridge NSString*)kCGWindowLayer] intValue];
  return layer >= 0 && layer <= 8;
}
static NSArray* WindowList(CGWindowListOption option, CGWindowID relativeTo) {
  CFArrayRef list = CGWindowListCopyWindowInfo(option, relativeTo);
  return list ? CFBridgingRelease(list) : @[];
}
static NSDictionary* WindowAt(NSDictionary* input) {
  double x = 0, y = 0;
  if (!Finite(input[@"x"], &x) || !Finite(input[@"y"], &y)) return Status(@"invalid_request");
  NSMutableSet* excluded = [NSMutableSet set];
  id exclude = input[@"excludeWindowIds"];
  if (exclude && ![exclude isKindOfClass:NSArray.class]) return Status(@"invalid_request");
  if ([exclude count] > 64) return Status(@"invalid_request");
  for (id value in exclude) {
    int64_t id_ = 0;
    if (!PositiveInt(value, UINT32_MAX, &id_)) return Status(@"invalid_request");
    [excluded addObject:@(id_)];
  }
  CGPoint point = CGPointMake(x, y);
  // Front-to-back order; the first pointable window containing the point wins.
  for (NSDictionary* info in WindowList(kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements, kCGNullWindowID)) {
    if (!PointableLayer(info)) continue;
    if ([info[(__bridge NSString*)kCGWindowAlpha] doubleValue] <= 0.01) continue;
    if ([excluded containsObject:info[(__bridge NSString*)kCGWindowNumber]]) continue;
    CGRect bounds = CGRectZero;
    if (!CGRectMakeWithDictionaryRepresentation((__bridge CFDictionaryRef)info[(__bridge NSString*)kCGWindowBounds], &bounds)) continue;
    if (CGRectContainsPoint(bounds, point)) return @{ @"status": @"ok", @"window": WindowJSON(info) };
  }
  return @{ @"status": @"ok", @"window": NSNull.null };
}
static NSDictionary* Windows(NSDictionary* input) {
  int64_t windowId = 0, pid = 0;
  NSMutableArray* windows = [NSMutableArray array];
  if (input[@"windowId"]) {
    if (!PositiveInt(input[@"windowId"], UINT32_MAX, &windowId)) return Status(@"invalid_request");
    for (NSDictionary* info in WindowList(kCGWindowListOptionIncludingWindow, (CGWindowID)windowId)) {
      if ([info[(__bridge NSString*)kCGWindowNumber] longLongValue] == windowId) [windows addObject:WindowJSON(info)];
    }
  } else if (input[@"pid"]) {
    if (!PositiveInt(input[@"pid"], INT32_MAX, &pid)) return Status(@"invalid_request");
    for (NSDictionary* info in WindowList(kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements, kCGNullWindowID)) {
      if ([info[(__bridge NSString*)kCGWindowOwnerPID] longLongValue] == pid && PointableLayer(info))
        [windows addObject:WindowJSON(info)];
    }
  } else {
    return Status(@"invalid_request");
  }
  return @{ @"status": @"ok", @"windows": windows };
}
static NSDictionary* AppInfo(NSDictionary* input) {
  int64_t pid = 0;
  if (!PositiveInt(input[@"pid"], INT32_MAX, &pid)) return Status(@"invalid_request");
  NSRunningApplication* app = [NSRunningApplication runningApplicationWithProcessIdentifier:(pid_t)pid];
  if (!app) return Status(@"app_gone");
  return @{
    @"status": @"ok",
    @"pid": @(pid),
    @"name": app.localizedName ?: @"",
    @"bundleId": app.bundleIdentifier ?: @"",
    @"executable": app.executableURL.path ?: @"",
    @"bundlePath": app.bundleURL.path ?: @"",
    @"launchedAt": @(app.launchDate.timeIntervalSince1970 * 1000.0),
  };
}

// ── capture ───────────────────────────────────────────────────

static NSString* PNGBase64(CGImageRef image) {
  NSMutableData* data = [NSMutableData data];
  CGImageDestinationRef destination = CGImageDestinationCreateWithData((__bridge CFMutableDataRef)data, CFSTR("public.png"), 1, nullptr);
  if (!destination) return nil;
  CGImageDestinationAddImage(destination, image, nullptr);
  bool ok = CGImageDestinationFinalize(destination);
  CFRelease(destination);
  return ok ? [data base64EncodedStringWithOptions:0] : nil;
}
// Screenshots never include the cursor, so the point is drawn as a crosshair.
// (px, py) are pixel coordinates with a top-left origin in the output image.
static CGImageRef Render(CGImageRef source, CGRect sourceRect, size_t width, size_t height, double px, double py, double unit) {
  CGColorSpaceRef space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
  CGContextRef context = CGBitmapContextCreate(nullptr, width, height, 8, 0, space, kCGImageAlphaPremultipliedLast);
  CGColorSpaceRelease(space);
  if (!context) return nullptr;
  CGImageRef cropped = CGImageCreateWithImageInRect(source, sourceRect);
  if (cropped) {
    CGContextSetInterpolationQuality(context, kCGInterpolationHigh);
    CGContextDrawImage(context, CGRectMake(0, 0, width, height), cropped);
    CGImageRelease(cropped);
  }
  double cx = px, cy = (double)height - py;  // bitmap contexts have a bottom-left origin
  // A thin ring with ticks outside it: the inside stays clear so the text the
  // user pointed at remains readable in the image.
  double radius = 15 * unit, inner = radius + 2 * unit, outer = radius + 12 * unit;
  for (int pass = 0; pass < 2; pass++) {
    if (pass == 0) { CGContextSetRGBStrokeColor(context, 1, 1, 1, 0.9); CGContextSetLineWidth(context, 3.5 * unit); }
    else { CGContextSetRGBStrokeColor(context, 0.92, 0.12, 0.16, 1); CGContextSetLineWidth(context, 1.5 * unit); }
    CGContextStrokeEllipseInRect(context, CGRectMake(cx - radius, cy - radius, radius * 2, radius * 2));
    CGContextMoveToPoint(context, cx - outer, cy); CGContextAddLineToPoint(context, cx - inner, cy);
    CGContextMoveToPoint(context, cx + inner, cy); CGContextAddLineToPoint(context, cx + outer, cy);
    CGContextMoveToPoint(context, cx, cy - outer); CGContextAddLineToPoint(context, cx, cy - inner);
    CGContextMoveToPoint(context, cx, cy + inner); CGContextAddLineToPoint(context, cx, cy + outer);
    CGContextStrokePath(context);
  }
  // A one-pixel dot marks the exact point without hiding a glyph.
  CGContextSetRGBFillColor(context, 0.92, 0.12, 0.16, 1);
  CGContextFillEllipseInRect(context, CGRectMake(cx - 1.25 * unit, cy - 1.25 * unit, 2.5 * unit, 2.5 * unit));
  CGImageRef image = CGBitmapContextCreateImage(context);
  CGContextRelease(context);
  return image;
}
static double Clamp(double value, double low, double high) { return value < low ? low : value > high ? high : value; }

static NSDictionary* Capture(NSDictionary* input) {
  int64_t windowId = 0; double x = 0, y = 0;
  if (!PositiveInt(input[@"windowId"], UINT32_MAX, &windowId) || !Finite(input[@"x"], &x) || !Finite(input[@"y"], &y)) return Status(@"invalid_request");
  double cropWidth = 600, cropHeight = 400, maxEdge = 1280;
  if (input[@"cropWidth"] && (!Finite(input[@"cropWidth"], &cropWidth) || cropWidth < 100 || cropWidth > 1600)) return Status(@"invalid_request");
  if (input[@"cropHeight"] && (!Finite(input[@"cropHeight"], &cropHeight) || cropHeight < 100 || cropHeight > 1200)) return Status(@"invalid_request");
  if (input[@"maxEdge"] && (!Finite(input[@"maxEdge"], &maxEdge) || maxEdge < 256 || maxEdge > 2048)) return Status(@"invalid_request");
  bool includeWindow = ![input[@"includeWindow"] isEqual:@NO];
  if (@available(macOS 14.0, *)) {
    if (!CGPreflightScreenCaptureAccess()) return Status(@"screen_recording_required");
    NSArray* info = WindowList(kCGWindowListOptionIncludingWindow, (CGWindowID)windowId);
    CGRect bounds = CGRectZero;
    if (!info.count || !CGRectMakeWithDictionaryRepresentation((__bridge CFDictionaryRef)info.firstObject[(__bridge NSString*)kCGWindowBounds], &bounds)
        || bounds.size.width < 1 || bounds.size.height < 1) return Status(@"window_gone");

    dispatch_semaphore_t found = dispatch_semaphore_create(0);
    __block SCWindow* target = nil;
    __block NSError* contentError = nil;
    [SCShareableContent getShareableContentExcludingDesktopWindows:YES onScreenWindowsOnly:NO completionHandler:^(SCShareableContent* content, NSError* error) {
      contentError = error;
      for (SCWindow* window in content.windows) {
        if (window.windowID == (CGWindowID)windowId) { target = window; break; }
      }
      dispatch_semaphore_signal(found);
    }];
    if (dispatch_semaphore_wait(found, dispatch_time(DISPATCH_TIME_NOW, 3 * NSEC_PER_SEC))) return Status(@"timeout");
    if (contentError) return Status(contentError.code == SCStreamErrorUserDeclined ? @"screen_recording_required" : @"capture_failed");
    if (!target) return Status(@"window_gone");

    SCContentFilter* filter = [[SCContentFilter alloc] initWithDesktopIndependentWindow:target];
    SCStreamConfiguration* config = [[SCStreamConfiguration alloc] init];
    double pixelScale = filter.pointPixelScale > 0 ? filter.pointPixelScale : 1;
    config.width = (size_t)std::lround(bounds.size.width * pixelScale);
    config.height = (size_t)std::lround(bounds.size.height * pixelScale);
    config.showsCursor = NO;
    config.ignoreShadowsSingleWindow = YES;
    dispatch_semaphore_t captured = dispatch_semaphore_create(0);
    __block CGImageRef image = nullptr;
    [SCScreenshotManager captureImageWithFilter:filter configuration:config completionHandler:^(CGImageRef result, NSError*) {
      if (result) image = CGImageRetain(result);
      dispatch_semaphore_signal(captured);
    }];
    if (dispatch_semaphore_wait(captured, dispatch_time(DISPATCH_TIME_NOW, 3 * NSEC_PER_SEC))) return Status(@"timeout");
    if (!image) return Status(@"capture_failed");

    // Scale from the image actually returned, never an assumed 2x.
    double sx = CGImageGetWidth(image) / bounds.size.width, sy = CGImageGetHeight(image) / bounds.size.height;
    bool inside = CGRectContainsPoint(bounds, CGPointMake(x, y));
    double localX = Clamp(x - bounds.origin.x, 0, bounds.size.width), localY = Clamp(y - bounds.origin.y, 0, bounds.size.height);

    double cw = std::min(cropWidth, bounds.size.width), ch = std::min(cropHeight, bounds.size.height);
    double left = Clamp(localX - cw / 2, 0, bounds.size.width - cw), top = Clamp(localY - ch / 2, 0, bounds.size.height - ch);
    CGRect cropPixels = CGRectIntegral(CGRectMake(left * sx, top * sy, cw * sx, ch * sy));
    double cropPointX = localX * sx - cropPixels.origin.x, cropPointY = localY * sy - cropPixels.origin.y;
    CGImageRef crop = Render(image, cropPixels, (size_t)cropPixels.size.width, (size_t)cropPixels.size.height, cropPointX, cropPointY, sx);
    NSString* cropPng = crop ? PNGBase64(crop) : nil;
    if (crop) CGImageRelease(crop);

    NSDictionary* windowImage = (id)NSNull.null;
    if (includeWindow) {
      double fullWidth = CGImageGetWidth(image), fullHeight = CGImageGetHeight(image);
      double factor = std::min(1.0, maxEdge / std::max(fullWidth, fullHeight));
      size_t width = (size_t)std::max(1L, std::lround(fullWidth * factor)), height = (size_t)std::max(1L, std::lround(fullHeight * factor));
      double wx = localX * sx * factor, wy = localY * sy * factor;
      CGImageRef thumb = Render(image, CGRectMake(0, 0, fullWidth, fullHeight), width, height, wx, wy, std::max(1.0, sx * factor));
      NSString* png = thumb ? PNGBase64(thumb) : nil;
      if (thumb) CGImageRelease(thumb);
      if (png) windowImage = @{ @"png": png, @"width": @(width), @"height": @(height), @"point": @{ @"x": @(wx), @"y": @(wy) } };
    }
    CGImageRelease(image);
    if (!cropPng) return Status(@"capture_failed");
    return @{
      @"status": @"ok",
      @"windowId": @(windowId),
      @"bounds": RectJSON(bounds),
      @"scale": @(sx),
      @"pointInside": @(inside),
      @"crop": @{ @"png": cropPng, @"width": @(cropPixels.size.width), @"height": @(cropPixels.size.height),
                  @"rect": RectJSON(CGRectMake(bounds.origin.x + cropPixels.origin.x / sx, bounds.origin.y + cropPixels.origin.y / sy,
                                               cropPixels.size.width / sx, cropPixels.size.height / sy)),
                  @"point": @{ @"x": @(cropPointX), @"y": @(cropPointY) } },
      @"window": windowImage,
    };
  }
  return Status(@"capture_unavailable");
}

static NSDictionary* Permissions() {
  bool captureSupported = false;
  if (@available(macOS 14.0, *)) captureSupported = true;
  // Preflight only: neither call shows a prompt or opens System Settings.
  return @{ @"status": @"ok", @"accessibility": @((bool)AXIsProcessTrusted()),
            @"screenRecording": @((bool)CGPreflightScreenCaptureAccess()), @"captureSupported": @(captureSupported) };
}

static NSDictionary* Dispatch(NSDictionary* input) {
  NSString* op = Text(input[@"op"]);
  if ([op isEqualToString:@"permissions"]) return Permissions();
  if ([op isEqualToString:@"windowAt"]) return WindowAt(input);
  if ([op isEqualToString:@"windows"]) return Windows(input);
  if ([op isEqualToString:@"elementAt"]) return ElementAt(input);
  if ([op isEqualToString:@"appInfo"]) return AppInfo(input);
  if ([op isEqualToString:@"capture"]) return Capture(input);
  return Status(@"invalid_request");
}

// ── Node-API ──────────────────────────────────────────────────

struct Work { napi_async_work work; napi_deferred deferred; std::string input; std::string output; };
static const char* kNativeUnavailable = "{\"status\":\"native_unavailable\"}";
static void Execute(napi_env, void* raw) {
  Work* work = static_cast<Work*>(raw);
  @autoreleasepool {
    @try {
      NSData* data = [NSData dataWithBytes:work->input.data() length:work->input.size()];
      id input = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
      NSDictionary* result = [input isKindOfClass:NSDictionary.class] ? Dispatch(input) : Status(@"invalid_request");
      NSData* output = [NSJSONSerialization dataWithJSONObject:result options:0 error:nil];
      if (output) work->output.assign(static_cast<const char*>(output.bytes), output.length);
      else work->output = kNativeUnavailable;
    } @catch (NSException*) { work->output = kNativeUnavailable; }
  }
}
static void Complete(napi_env env, napi_status status, void* raw) {
  Work* work = static_cast<Work*>(raw);
  napi_value value;
  const std::string output = status == napi_ok ? work->output : kNativeUnavailable;
  napi_create_string_utf8(env, output.c_str(), output.size(), &value);
  napi_resolve_deferred(env, work->deferred, value);
  napi_delete_async_work(env, work->work);
  delete work;
}
static napi_value Run(napi_env env, napi_callback_info info) {
  size_t argc = 1, length = 0; napi_value argument;
  napi_get_cb_info(env, info, &argc, &argument, nullptr, nullptr);
  if (argc != 1 || napi_get_value_string_utf8(env, argument, nullptr, 0, &length) != napi_ok || length > 4096) {
    napi_throw_type_error(env, nullptr, "Expected bounded JSON input"); return nullptr;
  }
  auto* work = new Work{}; std::vector<char> buffer(length + 1);
  napi_get_value_string_utf8(env, argument, buffer.data(), buffer.size(), &length); work->input.assign(buffer.data(), length);
  napi_value promise, name; napi_create_promise(env, &work->deferred, &promise);
  napi_create_string_utf8(env, "pointer-context", NAPI_AUTO_LENGTH, &name);
  napi_create_async_work(env, nullptr, name, Execute, Complete, work, &work->work); napi_queue_async_work(env, work->work);
  return promise;
}
static napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor method = {"run", nullptr, Run, nullptr, nullptr, nullptr, napi_default, nullptr};
  napi_define_properties(env, exports, 1, &method); return exports;
}
NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
