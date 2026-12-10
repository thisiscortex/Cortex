// Cortex AI — branded graphical installer front-end (Windows).
//
// Windows counterpart of installer/CortexInstaller.swift. Shows a dark,
// Cortex-branded window (logo + emerald gradient progress bar) while running the
// bundled, checksum-verified install.ps1 through PowerShell after consent.
// Progress advances one notch per "▶"
// phase marker the installer prints. Built by build-installer.ps1 (dotnet
// publish, self-contained single-file). Code-only WPF — no XAML.

using System;
using System.Diagnostics;
using System.ComponentModel;
using System.Text;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Imaging;
using System.Windows.Threading;

namespace CortexInstaller
{
    internal static class Brand
    {
        public static SolidColorBrush Rgb(byte r, byte g, byte b) =>
            new SolidColorBrush(Color.FromRgb(r, g, b));

        public static readonly Brush Bg      = Rgb(0x0D, 0x0F, 0x0E); // near-black window
        public static readonly Brush Track   = Rgb(0x20, 0x26, 0x23); // progress track
        public static readonly Brush LogBg   = Rgb(0x08, 0x0A, 0x09);
        public static readonly Brush Text    = Brushes.White;
        public static readonly Brush SubText = Rgb(0x8A, 0x93, 0x8E);
        public static readonly Brush LogText = Rgb(0xC8, 0xD0, 0xCC);
        public static readonly Brush Green   = Rgb(0x34, 0xE8, 0x9B);
        public static readonly Brush Red     = Rgb(0xF0, 0x6A, 0x6A);

        public static readonly Color Green1 = Color.FromRgb(0x1F, 0xB8, 0x76);
        public static readonly Color Green2 = Color.FromRgb(0x34, 0xE8, 0x9B);
        public static readonly Color Green3 = Color.FromRgb(0x5C, 0xF0, 0xB0);
    }

    public class InstallerWindow : Window
    {
        private InstallerPayload? _payload;
        private InstallerLog? _diskLog;
        private string _productName = "Application";
        private bool _started;

        // Must stay in lock-step with the "▶ <phase>" markers install.ps1 prints.
        private static readonly string[] Phases =
        {
            "Preflight", "Locating release", "Installing Cortex",
            "Provisioning data dir", "Bun", "Dependencies", "Claude CLI",
            "Codex CLI", "Computer-control MCP server", "Google Chrome",
            "Other prerequisites"
        };

        private const double W = 520, ReadyH = 420, CollapsedH = 300, ExpandedH = 520;

        private readonly TextBlock _title  = new() { Text = "Preparing installer" };
        private readonly TextBlock _phase  = new() { Text = "Preparing…" };
        private readonly TextBlock _pct    = new() { Text = "0%" };
        private readonly Border    _barFill = new();
        private readonly Border    _barTrack = new();
        private readonly Button    _action = new() { Content = "Install" };
        private readonly Button    _cancel = new() { Content = "Cancel" };
        private readonly TextBlock _consent = new();
        private readonly Button    _disclosure = new();
        private readonly Button    _copy   = new() { Content = "Copy", Visibility = Visibility.Collapsed };
        private readonly TextBox   _log    = new();

        private readonly StringBuilder _fullLog = new();
        private int _phaseIndex;
        private double _fraction;             // current logical progress (0…1)
        private DispatcherTimer? _creep;      // eases the bar forward within a phase
        // A ▶ marker only means a phase has *started*; the installer keeps working
        // after the last one. Running progress is capped below 1.0 so the bar never
        // shows 100% until Finish() (process exit) fills it.
        private const double RunningCap = 0.96;
        private bool _done, _expanded;
        private Process? _proc;

        public InstallerWindow()
        {
            Title = "Install application";
            Width = W;
            Height = CollapsedH;
            Background = Brand.Bg;
            WindowStartupLocation = WindowStartupLocation.CenterScreen;
            ResizeMode = ResizeMode.NoResize;
            WindowStyle = WindowStyle.None;          // frameless, branded chrome
            AllowsTransparency = false;

            BuildUi();
            MouseLeftButtonDown += (_, __) => { try { DragMove(); } catch { } };
            Loaded += (_, __) => PrepareInstall();
            Closing += (_, __) =>
            {
                try { if (_proc != null && !_proc.HasExited) _proc.Kill(true); } catch { }
                _payload?.Dispose();
                _diskLog?.Dispose();
            };
        }

