#!/usr/bin/env python3
"""Preview derived test metadata. --write publishes only validated candidates."""
import sys
sys.dont_write_bytecode = True

import argparse
from contextlib import ExitStack
from hashlib import sha256
from collections import defaultdict
from copy import deepcopy
import importlib.util
import json
import os
from pathlib import Path
import re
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
        simple = re.escape(name.rsplit(".", 1)[-1])
        if re.search(r"\babstract\s+class\s+" + simple + r"\b", f.masked(src)):
            require(name not in suites, "Review abstracted suite " + name)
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


def edge_changes(edges, refs):
    old = {e["edgeId"]: set(map(tuple, e["contractFields"])) for e in edges}
    new = {f.edge_id(a, b): set(evidence) for (a, b), evidence in refs.items()}

    def contracts(left, right):
        return sorted((key, *pair) for key, pairs in left.items()
                      for pair in pairs - right.get(key, set()))

    return dict(addedEdges=sorted(new.keys() - old.keys()), removedEdges=sorted(old.keys() - new.keys()),
                addedContracts=contracts(new, old), removedContracts=contracts(old, new))


def refresh_graph(root, data, graph, sources, *, write=False, allow_edge_changes=False):
    owners, refs, sites, callers, tables, routes = f.extract(root)
    require(sites == graph["dynamicSites"], "Review dynamic fingerprints separately")
    changes = edge_changes(graph["edges"], refs)
    print(json.dumps(changes, ensure_ascii=False), flush=True)
    require(not write or allow_edge_changes or not any(changes.values()),
            "Review static dependencies before --write --allow-edge-changes")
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
    tap = (folder / "node.tap").read_text(encoding="utf-8")
    events = (folder / "node.jsonl").read_text(encoding="utf-8")
    match = re.search(r"^# tests (\d+)$", tap, re.M)
    require(match, "Missing Node test count")
    gates.EXPECTED = dict(nodeTests=int(match[1]), nodeFiles=len(files))
    return gates.node_result(tap, events, files)


def refresh_node(root, data, expected, result):
    floors = data["nodeFileTests"]
    paths = {p.relative_to(root).as_posix(): p for p in (root / "scripts/tests").glob("*.test.mjs")}
    require(len(floors) == expected["nodeFiles"] and
            sum(v["count"] for v in floors.values()) == expected["nodeTests"], "Incomplete Node baseline")
    for name, suite in data["nodeSuites"].items():
        require(name in paths, "Review removed Node suite " + name)
        count = sum(line.startswith("test(") for line in paths[name].read_text(encoding="utf-8").splitlines())
        require(type(suite["expectedTests"]) is int and count >= suite["expectedTests"] > 0,
                "Review reduced nodeSuites coverage " + name)
        suite["expectedTests"] = count
    for name, floor in floors.items():
        require(name in paths and type(floor["count"]) is int and floor["count"] > 0,
                "Review removed Node file " + name)
    hashes = {name: sha256(path.read_bytes()).hexdigest() for name, path in paths.items()}
    if result is None:
        require(hashes == {name: v["sha256"] for name, v in floors.items()},
                "Node sources changed, run --node")
        return
    counts = result["perFile"]
    require(counts.keys() == paths.keys() and len(counts) == result["files"]
            and sum(counts.values()) == result["tests"], "Incomplete Node report")
    for name, count in counts.items():
        require(type(count) is int and count >= floors.get(name, {}).get("count", 1) and count > 0,
                "Review reduced Node file coverage " + name)
        if name in data["nodeSuites"]:
            require(count >= data["nodeSuites"][name]["expectedTests"], "Node suite drift " + name)
    expected.update(nodeFiles=len(counts), nodeTests=sum(counts.values()))
    data["nodeFileTests"] = {name: dict(count=counts[name], sha256=hashes[name]) for name in sorted(paths)}


def candidates(root, originals, like, result, *, write=False, allow_edge_changes=False):
    data, runtime, graph = [deepcopy(originals[k]) for k in FILES]
    sources = f.test_sources(root)
    refresh_cases(data, sources, like)
    expected = runtime["expected"]
    expected.update(classes=data["expectedClasses"], cases=data["expectedTests"])
    refresh_node(root, data, expected, result)
    refresh_graph(root, data, graph, sources, write=write, allow_edge_changes=allow_edge_changes)
    catalog.validate_catalog(data, graph, expected, root)
    f.validate(root, data, graph)
    for key in graph["filters"]:
        f.select(data, graph, key)
    return dict(zip(FILES, (data, runtime, graph)))


def preserve_order(old, value):
    if old == value:
        return old
    if isinstance(value, dict) and isinstance(old, dict):
        return {k: preserve_order(old.get(k), value[k]) for k in dict.fromkeys([*old, *value]) if k in value}
    return value


def publish(path, old, value):
    require(path.resolve() == path and path.stat().st_nlink == 1 and path.read_text(encoding="utf-8") == old,
            "Unsafe or changed metadata " + path.name)
    if path.name == "test-runtime.json":
        # Preserve the tool/image locks and formatting byte for byte.
        text = re.sub(r'"expected": \{[^{}]*\}', lambda m: '"expected": ' + json.dumps(value["expected"]), old)
    else:
        text = json.dumps(preserve_order(json.loads(old), value), ensure_ascii=False, indent=2) + "\n"
    require(json.loads(text) == value, "Metadata encoding drift")
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as out:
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
    parser.add_argument("--allow-edge-changes", action="store_true")
    parser.add_argument("--like", action="append", default=[], metavar="FQCN[.METHOD]=CASE_ID")
    node = parser.add_mutually_exclusive_group()
    node.add_argument("--node-reports", type=Path)
    node.add_argument("--node", action="store_true", help="run the full local Node suite for fresh counters")
    args = parser.parse_args(argv)
    chains = migrations(ROOT)
    print(json.dumps(dict(migrations=chains, total=sum(row["count"] for row in chains.values()))), flush=True)
    paths = {key: ROOT / "config" / (key + ".json") for key in FILES}
    raw = {key: path.read_text(encoding="utf-8") for key, path in paths.items()}
    originals = {key: json.loads(text) for key, text in raw.items()}
    result = node_counts(ROOT, args.node_reports) if args.node_reports else None
    if args.node:
        parent = ROOT / "verification/runs/sync-test-metadata"
        with ExitStack() as cleanup:
            for directory in (parent.parent.parent, parent.parent, parent):
                if not directory.exists():
                    directory.mkdir(mode=0o700)
                    cleanup.callback(directory.rmdir)  # Only remove our own empty directories.
                require(directory.resolve() == directory, "Unsafe metadata workspace")
            work = cleanup.enter_context(tempfile.TemporaryDirectory(dir=parent))
            result = node_counts(ROOT, Path(work), run=True)
    proposed = candidates(ROOT, originals, dict(pair.split("=", 1) for pair in args.like), result,
                          write=args.write, allow_edge_changes=args.allow_edge_changes)
    if args.node_reports and args.write:
        # A detached TAP report cannot prove which source bytes it exercised.
        require(originals["test-catalog"]["nodeFileTests"] == proposed["test-catalog"]["nodeFileTests"],
                "Run --node to publish changed Node counts or sources")
    changes = [key for key in FILES if originals[key] != proposed[key]]
    print(json.dumps(dict(changes=changes, expected=proposed["test-runtime"]["expected"],
                          nodeTotalsChecked=bool(result))))
    if args.write:
        for key in changes:
            publish(paths[key], raw[key], proposed[key])
    return int(bool(changes) and not args.write)


if __name__ == "__main__":
    sys.exit(main())
