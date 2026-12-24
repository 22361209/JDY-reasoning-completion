"""Local-only conservative test selection. The scanner takes no manifest inputs."""
from collections import defaultdict
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
CI = ("CI", "GITHUB_ACTIONS", "GITLAB_CI", "JENKINS_URL", "BUILD_ID", "TF_BUILD")
INFRA = ["infra.architecture", "infra.dbpt", "infra.security", "infra.testbase"]
HIGH = {"acl", "tx", "lock", "migration"}
MODULES = dict(finance="F087", inventory="F041", masterdata="F010", outsourcing="F071",
               production="F056", purchase="F033", reports="F029", sales="F022",
               shared="F098", system="infra.security", config="infra.dbpt")
JAVA = "backend/src/main/java/com/jdy/erp/"
TEST = "backend/src/test/java/"
FRONT = "frontend/src/"
SOURCES = ("backend/src/main", "frontend/src")
# These six contracts are required even when a resolved caller is indirect
# (e.g. an SQL grant or a role applied by an interceptor).
FLOWS = {
    "tenant-grants-routing-backup": (["infra.dbpt"], ["infra.security", "F098"]),
    "session-controller-print-import": (["infra.security"], ["F098", "F009", "F008"]),
    "material-unit-oe-price": (["F010", "F020"], ["F008", "F098", "F029"]),
    "bom-plan-snapshot": (["F011"], ["F031", "F071", "F056", "F041", "F029"]),
    "purchase-quota-receipt-tracking": (["F031", "F033"], ["F034", "F035", "F029", "F041", "F009"]),
    "posting-tax-number-reversal": (["F041", "F098", "F093"], ["F022", "F033", "F071", "F087", "F029"]),
}
ID = re.compile(r"[a-z0-9][a-z0-9._-]{1,63}", re.ASCII)


def require(ok, reason):
    if not ok:
        raise RuntimeError(reason)


def read(root, name):
    return json.loads((root / "config" / (name + ".json")).read_text())


def arguments(args, env, drill=False):
    require(not any(key in env for key in ("JDY_TEST_FILTER", "TEST_FILTER")), "filter environment injection")
    if not args or (drill and args == ["--drill"]):
        return None
    require(len(args) == 2 and args[0] == "--test-filter" and ID.fullmatch(args[1]),
            "No test arguments accepted except --test-filter ID")
    require(not any(env.get(key) for key in CI), "CI forbids test selection")
    return args[1]


def fail(error):
    print(json.dumps({"fallback_to_full": True, "reason": str(error)}, ensure_ascii=False), file=sys.stderr)
    raise SystemExit(2)


def domain(text):
    text = text.lower().replace("-", "").replace("_", "")
    for prefix, cap in (("bom", "F011"), ("numbering", "F093"), ("print", "F009"),
                        ("documentoutput", "F009"), ("tradeoutput", "F009"),
                        ("partnermaterialprice", "F020"), ("partnerprice", "F020"), ("masterdataimport", "F008"),
                        ("purchaserequisition", "F031"), ("purchaseplan", "F031"), ("purchasereceipt", "F034"),
                        ("purchasereturn", "F035"), ("purchasein", "F034"),
                        ("productiontask", "F056"), ("cash", "F087"), ("report", "F029"),
                        ("stock", "F041"), ("inv", "F041"), ("md", "F010"),
                        ("sys", "infra.security"), ("tenant", "infra.dbpt"),
                        ("session", "infra.security"), ("permission", "infra.security"),
                        ("production", "F056"), ("product", "F010"), ("partner", "F010"), ("user", "infra.security"),
                        ("document", "F098"), *MODULES.items()):
        if text.startswith(prefix):
            return cap
    return None


def owner(path):
    if "/reports/" in path and "DocumentOutput" not in path or "ReportQuery" in path:
        return "F029"
    if path.startswith(JAVA):
        relative = path[len(JAVA):]
        if relative.startswith("system/tenant/"):
            return "infra.dbpt"
        return domain(Path(path).stem) or MODULES.get(relative.split("/")[0], "infra.dbpt")
    if path.startswith(FRONT):
        parts = path[len(FRONT):].split("/")
        return domain(Path(path).stem) or (domain(parts[1]) if parts[0] == "modules" else None) or "F098"
    return "F008" if "/master-data-import/" in path else "infra.dbpt"


def files(root, folders):
    for folder in folders:
        for file in sorted((root / folder).rglob("*")):
            require(not file.is_symlink(), f"UNKNOWN symlink {file}")
            if file.is_file() and file.name != ".DS_Store":
                yield file.relative_to(root).as_posix(), file


