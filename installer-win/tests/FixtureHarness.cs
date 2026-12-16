using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Threading;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Threading;

namespace CortexInstaller
{
    // Exercise our own unshown WPF object and a harmless fixture child script.
    // This does not send input to any desktop application or install W3I.
    internal static class FixtureHarness
    {
        private static object? Field(InstallerWindow window, string name) => typeof(InstallerWindow)
            .GetField(name, BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(window);
        private static void Invoke(InstallerWindow window, string name) => typeof(InstallerWindow)
            .GetMethod(name, BindingFlags.Instance | BindingFlags.NonPublic)!.Invoke(window, null);
        private static void Check(bool condition, string message)
        {
            if (!condition) throw new Exception(message);
        }
        private static Rect Bounds(Grid root, FrameworkElement element) => new(
            element.TranslatePoint(new Point(0, 0), root), element.RenderSize);
        private static void CheckReadyLayout(InstallerWindow window, bool expanded)
        {
            var root = (Grid)window.Content;
            var size = new Size(window.Width, window.Height);
            root.Measure(size);
            root.Arrange(new Rect(new Point(), size));
            root.UpdateLayout();
            var install = Bounds(root, (Button)Field(window, "_action")!);
            var cancel = Bounds(root, (Button)Field(window, "_cancel")!);
            var consent = Bounds(root, (TextBlock)Field(window, "_consent")!);
            Check(install.Width > 0 && cancel.Width > 0 && !install.IntersectsWith(cancel), "Cancel overlaps the Install button.");
            Check(install.Bottom <= window.Height && cancel.Bottom <= window.Height, "Consent buttons are outside the window.");
            Check(consent.Bottom < Math.Min(install.Top, cancel.Top), "Consent text overlaps the buttons.");
            if (expanded)
                Check(consent.Bottom <= Bounds(root, (TextBox)Field(window, "_log")!).Top, "Logs cover the consent text.");
        }
        [STAThread]
        public static int Main(string[] args)
        {
            var marker = args[0];
            var expectRejected = args.Length > 1 && args[1] == "reject";
            var expectFailure = args.Length > 1 && args[1] == "failure";
            try
            {
                if (expectRejected)
                {
                    try { using var unexpected = InstallerPayload.Extract(); }
                    catch (InvalidDataException) { Console.WriteLine("Tampered embedded payload rejected before execution."); return 0; }
                    throw new Exception("A tampered embedded payload was accepted.");
                }
                var app = new Application { ShutdownMode = ShutdownMode.OnExplicitShutdown };
                var window = new InstallerWindow();
                Invoke(window, "PrepareInstall");
                Check(window.Title == "Install W3I", "Incorrect installer product identity.");
                Check(Field(window, "_proc") == null && !File.Exists(marker), "A child ran before consent.");
                Check(Field(window, "_diskLog") == null, "An execution log was created before consent.");
                Check(((Button)Field(window, "_action")!).Content.ToString() == "Install", "Install confirmation is missing.");
                CheckReadyLayout(window, false);
                var readyHeight = window.Height;
                Invoke(window, "ToggleLogs");
                CheckReadyLayout(window, true);
                Invoke(window, "ToggleLogs");
                Check(window.Height == readyHeight, "Hiding logs collapses the approval screen.");
                CheckReadyLayout(window, false);
                using var payload = InstallerPayload.Extract();
                var start = payload.CreateStartInfo();
                Check(start.ArgumentList.Contains("-File") && start.ArgumentList.Contains("RemoteSigned"), "Bundled file/process policy contract is missing.");
                Check(!start.ArgumentList.Contains("Bypass") && !start.ArgumentList.Contains("-Command"), "Remote evaluation or bypass was reintroduced.");
                Check(!start.Environment.ContainsKey("GH_TOKEN") && !start.Environment.ContainsKey("GITHUB_TOKEN"), "Developer credentials leaked into public installer.");
                Check(!start.Environment.ContainsKey("CORTEX_VERSION") && !start.Environment.ContainsKey("CORTEX_LOCAL_DIR"), "Stale release/offline pins leaked into graphical installer.");
                Check(!start.Environment.ContainsKey("CORTEX_IN_APP_UPDATE"), "Graphical install inherited in-app mode and would omit standalone completion evidence.");
                Check(start.Environment["CORTEX_PUBLIC_REPO"] == System.Text.Json.JsonDocument.Parse(
                    File.ReadAllText(Path.Combine(Path.GetDirectoryName(marker)!, "product-profile.json")))
                    .RootElement.GetProperty("release").GetProperty("distributionRepository").GetString(), "Graphical installer inherited another release repository.");
                Check(start.Environment["PSModulePath"]!.StartsWith(Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.System), "WindowsPowerShell", "v1.0", "Modules") + Path.PathSeparator),
                    "Windows PowerShell modules are missing from the child environment.");
                Check(start.Environment["CORTEX_INSTALL_CONFIG"]!.EndsWith(".cortex-ai-sessions-w3i.env"), "Product config is not isolated.");
                // Raise the production handler on an in-memory WPF button.
                ((Button)Field(window, "_action")!).RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
                var deadline = Stopwatch.StartNew();
                while (!(bool)Field(window, "_done")! && deadline.Elapsed < TimeSpan.FromSeconds(20))
                {
                    var frame = new DispatcherFrame();
                    Dispatcher.CurrentDispatcher.BeginInvoke(DispatcherPriority.Background, new Action(() => frame.Continue = false));
                    Dispatcher.PushFrame(frame);
                    Thread.Sleep(10);
                }
                Check((bool)Field(window, "_done")! && File.Exists(marker), "Approved fixture child did not finish.");
                Check(((TextBlock)Field(window, "_title")!).Text == (expectFailure ? "Installation failed" : "W3I installed"), "Fixture child result was misreported.");
                var log = (InstallerLog)Field(window, "_diskLog")!;
                Check(log.FilePath.StartsWith(Path.Combine(Environment.GetFolderPath(
                    Environment.SpecialFolder.LocalApplicationData), "W3I", "Installer", "Logs") + Path.DirectorySeparatorChar),
                    "Installer log crossed the product directory.");
                var savedLog = File.ReadAllText(log.FilePath);
                Check(savedLog.Contains("fixture completed") && savedLog.Contains("fixture stderr detail"),
                    "Persistent log lost child stdout/stderr.");
                Check(savedLog.Contains("Installer exit code: " + (expectFailure ? "1" : "0")),
                    "Persistent log lost the actual exit code.");
                window.Close();
                app.Shutdown();
                Check(File.Exists(log.FilePath), "Closing the installer deleted its diagnostic log.");
                File.Delete(log.FilePath); // Only this fixture's collision-safe new file.
                Console.WriteLine("Native installer fixture passed: consent/layout, product isolation, bundled execution, persistent stdout/stderr and exit-code logs after close.");
                return 0;
            }
            catch (Exception error) { Console.Error.WriteLine(error); return 1; }
        }
    }
}
