using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Security.Cryptography;
using System.Text.Json;

namespace CortexInstaller
{
    // The build embeds reviewed sources and their checksums. No remote script
    // is downloaded or evaluated by the graphical launcher.
    internal sealed class InstallerPayload : IDisposable
    {
        private const string Prefix = "CortexInstaller.Payload.";
        private readonly string _directory;
        internal string ProductName { get; }
        internal string StateDirectoryName { get; }
        internal string ProductId { get; }
        private readonly string _releaseRepository;

        private InstallerPayload(string directory, JsonElement profile)
        {
            _directory = directory;
            ProductName = profile.GetProperty("productName").GetString()!;
            StateDirectoryName = profile.GetProperty("stateDirectoryName").GetString()!;
            ProductId = profile.GetProperty("id").GetString()!;
            _releaseRepository = profile.GetProperty("release").GetProperty("distributionRepository").GetString()!;
            if (ProductId != "cortex" && ProductId != "w3i")
                throw new InvalidDataException("Unknown installer product.");
        }

        private static byte[] ReadResource(string name)
        {
            using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(Prefix + name)
                ?? throw new InvalidDataException("Missing bundled installer file: " + name);
            using var bytes = new MemoryStream();
            stream.CopyTo(bytes);
            return bytes.ToArray();
        }

        internal static InstallerPayload Extract()
        {
            var hashes = JsonSerializer.Deserialize<Dictionary<string, string>>(ReadJsonResource("payload-sha256.json"))
                ?? throw new InvalidDataException("Missing installer checksums.");
            var files = new Dictionary<string, byte[]>();
            foreach (var name in new[] { "install.ps1", "setup.ps1", "product-profile.json" })
            {
                var bytes = ReadResource(name);
                var actual = Convert.ToHexString(SHA256.HashData(bytes));
                if (!hashes.TryGetValue(name, out var expected) ||
                    !string.Equals(actual, expected, StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException("Bundled installer checksum failed: " + name);
                files.Add(name, bytes);
            }
            using var profile = JsonDocument.Parse(ReadJsonResource("product-profile.json"));
            var directory = Path.Combine(Path.GetTempPath(), "cortex-installer-payload-" + Guid.NewGuid().ToString("N"));
            var payload = new InstallerPayload(directory, profile.RootElement);
            Directory.CreateDirectory(directory);
            try
            {
                foreach (var file in files)
                {
                    using var output = new FileStream(Path.Combine(directory, file.Key), FileMode.CreateNew, FileAccess.Write);
                    output.Write(file.Value);
                }
                return payload;
            }
            catch { payload.Dispose(); throw; }
        }

        internal ProcessStartInfo CreateStartInfo()
        {
            var powershellDirectory = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System),
                "WindowsPowerShell", "v1.0");
            // The Install confirmation authorizes RemoteSigned for this child
            // process only. Group Policy takes precedence. Do not change saved
            // policy, Defender, Internet-zone metadata, or request elevation.
            var start = new ProcessStartInfo
            {
                FileName = Path.Combine(powershellDirectory, "powershell.exe"),
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                StandardOutputEncoding = System.Text.Encoding.UTF8,
                StandardErrorEncoding = System.Text.Encoding.UTF8
            };
            foreach (var argument in new[] { "-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "RemoteSigned", "-File", Path.Combine(_directory, "install.ps1") })
                start.ArgumentList.Add(argument);
            start.Environment["APP_PRODUCT_ID"] = ProductId;
            // Every graphical install resolves the current complete stable
            // release for its embedded product. Developer pins/offline paths
            // belong to direct script invocations, not double-click installs.
            foreach (var variable in new[] { "CORTEX_TOKEN", "GH_TOKEN", "GITHUB_TOKEN", "CORTEX_VERSION", "CORTEX_LOCAL_DIR", "CORTEX_IN_APP_UPDATE", "CORTEX_SOURCE_REPO", "CORTEX_DATA_DIR" })
                start.Environment.Remove(variable);
            start.Environment["CORTEX_PUBLIC_REPO"] = _releaseRepository;
            // PowerShell 7 parents can export a module path that omits the
            // built-in Windows PowerShell 5 modules (including Get-FileHash).
            start.Environment.TryGetValue("PSModulePath", out var inheritedModules);
            start.Environment["PSModulePath"] = Path.Combine(powershellDirectory, "Modules")
                + (string.IsNullOrEmpty(inheritedModules) ? "" : Path.PathSeparator + inheritedModules);
            start.Environment["CORTEX_INSTALL_PROFILE"] = Path.Combine(_directory, "product-profile.json");
            start.Environment["CORTEX_INSTALL_SETUP"] = Path.Combine(_directory, "setup.ps1");
            start.Environment["CORTEX_INSTALL_CONFIG"] = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), StateDirectoryName + ".env");
            return start;
        }

        private static string ReadJsonResource(string name)
        {
            using var stream = new MemoryStream(ReadResource(name));
            using var reader = new StreamReader(stream, System.Text.Encoding.UTF8, true);
            return reader.ReadToEnd();
        }

        public void Dispose()
        {
            // Only remove this instance's generated directory, never an
            // environment-supplied or shared installer path.
            try
            {
                var resolved = Path.GetFullPath(_directory);
                var allowed = Path.GetFullPath(Path.GetTempPath()).TrimEnd(Path.DirectorySeparatorChar)
                    + Path.DirectorySeparatorChar;
                if (Directory.Exists(resolved) && resolved.StartsWith(allowed, StringComparison.OrdinalIgnoreCase) &&
                    Path.GetFileName(resolved).StartsWith("cortex-installer-payload-", StringComparison.Ordinal))
                    Directory.Delete(resolved, true);
            }
            catch { /* a security product may retain a file for inspection */ }
        }
    }
}
