#!/usr/bin/env python3
"""Stands in for the app a link or file opens in (checks E, H and I). Appends the target to a log.

    opener.py <target>              the log is $DEVICE_CHECKS_OPENED (Ubuntu: run as xdg-open)
    opener.py <log> [...] <target>  Windows: a class's open command ("%1" as the target), or the
                                    debugger for rundll32, which gets rundll32's command line
"""
import os
import sys

log, target = (sys.argv[1], sys.argv[-1]) if len(sys.argv) > 2 else (os.environ["DEVICE_CHECKS_OPENED"], sys.argv[1])
with open(log, "a", encoding="utf-8") as out:
    out.write(target + "\n")