# Static evidence is keyed by the referencing path and contract, not just
# module pairs. A new caller of an already registered pair must also fail.
JAVA_REF = re.compile(r"\bcom\.jdy\.erp\.[\w.*]+")
TABLE = re.compile(r'(?i)\b(?:from|join|insert\s+into|update|references|truncate\s+table|alter\s+table)\s+(?:public\.)?"?([a-z_]\w*)')
TS_REF = re.compile(r"""\b(?:from\s+|import\s+|(?:import|require)\s*\(\s*)["'\x60]([^"'\x60\n]+)["'\x60]""")
ROUTE = re.compile(r"""/api/[a-zA-Z0-9_./{}-]+""")
DYNAMIC_SQL = re.compile(r"""(?i)\b(?:from|join|into|update|references|table)\s+(?:\w+\.)?\w*(?:%[0-9$]*s|["']\s*\+|\$\{)""")
DYNAMIC_WEB = re.compile(r"""\b(?:fetch|import|require)\s*\(\s*(?!["'\x60\s])|/api/[^\s"'\x60]*?(?:\$\{|["'\x60]\s*\+)""")
DYNAMIC_JAVA = re.compile(r"\b(?:Class\.forName|loadClass)\s*\(")


# Dynamic SQL and URL builders are consumers of contract families, not
# producers of every other contract read by the same controller.
TRADE = {"F022", "F031", "F033", "F034", "F035", "F020"}
PRODUCTION = {"F056", "F011", "F041", "F071", "F022", "F010", "F031", "F033"}
DATA = TRADE | PRODUCTION | {"F087", "F098", "F093", "F008", "infra.security", "infra.dbpt"}


def dynamic_inputs(path):
    name = Path(path).stem
    if path.startswith(FRONT):
        if name in {"listApi", "documentApi", "tradeOutput"}:
            return DATA | ({"F009", "F029"} if name == "listApi" else {"F009"})
        if name == "systemApi":
            return {"infra.security", "infra.dbpt"}
        if "purchase" in name.lower() or name in {"OrderTracking", "LegacyPurchaseCleanup"}:
            return TRADE | {"F041", "F056", "F010"}
        if name.startswith("sales"):
            return TRADE | {"F010", "F041"}
        if name.startswith("production") or name in {"bomQuery", "VendorPool"} or "outsourcing" in name.lower():
            return PRODUCTION
        if name in {"masterDataImportApi", "productFitmentApi", "partnerMaterialPriceApi"}:
            return {"F008", "F010", "F011", "F020"}
        return {owner(path), "infra.security"}
    if "/masterdata/" in path:
        return {"F010", "F020", "F008", "F011", "infra.security"}
    if "/production/" in path or "/outsourcing/" in path:
        return PRODUCTION
    if "/purchase/" in path or name.startswith("Purchase"):
        return TRADE | {"F010", "F041", "F056", "infra.security"}
    if name == "MaintenanceChannel":
        return {"infra.security", "infra.dbpt", "F041"}
    if name.startswith("OperationLog"):
        return {"infra.security", "infra.dbpt"}
    if name == "SalesPriceMemoryService":
        return {"F022", "F020", "F010"}
    return DATA


# Preserve strings (including URLs and Java text blocks) when stripping comments.
LEX = re.compile(r'''(""".*?"""|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\x60(?:\\.|[^\x60\\])*\x60)|//[^\n]*|/\*.*?\*/|<!--.*?-->''', re.S)


def normalized(text):
    clean = LEX.sub(lambda m: m[1] or " ", text)
    return "\n".join(line.strip() for line in clean.splitlines() if line.strip())


def local_sites(path, source, patterns):
    counts = defaultdict(int)
    for pattern in patterns:
        for match in pattern.finditer(source):
            start = source.rfind(";", 0, match.start()) + 1
            end = source.find(";", match.end())
            if pattern is DYNAMIC_SQL and "REVOKE " in source[start:match.start()].upper():
                # FROM names the grantee here, not a table.
                continue
            statement = " ".join(source[start:end if end >= 0 else None].split())
            expression = " ".join(source[match.start():].split("\n", 1)[0].split())
            digest = sha256(f"{path}\n{statement}\n{expression}".encode()).hexdigest()
            counts[digest] += 1
            yield expression, digest, counts[digest]


