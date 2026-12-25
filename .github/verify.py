# SPDX-License-Identifier: Apache-2.0
# SPDX-FileCopyrightText: 2026 Alexandru <alexandru@tersy.org>
"""Check the exact archive going to both publication destinations."""
import json
import sys
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZipFile

with ZipFile(sys.argv[1]) as archive:
    assert archive.testzip() is None
    pkg = json.loads(archive.read('extension/package.json'))
    source = json.loads(Path('package.json').read_text())
    assert (pkg['publisher'], pkg['name'], pkg['license']) == ('Tersy', 'tersy', 'Apache-2.0')
    assert pkg['author'] == 'Alexandru <alexandru@tersy.org>'
    assert pkg['version'] == source['version']
    assert Path(sys.argv[1]).name == f"tersy-{pkg['version']}.vsix"
    xml = ET.fromstring(archive.read('extension.vsixmanifest'))
    identity = xml.find('.//{*}Identity')
    assert identity.get('Publisher') == pkg['publisher']
    assert identity.get('Id') == pkg['name']
    assert identity.get('Version') == pkg['version']
    license_path = xml.find('.//{*}License').text
    assert archive.read(license_path) == Path('LICENSE').read_bytes()
    paths = [pkg['icon'], pkg['main']]
    for key in ['snippets', 'grammars']:
        paths.extend(item['path'] for item in pkg['contributes'][key])
    for language in pkg['contributes']['languages']:
        paths.extend([language['configuration'], *language['icon'].values()])
    paths.extend(str(p) for p in Path('src').glob('*.js'))
    for path in paths:
        assert archive.read('extension/' + path.removeprefix('./')) == Path(path).read_bytes()
    assert not any(n.startswith(('extension/.github/', 'extension/test/', 'extension/.git/'))
                   or n.endswith('.vsix') for n in archive.namelist())
print('Verified', sys.argv[1])