        private void BuildUi()
        {
            var root = new Grid { Background = Brand.Bg };

            // Logo (embedded as a WPF Resource; pack URI works in single-file too).
            var logo = new Image { Width = 84, Height = 84, Stretch = Stretch.Uniform,
                HorizontalAlignment = HorizontalAlignment.Center,
                VerticalAlignment = VerticalAlignment.Top, Margin = new Thickness(0, 30, 0, 0) };
            try
            {
                logo.Source = new BitmapImage(
                    new Uri("pack://application:,,,/cortex_logo.png", UriKind.Absolute));
            }
            catch { /* missing logo is non-fatal */ }
            root.Children.Add(logo);

            Style(_title, 19, FontWeights.SemiBold, Brand.Text, 126);
            Style(_phase, 13, FontWeights.Normal,   Brand.SubText, 156);
            root.Children.Add(_title);
            root.Children.Add(_phase);

            _consent.FontSize = 12;
            _consent.Foreground = Brand.SubText;
            _consent.TextWrapping = TextWrapping.Wrap;
            _consent.Margin = new Thickness(40, 185, 40, 55);
            _consent.VerticalAlignment = VerticalAlignment.Top;
            root.Children.Add(_consent);

            // Progress bar: a rounded track with a gradient fill whose width animates.
            _barTrack.Background = Brand.Track;
            _barTrack.CornerRadius = new CornerRadius(5);
            _barTrack.Height = 10;
            _barTrack.Width = W - 80;
            _barTrack.HorizontalAlignment = HorizontalAlignment.Center;
            _barTrack.VerticalAlignment = VerticalAlignment.Top;
            _barTrack.Margin = new Thickness(0, 196, 0, 0);

            _barFill.CornerRadius = new CornerRadius(5);
            _barFill.Height = 10;
            _barFill.Width = 0;
            _barFill.HorizontalAlignment = HorizontalAlignment.Left;
            _barFill.Background = new LinearGradientBrush(
                new GradientStopCollection
                {
                    new GradientStop(Brand.Green1, 0.0),
                    new GradientStop(Brand.Green2, 0.5),
                    new GradientStop(Brand.Green3, 1.0)
                },
                new Point(0, 0.5), new Point(1, 0.5));
            _barTrack.Child = _barFill;
            root.Children.Add(_barTrack);

            Style(_pct, 12, FontWeights.Medium, Brand.SubText, 214);
            root.Children.Add(_pct);

            // Collapsible log panel.
            _log.IsReadOnly = true;
            _log.Background = Brand.LogBg;
            _log.Foreground = Brand.LogText;
            _log.BorderThickness = new Thickness(0);
            _log.FontFamily = new FontFamily("Consolas, Cascadia Mono, monospace");
            _log.FontSize = 11;
            _log.TextWrapping = TextWrapping.NoWrap;
            _log.VerticalScrollBarVisibility = ScrollBarVisibility.Auto;
            _log.HorizontalScrollBarVisibility = ScrollBarVisibility.Auto;
            _log.Padding = new Thickness(8);      // TextBox handles its own scrolling
            _log.Margin = new Thickness(40, 250, 40, 60);
            _log.Visibility = Visibility.Collapsed;
            _log.VerticalAlignment = VerticalAlignment.Stretch;
            _log.HorizontalAlignment = HorizontalAlignment.Stretch;
            root.Children.Add(_log);

            // Disclosure toggle + Copy.
            StyleLinkButton(_disclosure, "▸ Show logs");
            _disclosure.HorizontalAlignment = HorizontalAlignment.Left;
            _disclosure.VerticalAlignment = VerticalAlignment.Bottom;
            _disclosure.Margin = new Thickness(36, 0, 0, 20);
            _disclosure.Click += (_, __) => ToggleLogs();
            root.Children.Add(_disclosure);

            _copy.HorizontalAlignment = HorizontalAlignment.Left;
            _copy.VerticalAlignment = VerticalAlignment.Bottom;
            _copy.Margin = new Thickness(150, 0, 0, 18);
            _copy.Width = 76; _copy.Height = 28;
            StyleButton(_copy);
            _copy.Click += (_, __) => CopyLogs();
            root.Children.Add(_copy);

            _action.HorizontalAlignment = HorizontalAlignment.Right;
            _action.VerticalAlignment = VerticalAlignment.Bottom;
            _action.Margin = new Thickness(0, 0, 30, 18);
            _action.Width = 100; _action.Height = 32;
            StyleButton(_action);
            _action.Click += (_, __) => ActionPressed();
            root.Children.Add(_action);

            _cancel.HorizontalAlignment = HorizontalAlignment.Right;
            _cancel.VerticalAlignment = VerticalAlignment.Bottom;
            // Both buttons are right-aligned, so reserve Install's width and
            // a gap in the right margin rather than the left margin.
            _cancel.Margin = new Thickness(0, 0, 142, 18);
            _cancel.Width = 80; _cancel.Height = 32;
            StyleButton(_cancel);
            _cancel.Click += (_, __) => Application.Current.Shutdown();
            root.Children.Add(_cancel);
            _barTrack.Visibility = _pct.Visibility = Visibility.Collapsed;

            Content = root;
        }