def extract(root):
    paths = dict(files(root, SOURCES))
    owners = {p: owner(p) for p in paths}
    sources = {p: normalized(f.read_text()) for p, f in paths.items() if f.suffix in {".java", ".sql", ".ts", ".vue"}}
    classes = {p[len("backend/src/main/java/"):-5].replace("/", "."): p
               for p in paths if p.startswith(JAVA) and p.endswith(".java")}
    tables = {t.lower() for p, src in sources.items() if p.endswith(".sql")
              for t in re.findall(r'(?i)\bcreate\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?"?(\w+)', src)}
    refs = defaultdict(set)
    sites = []
    callers = defaultdict(set)
    for path, source in sources.items():
        consumer = "reader." + owners[path]

        def add(cap, contract):
            if cap != owners[path]:
                refs[cap, consumer].add((path, contract))

        if path.endswith(".java"):
            body = re.sub(r"(?m)^\s*package\s+[\w.]+\s*;", "", source)
            for ref in JAVA_REF.findall(body):
                target = ref.rstrip(".")
                while target not in classes and "." in target:
                    target = target.rsplit(".", 1)[0]
                if target in classes:
                    callers[classes[target]].add(path)
                    add(owners[classes[target]], "java:" + ref)
                elif ref.endswith(".*") or any(n.startswith(ref + ".") for n in classes):
                    matches = [p for name, p in classes.items() if name.startswith(ref.rstrip("*").rstrip(".") + ".")]
                    require(matches, f"UNKNOWN Java package {path} {ref}")
                    for match in matches:
                        if ref.endswith(".*") and not re.search(r"\b" + re.escape(Path(match).stem) + r"\b", body):
                            continue
                        callers[match].add(path)
                        add(owners[match], "java:" + ref)
                else:
                    raise RuntimeError(f"UNKNOWN Java reference {path} {ref}")
        if path.endswith((".java", ".sql")):
            for token in TABLE.findall(source):
                name = token.lower()
                if name in tables:
                    add(domain(name) or "infra.dbpt", "sql:" + name)
            dynamic = [DYNAMIC_SQL, DYNAMIC_JAVA]
        else:
            for ref in TS_REF.findall(source):
                if ref in {"vue", "pinia", "vue-router"} or ref.startswith(("@vue/", "pdfjs-dist")):
                    continue
                base = root / FRONT / ref[2:] if ref.startswith("@/") else paths[path].parent / ref
                target = os.path.relpath(base, root)
                resolved = next((target + suffix for suffix in ("", ".ts", ".vue", "/index.ts")
                                 if target + suffix in owners), None)
                require(resolved, f"UNKNOWN TS import {path} {ref}")
                callers[resolved].add(path)
                add(owners[resolved], "ts:" + ref)
            dynamic = [DYNAMIC_WEB]
        for route in ROUTE.findall(source):
            add(domain(route[5:]) or "infra.security", "api:" + route)
        for expression, digest, occurrence in local_sites(path, source, dynamic):
            upstream = sorted(dynamic_inputs(path) - {owners[path]})
            require(upstream, "UNKNOWN dynamic input " + path)
            for cap in upstream:
                add(cap, "dynamic:" + digest)
            sites.append(dict(path=path, expression=expression, sha256=digest, occurrence=occurrence,
                              producers=upstream, consumers=[consumer],
                              edges=[edge_id(cap, consumer) for cap in upstream]))
    for flow, (producers, consumers) in FLOWS.items():
        for a in producers:
            for b in consumers:
                refs[a, b].update((p, "flow:" + flow) for p, cap in owners.items() if cap == b)
    return owners, refs, sites, {p: sorted(v) for p, v in callers.items()}


def edge_id(a, b):
    return (a + "-to-" + b).lower()


def snapshot(root, folders):
    result = {}
    for path, file in files(root, folders):
        content = file.read_bytes()
        if folders == SOURCES and file.suffix in {".java", ".ts", ".vue", ".sql"}:
            content = normalized(content.decode()).encode()
        result[path] = sha256(content).hexdigest()
    return result


def cases(data):
    for suite in data["classes"]:
        for item in suite["cases"]:
            yield suite["fqcn"], item


def tags(data, graph, root):
    valid = set.intersection(*({x["id"] for x in read(root, name)["features"]}
                               for name in ("effective-feature-scope", "feature-delivery-status")))
    require(data.get("infraCapabilities") == INFRA, "Invalid infrastructure whitelist")
    valid.update(INFRA)
    edges = {e["edgeId"] for e in graph["edges"]}
    for name, item in cases(data):
        key = item["caseId"]
        require(isinstance(item.get("capability"), str) and item["capability"] in valid, "Unknown capability " + key)
        require(isinstance(item.get("layer"), str) and item["layer"] in {"pure", "pg", "spring", "chrome"}, "Invalid layer " + key)
        risk = item.get("risk")
        require(isinstance(risk, list) and risk and all(isinstance(r, str) for r in risk) and len(set(risk)) == len(risk)
                and set(risk) <= HIGH | {"precision", "basic"}
                and ("basic" not in risk or (risk == ["basic"] and item["layer"] == "pure")),
                "Invalid risk " + key)
        links = item.get("edges")
        require(isinstance(links, list) and all(isinstance(e, str) for e in links) and len(set(links)) == len(links) and set(links) <= edges,
                "Unknown edge " + key)
        if not links:
            require(isinstance(item.get("leafReason"), str) and item["leafReason"].strip(), "Missing leafReason " + key)


