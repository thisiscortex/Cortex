#!/usr/bin/env python3
"""Reads the clinical calculators' scoring functions out of the installed ChatGPT.app.

Usage: python3 scripts/extract-chatgpt-scorers.py [ChatGPT.app] > lib/chatgpt-markup/clinical-scorers.json
Each entry is the widget name and the source of its `scoreClinical` / `isFieldVisible`
functions; Cortex runs them through its own interpreter (lib/chatgpt-markup/script.ts).
"""
import json, re, sys

app = sys.argv[1] if len(sys.argv) > 1 else '/Applications/ChatGPT.app'
text = open(f'{app}/Contents/Resources/app.asar', 'rb').read().decode('utf-8', 'replace')
out = {}
for m in re.finditer(r'//#region internal/clinical-scorers/\w+\.dil\.ts\n(.*?)//#endregion\n//#region (\w+)\.dil\.tsx', text, re.S):
    out[m.group(2)] = m.group(1).replace('\\`', '`').replace('\\\\', '\\').strip()
print(json.dumps(dict(sorted(out.items())), ensure_ascii=False, indent=1))
