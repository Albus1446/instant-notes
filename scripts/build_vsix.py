#!/usr/bin/env python3
"""Package Instant Notes into an OPC-compliant .vsix archive (preserving executable permissions)."""

import json
import os
import pathlib
import stat
import zipfile
from xml.sax.saxutils import escape

ROOT = pathlib.Path(__file__).resolve().parent.parent
PKG_JSON = ROOT / "package.json"

CONTENT_TYPES_XML = """<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="json" ContentType="application/json"/>
  <Default Extension="js" ContentType="application/javascript"/>
  <Default Extension="md" ContentType="text/markdown"/>
  <Default Extension="plist" ContentType="application/xml"/>
  <Default Extension="txt" ContentType="text/plain"/>
  <Default Extension="vsixmanifest" ContentType="text/xml"/>
  <Override PartName="/extension/LICENSE" ContentType="text/plain"/>
  <Override PartName="/extension/bin/IPhoneCapture.app/Contents/MacOS/iphone-capture" ContentType="application/octet-stream"/>
  <Override PartName="/extension/bin/IPhoneCapture.app/Contents/_CodeSignature/CodeResources" ContentType="application/xml"/>
</Types>
"""

FIXED_FILES = [
    "package.json",
    "README.md",
    "LICENSE",
    "src/extension.js",
    "src/imagePaste.js",
    "scripts/clipboard_macos.js",
]


def build_manifest(pkg: dict) -> str:
    publisher = escape(pkg["publisher"])
    name = escape(pkg["name"])
    version = escape(pkg["version"])
    display_name = escape(pkg.get("displayName", name))
    description = escape(pkg.get("description", ""))
    categories = escape(",".join(pkg.get("categories", ["Other"])))
    engine = escape(pkg.get("engines", {}).get("vscode", "^1.82.0"))
    repo_url = escape(pkg.get("repository", {}).get("url", ""))

    return f"""<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011" xmlns:d="http://schemas.microsoft.com/developer/vsx-schema-design/2011">
  <Metadata>
    <Identity Language="en-US" Id="{name}" Version="{version}" Publisher="{publisher}"/>
    <DisplayName>{display_name}</DisplayName>
    <Description xml:space="preserve">{description}</Description>
    <Tags>markdown,mindmap,markmap,iphone,image,paste</Tags>
    <Categories>{categories}</Categories>
    <GalleryFlags>Public</GalleryFlags>
    <Properties>
      <Property Id="Microsoft.VisualStudio.Code.Engine" Value="{engine}"/>
      <Property Id="Microsoft.VisualStudio.Code.ExtensionDependencies" Value=""/>
      <Property Id="Microsoft.VisualStudio.Code.ExtensionPack" Value=""/>
      <Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value="workspace"/>
      <Property Id="Microsoft.VisualStudio.Services.Links.Source" Value="{repo_url}"/>
    </Properties>
  </Metadata>
  <Installation>
    <InstallationTarget Id="Microsoft.VisualStudio.Code"/>
  </Installation>
  <Dependencies/>
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/>
    <Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true"/>
    <Asset Type="Microsoft.VisualStudio.Services.Content.License" Path="extension/LICENSE" Addressable="true"/>
  </Assets>
</PackageManifest>
"""


def write_file_preserving_mode(zf: zipfile.ZipFile, src: pathlib.Path, arcname: str) -> None:
    st = src.stat()
    zi = zipfile.ZipInfo.from_file(src, arcname=arcname)
    zi.compress_type = zipfile.ZIP_DEFLATED
    zi.external_attr = (stat.S_IMODE(st.st_mode) | stat.S_IFREG) << 16
    zf.writestr(zi, src.read_bytes())


def main() -> None:
    pkg = json.loads(PKG_JSON.read_text(encoding="utf-8"))
    vsix_path = ROOT / f"{pkg['name']}-{pkg['version']}.vsix"

    app_dir = ROOT / "bin" / "IPhoneCapture.app"
    if not app_dir.is_dir():
        raise FileNotFoundError(f"Native helper not built: {app_dir}. Run ./native/build.sh first.")

    with zipfile.ZipFile(vsix_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", CONTENT_TYPES_XML)
        zf.writestr("extension.vsixmanifest", build_manifest(pkg))

        for rel in FIXED_FILES:
            src = ROOT / rel
            if not src.exists():
                raise FileNotFoundError(f"Missing required file: {src}")
            write_file_preserving_mode(zf, src, f"extension/{rel}")

        for dirpath, _, filenames in os.walk(app_dir):
            for fname in sorted(filenames):
                if fname == ".DS_Store":
                    continue
                full = pathlib.Path(dirpath) / fname
                rel = full.relative_to(ROOT).as_posix()
                write_file_preserving_mode(zf, full, f"extension/{rel}")

    print(f"Built {vsix_path} ({vsix_path.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