def flows(data):
    result = {name: {"edges": sorted(edge_id(a, b) for a in src for b in dst)}
              for name, (src, dst) in FLOWS.items()}
    result["tenant-grants-routing-backup"]["downstreamTestIds"] = sorted(
        item["caseId"] for _, item in cases(data) if item["layer"] == "pg")
    return result


def test_subjects(root, data, owners):
    """Explicit Java references include package-private subjects and test mocks."""
    files_by_name = defaultdict(set)
    for path in owners:
        if path.endswith(".java"):
            files_by_name[Path(path).stem].add(path)
    result = defaultdict(set)
    for suite in data["classes"]:
        name = suite["fqcn"]
        source = normalized((root / TEST / (name.replace(".", "/") + ".java")).read_text())
        for token in set(re.findall(r"\b[A-Z]\w+\b", source)):
            for path in files_by_name[token]:
                result[path].add(name)
    return {path: sorted(tests) for path, tests in sorted(result.items())}


def downstream(data, consumer, paths, subjects):
    # Reader edges cover the consuming integration capability and the actual
    # Java subjects. A pure test of a different class in that package is not
    # evidence for a reader (e.g. a PDF query is not a quantity policy).
    tests = {name for path in paths for name in subjects.get(path, [])}
    cap = consumer.removeprefix("reader.")
    return sorted(c["caseId"] for name, c in cases(data)
                  if name in tests or (c["capability"] == cap and
                                       (consumer == cap or c["layer"] == "pg")))


def validate(root, data, graph):
    tags(data, graph, root)
    tests = snapshot(root, [TEST])
    for path in sorted(tests.keys() | graph["testSources"].keys()):
        require(tests.get(path) == graph["testSources"].get(path), "Unregistered test source or method drift: " + path)
    owners, refs, sites, callers = extract(root)
    declared = graph["ownership"]
    for path in sorted(owners.keys() | declared.keys()):
        require(owners.get(path) == declared.get(path), "Unowned or renamed path " + path)
    actual = snapshot(root, SOURCES)
    index = {c["caseId"]: c for _, c in cases(data)}
    members = defaultdict(set)
    for key, item in index.items():
        members[item["capability"]].add(key)
    for entry in data["classes"]:
        path = TEST + entry["fqcn"].replace(".", "/") + ".java"
        require(path in tests, "Missing test source " + path)
        source = (root / path).read_text()
        if re.search(r"@(?:[\w.]+\.)?SpringBootTest\b|extends\s+BomTestFixture\b|new\s+DriverManagerDataSource\b", source):
            require(all(case["layer"] == "pg" for case in entry["cases"]), "PG layer required " + path)
    subjects = test_subjects(root, data, owners)
    require(subjects == graph["testSubjects"], "UNKNOWN test subject drift")
    registered = {}
    links = defaultdict(set)
    for edge in graph["edges"]:
        a, b = edge["producer"], edge["consumer"]
        key = edge_id(a, b)
        require(key == edge["edgeId"] and (a, b) not in registered and a != b, "UNKNOWN invalid edge " + key)
        registered[a, b] = edge
        require(members[a] and sorted(members[a]) == edge["upstreamTestIds"], "Invalid producers " + key)
        expected = downstream(data, b, edge["sourcePaths"], subjects)
        require(expected and expected == edge["downstreamTestIds"], "Invalid consumers " + key)
        for test in members[a] | set(expected):
            links[test].add(key)
    for key, item in index.items():
        require(links[key] == set(item["edges"]), "Incomplete edge tags " + key)
    # The file fingerprint is deliberately checked AFTER independent extraction:
    # report a new literal dependency even if this file has dynamic queries too.
    for pair, evidence in refs.items():
        edge = registered.get(pair, {})
        recorded = set(map(tuple, edge.get("contractFields", [])))
        for path, contract in sorted(evidence - recorded):
            if not contract.startswith("dynamic:"):
                raise RuntimeError(f"Unregistered dependency {path} {contract}")
    require(graph["coreFlows"] == flows(data), "Incomplete core flows")
    edge_ids = {edge["edgeId"] for edge in registered.values()}
    for flow in graph["coreFlows"].values():
        require(set(flow["edges"]) <= edge_ids, "Missing core edge")
    expected = graph["dynamicSites"]
    for i in range(max(len(expected), len(sites))):
        live = sites[i] if i < len(sites) else None
        old = expected[i] if i < len(expected) else None
        if live != old:
            point = live or old
            raise RuntimeError(f"UNKNOWN dynamic site drift {point['path']}:{point['sha256']}")
        require(set(live["edges"]) <= edge_ids, "UNKNOWN dynamic edge")
    for pair, edge in registered.items():
        evidence = refs.get(pair, set())
        require(evidence and sorted(map(list, evidence)) == edge["contractFields"]
                and sorted({p for p, _ in evidence}) == edge["sourcePaths"], "UNKNOWN stale edge " + edge["edgeId"])
    require(callers == graph["callers"], "UNKNOWN caller drift")
    require(set(refs) == set(registered), "UNKNOWN missing edge")
    for path in sorted(actual.keys() | graph["sourceDigests"].keys()):
        require(actual.get(path) == graph["sourceDigests"].get(path), "UNKNOWN source drift " + path)
    return len(owners), len(refs), len(sites)


