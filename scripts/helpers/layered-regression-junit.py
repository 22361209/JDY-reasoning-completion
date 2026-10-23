"""Project-local JUnit receipts: do not publish raw logs, SQL, responses or secrets."""
import glob
import json
import os
import re
import sys
import xml.etree.ElementTree as ET

tests = []
for filename in sorted(glob.glob(os.path.join(sys.argv[1], "TEST-*.xml")), key=os.path.getmtime):
    suite = ET.parse(filename).getroot()
    for case in suite.findall("testcase"):
        failure = case.find("failure")
        if failure is None:
            failure = case.find("error")
        skipped = case.find("skipped") is not None
        item = {"class": case.attrib.get("classname"), "method": case.attrib.get("name"),
                "seconds": float(case.attrib.get("time", "0")),
                "status": "FAIL" if failure is not None else "SKIP" if skipped else "PASS"}
        if failure is not None:
            # Stack source coordinates locate the original failure without archiving its payload.
            item["failureType"] = failure.attrib.get("type", "unknown")
            item["locations"] = re.findall(r"\bat (com\.jdy\.[^\n]+?\([^\n]+?\.java:\d+\))", failure.text or "")[:6]
        tests.append(item)
print(json.dumps({"tests": tests, "executed": len(tests), "passed": sum(t["status"] == "PASS" for t in tests),
                  "firstFailure": next((t for t in tests if t["status"] == "FAIL"), None)}))
