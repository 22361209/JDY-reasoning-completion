#!/usr/bin/env python3
"""Preview derived test metadata. --write publishes only validated candidates."""
import argparse
from collections import defaultdict
from copy import deepcopy
import importlib.util
import json
import os
from pathlib import Path
import re
import sys
import tempfile

import test_catalog as catalog
import test_filter as f
from test_filter import require

ROOT = f.ROOT
FILES = ("test-catalog", "test-runtime", "test-edges")
METHOD = re.compile(r"@(?:[\w.]+\.)?(Test|ParameterizedTest)\b(?:(?!;|\bvoid\b).)*?\bvoid\s+(\w+)\s*\(", re.S)


def migrations(root):
    result = {}
    for name in ("platform", "tenant"):
        paths = (root / "backend/src/main/resources/db" / name / "migration").glob("*.sql")
        versions = []
        for path in paths:
            match = re.fullmatch(r"V([1-9]\d*)__.+\.sql", path.name)
            require(match and not path.is_symlink(), "Unexpected migration " + path.name)
            versions.append(int(match[1]))
        require(versions and sorted(versions) == list(range(1, len(versions)+1)), "Migration gap " + name)
        result[name] = dict(count=len(versions), latest=max(versions))
    return result


def methods(source):
    masked = f.masked(source)
    result = {}
    for match in METHOD.finditer(masked):
        kind, name = match.groups()
        require(name not in result, "Ambiguous method " + name)
        count = 1
        if kind == "ParameterizedTest":
            # Only literal arrays. Commas in quoted CSV/string values are data.
            values = re.search(r"@(?:[\w.]+\.)?(?:ValueSource|CsvSource)\s*\(\s*(?:\w+\s*=\s*)?\{(.*?)\}\s*\)",
                               masked[match.start():match.end()], re.S)
            require(values, "Review parameter source " + name)
            start, end = values.span(1)
            array = source[match.start()+start:match.start()+end]
            count = f.masked(array).count(",") + (0 if array.rstrip().endswith(",") else 1)
            require(count > 1, "Review expansion " + name)
        result[name] = count
    return result


def refresh_cases(data, sources, like):
    suites = {x["fqcn"]: x for x in data["classes"]}
    by_id = {c["caseId"]: c for _, c in f.cases(data)}
    require(suites.keys() <= sources.keys(), "Review removed suites")
    require(all(case_id in by_id for case_id in like.values()), "Unknown --like case")
    for name, src in sources.items():
        if re.search(r"\babstract\s+class\b", f.masked(src)):
            continue
        found = methods(src)
        if not found and name not in suites:
            continue
        suite = suites.setdefault(name, dict(fqcn=name, expectedTests=0, cases=[]))
        existing = defaultdict(list)
        for case in suite["cases"]:
            existing[case["method"]].append(case)
        require(existing.keys() <= found.keys(), "Review removed methods in " + name)
        origin = catalog.CASE_ORIGIN.get(name, name.split(".")[-1])
        for method, count in found.items():
            old = existing[method]
            require(len(old) <= count and not (len(old) == 1 < count), "Review changed case IDs " + method)
            if count == len(old):
                continue
            key = name + "." + method
            seed = old[0] if old else by_id.get(like.get(key, like.get(name)))
            if not seed and existing:
                choices = {(c["capability"], c["layer"], tuple(c["risk"]), c.get("leafReason"))
                           for c in suite["cases"]}
                if len(choices) == 1:
                    seed = suite["cases"][0]
            require(seed, "Specify --like " + key + "=EXISTING_CASE_ID to confirm tags")
            for i in range(len(old)+1, count+1):
                suffix = f"[{i}]" if count > 1 else ""
                item = dict(caseId=f"{origin}.{method}{suffix}", method=method, invocation=i)
                for field in ("capability", "layer", "risk", "leafReason"):
                    if field in seed:
                        item[field] = deepcopy(seed[field])
                suite["cases"].append(item)
        suite["expectedTests"] = len(suite["cases"])
    data["classes"] = list(suites.values())
    data.update(expectedClasses=len(suites), expectedTests=sum(s["expectedTests"] for s in suites.values()))


def refresh_graph(root, data, graph, sources):
    owners, refs, sites, callers, tables, routes = f.extract(root)
    require(sites == graph["dynamicSites"], "Review dynamic fingerprints separately")
    subjects = f.test_subjects(root, data, owners, sources)
    members, links = defaultdict(set), defaultdict(set)
    for _, case in f.cases(data):
        members[case["capability"]].add(case["caseId"])
    edges = []
    for (a, b), evidence in refs.items():
        key = f.edge_id(a, b)
        paths = sorted({p for p, _ in evidence})
        targets = f.downstream(data, b, paths, subjects)
        require(members[a] and targets, "Review edge coverage " + key)
        edges.append(dict(edgeId=key, producer=a, consumer=b, sourcePaths=paths,
                          contractFields=sorted(map(list, evidence)), upstreamTestIds=sorted(members[a]),
                          downstreamTestIds=targets))
        for test in members[a] | set(targets):
            links[test].add(key)
    for _, case in f.cases(data):
        case["edges"] = sorted(links[case["caseId"]])
        if case["edges"]:
            case.pop("leafReason", None)
    graph.update(testSubjects=subjects, coreFlows=f.flows(data), ownership=owners, callers=callers,
                 tables=tables, routes=routes, testSources=f.snapshot(root, [f.TEST]),
                 edges=sorted(edges, key=lambda e: e["edgeId"]))


