"""Conservative PostgreSQL migration lint. Never connects to a database."""
import argparse
import hashlib
from pathlib import Path
import re

DOLLAR = re.compile(r"\$(?:[a-zA-Z_]\w*)?\$")


def tokens(sql):
    i = 0
    while i < len(sql):
        if sql.startswith("--", i):
            i = sql.find("\n", i)
            if i == -1:
                break
        elif sql.startswith("/*", i):
            depth = 1
            i += 2
            while depth:
                if i >= len(sql):
                    raise ValueError("unterminated comment")
                if sql.startswith("/*", i):
                    depth += 1
                    i += 2
                elif sql.startswith("*/", i):
                    depth -= 1
                    i += 2
                else:
                    i += 1
        elif sql[i] in "'\"":
            quote = sql[i]
            escaped = quote == "'" and i > 0 and sql[i-1] in "eE"
            i += 1
            while i < len(sql):
                if sql.startswith(quote * 2, i) or (escaped and sql[i] == "\\"):
                    i += 2
                elif sql[i] == quote:
                    i += 1
                    break
                else:
                    i += 1
            else:
                raise ValueError("unterminated quote")
            yield "IDENT" if quote == '"' else "STRING"
        elif m := DOLLAR.match(sql, i):
            end = sql.find(m[0], i + len(m[0]))
            if end < 0:
                raise ValueError("unterminated dollar quote")
            i = end + len(m[0])
            yield "BODY"
        elif sql[i].isalnum() or sql[i] == "_":
            start = i
            while i < len(sql) and (sql[i].isalnum() or sql[i] in "_$"):
                i += 1
            yield sql[start:i].upper()
        else:
            if not sql[i].isspace():
                yield sql[i]
            i += 1


RULES = {
    "drop/rename": r"\b(DROP|RENAME|TRUNCATE)\b",
    "column type": r"\bALTER (?:COLUMN )?\w+ (?:SET DATA )?TYPE\b",
    "constraint": r"\b(?:SET NOT NULL|ADD CONSTRAINT|ADD (?:COLUMN )?\w+ [^,;]*NOT NULL)\b",
    "manual review": r"\b(DO|EXECUTE|CALL|FUNCTION|PROCEDURE|CASCADE|DELETE|REVOKE|PREPARE)\b",
}


def findings(sql):
    stream = " ".join(tokens(sql))
    return [kind for kind, pattern in RULES.items() if re.search(pattern, stream)]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("files", nargs="+", type=Path, help="new Flyway SQL paths")
    parser.add_argument("--approved", action="append", default=[], metavar="SHA256:TICKET")
    args = parser.parse_args()
    approved = {}
    for item in args.approved:
        if not re.fullmatch(r"[a-f0-9]{64}:[A-Z][A-Z0-9]+-\d+", item):
            parser.error("invalid approval")
        approved[item[:64]] = item[65:]
    failed = False
    for path in args.files:
        data = path.read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        try:
            issues = findings(data.decode("utf-8-sig"))
        except ValueError as exc:
            print("BLOCK", path, exc)
            failed = True
            continue
        if not issues:
            print("PASS", path)
        elif digest in approved:
            print("WAIVED", path, approved[digest], digest, issues)
        else:
            print("BLOCK", path, digest, issues)
            failed = True
    return int(failed)


if __name__ == "__main__":
    raise SystemExit(main())