        private static void Style(TextBlock t, double size, FontWeight weight, Brush color, double topMargin)
        {
            t.FontSize = size;
            t.FontWeight = weight;
            t.Foreground = color;
            t.TextAlignment = TextAlignment.Center;
            t.HorizontalAlignment = HorizontalAlignment.Center;
            t.VerticalAlignment = VerticalAlignment.Top;
            t.Margin = new Thickness(0, topMargin, 0, 0);
            t.Width = W - 40;
        }

        private static void StyleButton(Button b)
        {
            b.Background = Brand.Track;
            b.Foreground = Brand.Text;
            b.BorderThickness = new Thickness(0);
            b.FontSize = 13;
            b.Cursor = System.Windows.Input.Cursors.Hand;
        }

        private void StyleLinkButton(Button b, string text)
        {
            b.Content = text;
            b.Background = Brushes.Transparent;
            b.Foreground = Brand.SubText;
            b.BorderThickness = new Thickness(0);
            b.FontSize = 12;
            b.Cursor = System.Windows.Input.Cursors.Hand;
            b.Padding = new Thickness(4, 2, 4, 2);
        }

        private void ToggleLogs()
        {
            _expanded = !_expanded;
            _log.Visibility = _expanded ? Visibility.Visible : Visibility.Collapsed;
            _copy.Visibility = _expanded ? Visibility.Visible : Visibility.Collapsed;
            _disclosure.Content = _expanded ? "▾ Hide logs" : "▸ Show logs";
            var ready = !_started && !_done;
            _log.Margin = new Thickness(40, ready ? 330 : 250, 40, 60);
            Height = _expanded ? ExpandedH : ready ? ReadyH : CollapsedH;
            if (_expanded) ScrollLogToEnd();
        }

