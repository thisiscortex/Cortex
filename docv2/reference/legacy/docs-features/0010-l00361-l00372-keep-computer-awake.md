### Keep computer awake

Settings → Desktop has a **Keep computer awake** switch, off by default, that
mirrors Claude Desktop's option. When on, Electron main polls the metadata-only
`/api/session/running` feed every five seconds and holds one
`powerSaveBlocker('prevent-app-suspension')` only while at least one turn is
not already stopping. The system may still turn the display off; it just does
not idle-sleep. With no running turn the blocker is released, so an idle Cortex
never keeps the machine awake. Turning the switch off, or quitting, releases it
immediately. The section shows whether it is currently holding the computer
awake. It is Electron-only and hidden in web-only Next.

