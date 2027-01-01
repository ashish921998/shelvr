import os
import plistlib
import re
import subprocess
import sys
from pathlib import Path


def configure(bundle, identifier, url, key=None):
    path = bundle / "Info.plist"
    info = plistlib.loads(path.read_bytes())
    if info["CFBundleIdentifier"] != identifier:
        raise ValueError("Unexpected simulator bundle")
    info["ShelvrConvexURL"] = url
    if key is not None:
        info["ShelvrRevenueCatKey"] = key
    path.write_bytes(plistlib.dumps(info, fmt=plistlib.FMT_BINARY))
    subprocess.run(
        ["codesign", "--force", "--sign", "-", "--preserve-metadata=identifier,entitlements,flags", bundle],
        check=True,
    )


if __name__ == "__main__":
    products, url = sys.argv[1:]
    key = os.environ.pop("EXPO_PUBLIC_REVENUECAT_TEST_KEY")
    if not re.fullmatch(r"test_[a-zA-Z0-9]+", key):
        raise ValueError("Missing test store configuration")
    if not re.fullmatch(r"http://127\.0\.0\.1:[0-9]+", url):
        raise ValueError("Expected the local simulator backend")
    app = Path(products) / "Debug-iphonesimulator" / "Shelvr.app"
    identifier = "app.shelvr.save.e2e"
    configure(app / "PlugIns/ShareExtension.appex", identifier + ".expo-sharing-extension", url)
    configure(app, identifier, url, key)
