#!/usr/bin/env python3
from pathlib import Path
p=Path(__file__).resolve().parents[1]/'reports'/'latest_report.md'
print(p.read_text() if p.exists() else 'No hl_bot report yet.')
