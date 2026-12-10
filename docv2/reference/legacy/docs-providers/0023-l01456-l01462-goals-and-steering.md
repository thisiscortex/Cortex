### Goals and steering

Claude `/goal` commands are passed through to the CLI. Cortex mirrors enough
state to show goal status. Steering kills the current process only after the
session is resumable, then runs the exact steering message as the next turn in
the same HTTP stream.

