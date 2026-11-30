#!/usr/bin/env python3
"""Package the WESAL TV webOS app into an .ipk using the owner's proven recipe:
- hand-written ar archive (clean member names, no trailing '/'; GNU ar output
  makes his TV fail install with error -5)
- USTAR tars WITHOUT './' prefixes, directory entries mode 0755,
  fixed mtime 1700000000 everywhere (wrong tar modes -> error -10)
Structure: debian-binary ("2.0\\n"), control.tar.gz (./control),
data.tar.gz (usr/palm/applications/com.wesal.tv/*).
"""
import gzip
import io
import os
import tarfile

HERE = os.path.dirname(os.path.abspath(__file__))
APP_DIR = os.path.join(HERE, "app")
OUT = os.path.join(HERE, "dist", "WESAL-TV.ipk")
APP_ID = "com.wesal.tv"
VERSION = "1.3.6"
MTIME = 1700000000

CONTROL = (
    "Package: com.wesal.tv\n"
    "Version: 1.3.6\n"
    "Architecture: all\n"
    "Maintainer: WESAL <wesal@example.com>\n"
    "Description: Wesal TV player for LG webOS\n"
    "Section: misc\n"
    "Priority: optional\n"
)


def make_tar(members):
    """members: list of (arcname, mode, data_bytes_or_None_for_dir).
    Returns USTAR tar bytes with fixed mtime, uid/gid 0, no './' prefixes."""
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w", format=tarfile.USTAR_FORMAT) as tf:
        for name, mode, data in members:
            ti = tarfile.TarInfo(name)
            ti.mtime = MTIME
            ti.uid = 0
            ti.gid = 0
            ti.uname = ""
            ti.gname = ""
            ti.mode = mode
            if data is None:
                ti.type = tarfile.DIRTYPE
                ti.size = 0
                tf.addfile(ti)
            else:
                ti.type = tarfile.REGTYPE
                ti.size = len(data)
                tf.addfile(ti, io.BytesIO(data))
    return buf.getvalue()


def gzip_bytes(raw):
    buf = io.BytesIO()
    with gzip.GzipFile(filename="", mode="wb", fileobj=buf, mtime=MTIME) as gz:
        gz.write(raw)
    return buf.getvalue()


def ar_member(name, data):
    """One ar member with a clean (space-padded, no '/') header."""
    assert len(name) <= 16 and "/" not in name
    header = (
        name.ljust(16)
        + str(MTIME).ljust(12)
        + "0".ljust(6)      # uid
        + "0".ljust(6)      # gid
        + "100644".ljust(8)  # mode (octal)
        + str(len(data)).ljust(10)
        + "`\n"
    ).encode("ascii")
    out = header + data
    if len(data) % 2 == 1:
        out += b"\n"
    return out


def main():
    # ---- control.tar.gz ----
    control_tar = make_tar([("control", 0o644, CONTROL.encode("utf-8"))])
    control_gz = gzip_bytes(control_tar)

    # ---- data.tar.gz ----
    base = "usr/palm/applications/" + APP_ID
    members = [
        ("usr", 0o755, None),
        ("usr/palm", 0o755, None),
        ("usr/palm/applications", 0o755, None),
        (base, 0o755, None),
    ]
    for fname in sorted(os.listdir(APP_DIR)):
        fpath = os.path.join(APP_DIR, fname)
        if not os.path.isfile(fpath):
            continue
        with open(fpath, "rb") as fh:
            members.append((base + "/" + fname, 0o644, fh.read()))
    data_tar = make_tar(members)
    data_gz = gzip_bytes(data_tar)

    # ---- ipk (ar) ----
    ipk = b"!<arch>\n"
    ipk += ar_member("debian-binary", b"2.0\n")
    ipk += ar_member("control.tar.gz", control_gz)
    ipk += ar_member("data.tar.gz", data_gz)

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "wb") as fh:
        fh.write(ipk)
    print("Wrote %s (%d bytes)" % (OUT, len(ipk)))


if __name__ == "__main__":
    main()