def node_counts(root, folder, run=False):
    # Use the same exact TAP + per-file accounting as the gate, with the candidate
    # count from TAP. Never derive runtime totals by counting source lines.
    spec = importlib.util.spec_from_file_location("gates", root / "scripts/project-gates.py")
    gates = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(gates)
    files = sorted((root / "scripts/tests").glob("*.test.mjs"))
    if run:
        require(gates.run_node(folder, [path.relative_to(root) for path in files]) == 0, "Node suite failed")
    tap = (folder / "node.tap").read_text()
    events = (folder / "node.jsonl").read_text()
    match = re.search(r"^# tests (\d+)$", tap, re.M)
    require(match, "Missing Node test count")
    gates.EXPECTED = dict(nodeTests=int(match[1]), nodeFiles=len(files))
    return gates.node_result(tap, events, files)


def candidates(root, originals, like, result):
    data, runtime, graph = [deepcopy(originals[k]) for k in FILES]
    sources = f.test_sources(root)
    refresh_cases(data, sources, like)
    expected = runtime["expected"]
    expected.update(classes=data["expectedClasses"], cases=data["expectedTests"])
    for path, suite in data["nodeSuites"].items():
        suite["expectedTests"] = sum(line.startswith("test(") for line in (root / path).read_text().splitlines())
    if result:
        require(result["tests"] >= expected["nodeTests"] and result["files"] >= expected["nodeFiles"],
                "Review removed Node coverage")
        expected.update(nodeFiles=result["files"], nodeTests=result["tests"])
    else:
        require(len(list((root / "scripts/tests").glob("*.test.mjs"))) == expected["nodeFiles"],
                "Provide --node-reports containing node.tap and node.jsonl")
    refresh_graph(root, data, graph, sources)
    catalog.validate_catalog(data, graph, expected, root)
    f.validate(root, data, graph)
    for key in graph["filters"]:
        f.select(data, graph, key)
    return dict(zip(FILES, (data, runtime, graph)))


def preserve_order(old, value):
    if isinstance(value, dict) and isinstance(old, dict):
        return {k: preserve_order(old.get(k), value[k]) for k in dict.fromkeys([*old, *value]) if k in value}
    return value


def publish(path, old, value):
    require(path.resolve() == path and path.stat().st_nlink == 1 and path.read_text() == old,
            "Unsafe or changed metadata " + path.name)
    if path.name == "test-runtime.json":
        # Preserve the tool/image locks and formatting byte for byte.
        text = re.sub(r'"expected": \{[^{}]*\}', lambda m: '"expected": ' + json.dumps(value["expected"]), old)
    else:
        text = json.dumps(preserve_order(json.loads(old), value), ensure_ascii=False, indent=2) + "\n"
    require(json.loads(text) == value, "Metadata encoding drift")
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as out:
        try:
            out.write(text)
            out.flush()
            os.chmod(out.name, path.stat().st_mode & 0o777)
            os.replace(out.name, path)
        finally:
            Path(out.name).unlink(missing_ok=True)


def main(argv=None):
    parser = argparse.ArgumentParser(allow_abbrev=False)
    parser.add_argument("--write", action="store_true")
    parser.add_argument("--like", action="append", default=[], metavar="FQCN[.METHOD]=CASE_ID")
    node = parser.add_mutually_exclusive_group()
    node.add_argument("--node-reports", type=Path)
    node.add_argument("--node", action="store_true", help="run the full local Node suite for fresh counters")
    args = parser.parse_args(argv)
    chains = migrations(ROOT)
    print(json.dumps(dict(migrations=chains, total=sum(row["count"] for row in chains.values()))), flush=True)
    paths = {key: ROOT / "config" / (key + ".json") for key in FILES}
    raw = {key: path.read_text() for key, path in paths.items()}
    originals = {key: json.loads(text) for key, text in raw.items()}
    result = node_counts(ROOT, args.node_reports) if args.node_reports else None
    if args.node:
        parent = ROOT / "verification/runs/sync-test-metadata"
        parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=parent) as work:
            result = node_counts(ROOT, Path(work), run=True)
    proposed = candidates(ROOT, originals, dict(pair.split("=", 1) for pair in args.like), result)
    changes = [key for key in FILES if originals[key] != proposed[key]]
    print(json.dumps(dict(changes=changes, expected=proposed["test-runtime"]["expected"],
                          nodeTotalsChecked=bool(result))))
    if args.write:
        for key in changes:
            publish(paths[key], raw[key], proposed[key])
    return int(bool(changes) and not args.write)


if __name__ == "__main__":
    sys.exit(main())
