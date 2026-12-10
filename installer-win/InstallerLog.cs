using System;
using System.IO;
using System.Text;

namespace CortexInstaller
{
    // Per-run local diagnostics survive payload cleanup and window closure.
    internal sealed class InstallerLog : IDisposable
    {
        private StreamWriter? _writer;
        private bool _truncated;
        internal string FilePath { get; }

        private InstallerLog(string path)
        {
            FilePath = path;
            _writer = new StreamWriter(new FileStream(path, FileMode.CreateNew,
                FileAccess.Write, FileShare.Read), new UTF8Encoding(false)) { AutoFlush = true };
        }

        internal static InstallerLog Create(string productId)
        {
            var product = productId switch
            {
                "cortex" => "Cortex",
                "w3i" => "W3I",
                _ => throw new InvalidDataException("Unknown installer log product.")
            };
            var directory = Path.Combine(Environment.GetFolderPath(
                Environment.SpecialFolder.LocalApplicationData), product, "Installer", "Logs");
            Directory.CreateDirectory(directory);
            return new InstallerLog(Path.Combine(directory,
                "install-" + DateTime.Now.ToString("yyyyMMdd-HHmmss") + "-" +
                Guid.NewGuid().ToString("N") + ".log"));
        }

        internal void WriteLine(string line)
        {
            if (_writer == null || _truncated) return;
            var bytes = Encoding.UTF8.GetByteCount(line) + Encoding.UTF8.GetByteCount(Environment.NewLine);
            if (_writer.BaseStream.Position + bytes > 8 * 1024 * 1024 - 256)
            {
                _writer.WriteLine("Log size limit reached; remaining output is available in Show logs / Copy while the installer is open.");
                _truncated = true;
                return;
            }
            _writer.WriteLine(line);
        }

        public void Dispose()
        {
            try { _writer?.Dispose(); } catch (IOException) { }
            _writer = null;
        }
    }
}