        private void CopyLogs()
        {
            try { Clipboard.SetText(_fullLog.ToString()); } catch { }
            _copy.Content = "Copied";
            var t = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1.2) };
            t.Tick += (_, __) => { _copy.Content = "Copy"; t.Stop(); };
            t.Start();
        }

        private void ScrollLogToEnd()
        {
            _log.CaretIndex = _log.Text.Length;
            _log.ScrollToEnd();
        }

        // ---- Install ----
        private void PrepareInstall()
        {
            try
            {
                _payload = InstallerPayload.Extract();
                _productName = _payload.ProductName;
                Title = "Install " + _productName;
                _title.Text = "Install " + _productName;
                _phase.Text = "Ready to install";
                _consent.Text = "Install " + _productName + " for your Windows account?\n\n" +
                    "This downloads and verifies the application and support files, creates shortcuts, " +
                    "and installs or updates required tools. Existing " + _productName + " windows may close. " +
                    "Allow bundled local scripts for this installation only (RemoteSigned). " +
                    "Your computer's saved policy is unchanged; Defender and organization policies remain enabled.";
                Height = ReadyH;
            }
            catch (Exception error)
            {
                Consume("Installer preparation failed: " + error.Message);
                Finish(1);
            }
        }

        private void StartInstall()
        {
            if (_started || _payload == null || _done) return;
            _started = true;
            _consent.Visibility = _cancel.Visibility = Visibility.Collapsed;
            _barTrack.Visibility = _pct.Visibility = Visibility.Visible;
            _action.Content = "Cancel";
            _title.Text = "Installing " + _productName;
            _phase.Text = "Starting bundled installer…";
            _log.Margin = new Thickness(40, 250, 40, 60);
            Height = _expanded ? ExpandedH : CollapsedH;
            try
            {
                try
                {
                    _diskLog = InstallerLog.Create(_payload.ProductId);
                    Consume("Full installer log: " + _diskLog.FilePath);
                }
                catch (Exception error) { Consume("Could not save installer log: " + error.Message + ". Use Show logs / Copy."); }
                Consume("Starting reviewed bundled installer with process-only RemoteSigned consent; saved policy and Defender remain unchanged.");
                _proc = new Process { StartInfo = _payload.CreateStartInfo(), EnableRaisingEvents = true };
                _proc.OutputDataReceived += (_, e) => OnLine(e.Data);
                _proc.ErrorDataReceived  += (_, e) => OnLine(e.Data);
                _proc.Exited += (_, __) =>
                {
                    var process = _proc;
                    if (process == null) return;
                    process.WaitForExit(); // drain redirected output before displaying the result
                    Dispatcher.Invoke(() => Finish(process.ExitCode));
                };
                _proc.Start();
                _proc.BeginOutputReadLine();
                _proc.BeginErrorReadLine();
            }
            catch (Win32Exception error)
            {
                Consume(error.NativeErrorCode is 5 or 225 or 226 or 577
                    ? "Windows blocked the installer process. Check Windows Security Protection history or your organization's policy. No security setting was changed."
                    : "Could not start PowerShell: " + error.Message);
                Finish(127);
            }
            catch (Exception error) { Consume("Could not start installer: " + error.Message); Finish(127); }
        }

        private void OnLine(string? line)
        {
            if (line == null) return;
            Dispatcher.Invoke(() => Consume(line));
        }

        private void Consume(string line)
        {
            _fullLog.Append(line).Append('\n');
            try { _diskLog?.WriteLine(line); }
            catch (Exception error)
            {
                _diskLog?.Dispose();
                _diskLog = null;
                _fullLog.Append("Saving installer log failed: ").Append(error.Message)
                    .Append(". Use Show logs / Copy.\n");
            }
            _log.Text = _fullLog.ToString();
            if (_expanded) ScrollLogToEnd();

            if (line.Contains('▶'))
            {
                _phaseIndex = Math.Min(_phaseIndex + 1, Phases.Length);
                _phase.Text = line.Substring(line.IndexOf('▶') + 1).Trim();
                StartCreep();
            }
        }

        // A ▶ marker means phase _phaseIndex just started, so phases 1…_phaseIndex-1
        // are done and this one is in progress. Snap to the completed-phase boundary,
        // then ease toward the next boundary while the phase runs — so a long phase
        // keeps visibly advancing instead of freezing at a high number. The bar never
        // reaches its upper bound (or 100%) on its own; the next marker, or Finish(),
        // carries it the rest of the way.
        private void StartCreep()
        {
            _creep?.Stop();
            double n = Phases.Length;
            double lower = Math.Max(_phaseIndex - 1, 0) / n * RunningCap;
            double upper = _phaseIndex / n * RunningCap;
            if (_fraction < lower) SetFraction(lower);
            _creep = new DispatcherTimer { Interval = TimeSpan.FromSeconds(0.2) };
            _creep.Tick += (_, __) =>
            {
                if (_done) { _creep!.Stop(); return; }
                double next = _fraction + (upper - _fraction) * 0.04;
                if (next - _fraction <= 0.0008) return;   // settled near upper
                SetFraction(Math.Min(upper, next));
            };
            _creep.Start();
        }

        private void SetFraction(double f)
        {
            f = Math.Max(0, Math.Min(1, f));
            _fraction = f;
            double target = f <= 0 ? 0 : Math.Max(10, (_barTrack.Width) * f);
            var anim = new DoubleAnimation(target, TimeSpan.FromSeconds(0.45))
            { EasingFunction = new QuadraticEase() };
            _barFill.BeginAnimation(WidthProperty, anim);
            _pct.Text = (int)Math.Round(f * 100) + "%";
        }

        private void Finish(int code)
        {
            if (_done) return;
            _done = true;
            _creep?.Stop();
            Consume("Installer exit code: " + code);
            if (_diskLog != null) Consume("Saved installer log: " + _diskLog.FilePath);
            _diskLog?.Dispose();
            _payload?.Dispose();
            _consent.Visibility = _cancel.Visibility = Visibility.Collapsed;
            if (code == 0)
            {
                SetFraction(1);
                _title.Text = _productName + " installed";
                _phase.Text = "Installation complete";
                _phase.Foreground = Brand.Green;
                _action.Content = "Done";
                var t = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1.6) };
                t.Tick += (_, __) => { t.Stop(); Application.Current.Shutdown(); };
                t.Start();
            }
            else
            {
                _title.Text = "Installation failed";
                var policyBlocked = _fullLog.ToString().Contains("PSSecurityException", StringComparison.OrdinalIgnoreCase) ||
                    _fullLog.ToString().Contains("running scripts is disabled", StringComparison.OrdinalIgnoreCase);
                _phase.Text = policyBlocked ? "Windows script policy blocked installation" : $"Exit code {code} — see details";
                if (policyBlocked) Consume("Windows policy did not permit the bundled script. Contact your administrator for an approved installation method. The installer did not change your computer's saved execution policy.");
                _phase.Foreground = Brand.Red;
                _action.Content = "Quit";
                var tail = _fullLog.ToString();
                if (tail.Length > 1500) tail = tail.Substring(tail.Length - 1500);
                if (IsVisible)
                    MessageBox.Show(this, tail, $"{_productName} installation failed (code {code})",
                        MessageBoxButton.OK, MessageBoxImage.Error);
            }
        }

        private void ActionPressed()
        {
            if (!_started && !_done) { StartInstall(); return; }
            if (!_done)
            {
                try { if (_proc != null && !_proc.HasExited) _proc.Kill(true); } catch { }
            }
            Application.Current.Shutdown();
        }
    }

    public static class Program
    {
        [STAThread]
        public static void Main()
        {
            var app = new Application { ShutdownMode = ShutdownMode.OnMainWindowClose };
            app.Run(new InstallerWindow());
        }
    }
}
