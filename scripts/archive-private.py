"""Read only Darwin private allocation metadata, without opening payload content."""
import ctypes
import json
import os
import stat
import struct
import sys

# Darwin sys/attr.h: ATTR_CMN_RETURNED_ATTRS and ATTR_CMNEXT_PRIVATESIZE.
attrs = struct.pack("=HH5I", 5, 0, 0x80000000, 0, 0, 0, 8)
getattrs = ctypes.CDLL(None).fgetattrlist
getattrs.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_void_p, ctypes.c_size_t, ctypes.c_ulong]
buf = ctypes.create_string_buffer(64)
measured = private = logical = 0
flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_DIRECTORY
root = os.open(sys.argv[1], flags)
objects = os.open("objects", flags, dir_fd=root)
for name in os.listdir(objects):
    if not name.startswith("ta_"):
        continue
    folder = os.open(name, flags, dir_fd=objects)
    try:
        for file in os.listdir(folder):
            if not file.endswith((".raw", ".sqlite")):
                continue
            fd = os.open(file, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=folder)
            try:
                info = os.fstat(fd)
                if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
                    continue
                if getattrs(fd, attrs, buf, len(buf), 0x20) == 0:
                    length, _, _, _, _, extended, size = struct.unpack_from("=6IQ", buf)
                    if length == 32 and extended == 8:
                        measured += 1
                        private += size
                        logical += info.st_size
            finally:
                os.close(fd)
    finally:
        os.close(folder)
print(json.dumps(dict(measured=measured, privateBytes=private, measuredLogical=logical)))
