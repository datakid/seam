import hashlib
import json
import sys

import olefile


def dump(path):
    out = {"file": path}
    try:
        strict = olefile.OleFileIO(path, raise_defects=olefile.DEFECT_INCORRECT)
        strict.close()
        out["strict"] = True
    except Exception as error:
        out["strict"] = False
        out["strictError"] = f"{type(error).__name__}: {error}"
    try:
        ole = olefile.OleFileIO(path)
    except Exception as error:
        out["open"] = False
        out["error"] = f"{type(error).__name__}: {error}"
        return out
    out["open"] = True
    streams = {}
    unreadable = {}
    for parts in ole.listdir(streams=True, storages=False):
        name = "/".join(parts)
        try:
            data = ole.openstream(parts).read()
            streams[name] = {"size": len(data), "sha256": hashlib.sha256(data).hexdigest()}
        except Exception as error:
            unreadable[name] = f"{type(error).__name__}: {error}"
    out["issues"] = [f"{kind.__name__}: {message}" for kind, message in ole.parsing_issues]
    out["streams"] = streams
    out["unreadable"] = unreadable
    out["storages"] = ["/".join(p) for p in ole.listdir(streams=False, storages=True)]
    out["sectorSize"] = ole.sectorsize
    out["version"] = ole.dll_version
    ole.close()
    return out


def main():
    for path in sys.argv[1:]:
        print(json.dumps(dump(path), ensure_ascii=True))


if __name__ == "__main__":
    main()
