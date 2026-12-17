"""Copies each "## fast.N — title" section of CHANGELOG.md into the notes of release fast-<base>-fast.N.

Runs from .github/workflows/release-notes.yml whenever CHANGELOG.md changes and after every Android build, so the
notes of old and new releases follow the changelog. Releases without a section keep the commit message the build
wrote. Set up at the owner's request (Portuguese release notes).
"""

import json
import re
import subprocess
import tempfile

CHANGELOG_URL = "https://github.com/lucksos/FastMusike/blob/main/CHANGELOG.md"


def gh(*args: str) -> str:
    return subprocess.run(["gh", *args], check=True, capture_output=True, text=True).stdout


text = open("CHANGELOG.md", encoding="utf-8").read()
parts = re.split(r"^## (fast\.\d+) — (.*)$", text, flags=re.M)
sections = {parts[i]: (parts[i + 1].strip(), parts[i + 2].strip()) for i in range(1, len(parts), 3)}

releases = json.loads(gh("api", "repos/{owner}/{repo}/releases?per_page=100", "--jq", "[.[] | {tag_name, target_commitish, assets: [.assets[].name]}]"))
for release in releases:
    tag = release["tag_name"]
    found = re.search(r"-(fast\.\d+)$", tag)
    if not tag.startswith("fast-") or not found or found.group(1) not in sections:
        continue
    title, body = sections[found.group(1)]
    version = tag.removeprefix("fast-")
    names = release.get("assets", [])
    systems = ["Android"]
    if any(name.endswith(".exe") for name in names):
        systems.append("Windows")
    if any(name.endswith(".ipa") for name in names):
        systems.append("iPhone")
    systems = ", ".join(systems[:-1]) + " e " + systems[-1] if len(systems) > 1 else systems[0]
    notes = (
        f"**FastMusike {version} ({systems}): {title}**\n\n{body}\n\n---\n"
        f"Commit: {release['target_commitish'][:7]} · Histórico completo: [CHANGELOG.md]({CHANGELOG_URL})\n"
    )
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", suffix=".md", delete=False) as f:
        f.write(notes)
    gh("release", "edit", tag, "--notes-file", f.name)
    print("updated", tag)
