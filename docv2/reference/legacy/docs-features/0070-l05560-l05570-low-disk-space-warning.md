### Low disk space warning

When free space on the Cortex data volume or home volume drops below 5 GiB, local
agent chats (main window and chat popup) show a banner above the composer asking
the user to free up space, because sending a message fails on a full disk. It
turns stronger below 1 GiB or after a real disk-full send failure, can be
dismissed for the app session (it returns if it gets worse), never blocks
sending, and offers **Open Storage** in desktop builds on macOS and Windows.
A send that fails with a disk-full error keeps the draft and shows a message
with **Send again**. Nothing is persisted.

