# SPDX-License-Identifier: Apache-2.0
# SPDX-FileCopyrightText: 2026 Alexandru <alexandru@tersy.org>
"""Build the dependency-free extension with VS Code's VSIX/OPC layout."""
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import json

root = Path(__file__).resolve().parent
pkg = json.loads((root / 'package.json').read_text())
dest = root / (pkg['name'] + '-' + pkg['version'] + '.vsix')
files = ['package.json','README.md','LICENSE','CHANGELOG.md','language-configuration.json']
for folder in ['src','snippets','syntaxes','assets']:
    files.extend(str(p.relative_to(root).as_posix()) for p in sorted((root/folder).iterdir())
                 if p.suffix in {'.json','.js','.png','.svg'})
for name in files:
    if name.endswith('.json'):
        json.loads((root/name).read_text())
assert pkg['main'].removeprefix('./') in files and pkg['icon'] in files
contributions = pkg['contributes']
for key in ['grammars','snippets']:
    for entry in contributions[key]:
        assert entry['path'].removeprefix('./') in files

tag = ET.SubElement
manifest = ET.Element('PackageManifest',Version='2.0.0',xmlns='http://schemas.microsoft.com/developer/vsx-schema/2011')
meta = tag(manifest,'Metadata')
tag(meta,'License').text='extension/LICENSE.txt'
tag(meta,'Identity',Id=pkg['name'],Version=pkg['version'],Publisher=pkg['publisher'],Language='en-US')
for field, value in {'DisplayName':pkg['displayName'],'Description':pkg['description'],
                     'Tags':','.join(pkg['keywords']+['__ext_ty','__debugger_tersy','__language_tersy']),
                     'Categories':','.join(pkg['categories']),'GalleryFlags':'Public'}.items():
    tag(meta,field).text=value
props=tag(meta,'Properties')
for key,value in {
    'Microsoft.VisualStudio.Code.Engine':pkg['engines']['vscode'],
    'Microsoft.VisualStudio.Code.ExtensionKind':'workspace',
    'Microsoft.VisualStudio.Code.ExecutesCode':'true',
    'Microsoft.VisualStudio.Services.Links.Source':pkg['repository']['url'],
    'Microsoft.VisualStudio.Services.Links.GitHub':pkg['repository']['url'],
    'Microsoft.VisualStudio.Services.Links.Support':pkg['bugs']['url'],
    'Microsoft.VisualStudio.Services.Links.Getstarted':pkg['homepage'],
    'Microsoft.VisualStudio.Services.Branding.Color':pkg['galleryBanner']['color'],
    'Microsoft.VisualStudio.Services.Branding.Theme':pkg['galleryBanner']['theme']
}.items():
    tag(props,'Property',Id=key,Value=value)
tag(tag(manifest,'Installation'),'InstallationTarget',Id='Microsoft.VisualStudio.Code')
tag(manifest,'Dependencies')
assets=tag(manifest,'Assets')
for kind, name in [('Microsoft.VisualStudio.Code.Manifest','package.json'),
                   ('Microsoft.VisualStudio.Services.Content.Details','README.md'),
                   ('Microsoft.VisualStudio.Services.Content.Changelog','CHANGELOG.md'),
                   ('Microsoft.VisualStudio.Services.Content.License','LICENSE.txt'),
                   ('Microsoft.VisualStudio.Services.Icons.Default',pkg['icon'])]:
    tag(assets,'Asset',Type=kind,Path='extension/'+name,Addressable='true')
types=ET.Element('Types',xmlns='http://schemas.openxmlformats.org/package/2006/content-types')
for ext,mime in {'json':'application/json','js':'application/javascript','png':'image/png',
                 'svg':'image/svg+xml','txt':'text/plain','md':'text/markdown','vsixmanifest':'text/xml'}.items():
    tag(types,'Default',Extension=ext,ContentType=mime)
with ZipFile(dest,'w') as archive:
    def write(name,data):
        info=ZipInfo(name)
        info.external_attr=0o100644 << 16
        archive.writestr(info,data,compress_type=ZIP_DEFLATED)
    for name,doc in [('extension.vsixmanifest',manifest),('[Content_Types].xml',types)]:
        write(name,ET.tostring(doc,encoding='utf-8',xml_declaration=True))
    for name in sorted(files):
        write('extension/'+('LICENSE.txt' if name=='LICENSE' else name),(root/name).read_bytes())
with ZipFile(dest) as archive:
    assert archive.testzip() is None
print(dest)