def select(data, graph, key):
    filters = graph["filters"]
    for name, seeds in filters.items():
        require(ID.fullmatch(name) and isinstance(seeds, list) and seeds
                and all(isinstance(x, str) for x in seeds), "Empty or invalid filter " + name)
    require(key in filters, "Unknown filter " + key)
    rows = list(cases(data))
    caps = set(filters[key])
    require(caps <= {c["capability"] for _, c in rows}, "Unknown filter capability")
    selected = set()
    # Reach contracts and individual call sites forward only. A changed
    # consumer file propagates to callers of THAT file, not its whole module.
    reached = set(caps)
    callers = graph.get("callers", {})
    owners = graph.get("ownership", {})
    paths = set()
    while True:
        before = len(reached), len(paths)
        paths.update(path for path, cap in owners.items() if cap in reached)
        for edge in graph["edges"]:
            if edge["producer"] in reached:
                reached.add(edge["consumer"])
                paths.update(edge.get("sourcePaths", []))
        for path in list(paths):
            paths.update(callers.get(path, []))
        if before == (len(reached), len(paths)):
            break
    covered = {owners[path] for path in paths}
    selected.update(name for name, c in rows if c["capability"] in reached
                    or (c.get("layer") == "pg" and c["capability"] in covered))
    for path in paths:
        selected.update(graph.get("testSubjects", {}).get(path, []))
    direct = {test for edge in graph["edges"] if edge["producer"] in reached
              for side in ("upstreamTestIds", "downstreamTestIds") for test in edge.get(side, [])}
    selected.update(name for name, c in rows if c.get("caseId") in direct)
    # A suite selected for coverage is not itself a change. Never feed its
    # unrelated methods or risk tags back into the producer graph.
    if caps & {"infra.dbpt", "infra.security"}:
        selected.update(name for name, c in rows if c["layer"] == "pg")
    if caps & {"F098", "F041", "F093"}:
        selected.update(name for name, c in rows if {"tx", "lock"}.intersection(c["risk"]))
    require(selected, "Empty selection")
    # Platform post-checks still require a real Spring bootstrap for pure-only
    # filters. This infrastructure prerequisite is not a changed capability.
    selected.add("com.jdy.erp.JdyErpApplicationTests")
    return selected


def preflight(args, env, root=ROOT, drill=False):
    key = arguments(args, env, drill)
    if __package__:
        from . import test_catalog
    else:
        import test_catalog
    test_catalog.load_catalog(root / "config/test-catalog.json")
    data, graph = read(root, "test-catalog"), read(root, "test-edges")
    counts = validate(root, data, graph)
    require(isinstance(graph["filters"], dict) and graph["filters"], "Missing filter whitelist")
    for name in graph["filters"]:
        select(data, graph, name)
    return select(data, graph, key) if key else None, counts


def guard(args, env, root=ROOT, drill=False):
    try:
        return preflight(args, env, root, drill)
    except (RuntimeError, ValueError, OSError, KeyError, TypeError, AttributeError) as error:
        fail(error)


if __name__ == "__main__":
    selected, counts = guard(sys.argv[1:], os.environ)
    print(json.dumps(dict(paths=counts[0], edges=counts[1], dynamicSites=counts[2], unowned=0,
                          unregistered=0, selected=sorted(selected) if selected else "full")))
