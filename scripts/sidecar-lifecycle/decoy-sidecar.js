// Fixture for layer 3: a long-lived process whose command line contains this
// file's path, so reapOrphanedSidecar can prove the pid is the one it recorded.
setInterval(() => {}, 1000);
