"""Describe and validate the reviewed app stage without following directory symlinks."""
import hashlib
import json
import os
from pathlib import Path
import stat
import sys
root = Path(sys.argv[1]).resolve(strict=True)
for directory, dirs, files in os.walk(root):
    dirs.sort()
    for name in sorted(dirs + files):
        path = Path(directory, name)
        rel = str(path.relative_to(root))
        mode = path.lstat().st_mode
        if rel == 'payload.manifest':
            if not stat.S_ISREG(mode):
                raise ValueError(rel)
            continue
        if mode & (stat.S_ISUID | stat.S_ISGID): raise ValueError(rel)
        if stat.S_ISLNK(mode):
            target = os.readlink(path)
            dest = path.resolve(strict=True)
            if os.path.isabs(target) or not dest.is_relative_to(root / 'app') or not dest.is_file():
                raise ValueError(rel)
            entry = ['link', target]
        elif stat.S_ISREG(mode):
            with path.open('rb') as file:
                entry = ['file', hashlib.file_digest(file, 'sha256').hexdigest()]
        elif stat.S_ISDIR(mode):
            entry = ['dir']
        else:
            raise ValueError(rel)
        print(json.dumps([rel, stat.S_IMODE(mode), *entry], separators=(',', ':')))
