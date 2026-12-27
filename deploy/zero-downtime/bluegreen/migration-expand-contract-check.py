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
            escaped = (quote == "'" and i > 0 and sql[i-1] in "eE"
                       and (i < 2 or not (sql[i-2].isalnum() or sql[i-2] in "_$")))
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
    "constraint": r"\bSET NOT NULL\b",
    "blocking index": r"\bCREATE (?:UNIQUE )?INDEX\b(?! CONCURRENTLY\b)",
    "exclusive operation": r"\b(?:REINDEX|CLUSTER|LOCK TABLE|VACUUM [^;]*?\bFULL)\b",
    "stored expression": r"\bGENERATED [^;]*?\bSTORED\b",
    "volatile default": (r"\bDEFAULT [^;]*?\b(?:GEN_RANDOM_UUID|RANDOM|CLOCK_TIMESTAMP|TIMEOFDAY|NOW|"
                         r"STATEMENT_TIMESTAMP|TXID_CURRENT|TRANSACTION_TIMESTAMP|NEXTVAL|SETVAL|"
                         r"UUID_GENERATE_V[14]|UUIDV[47]|PG_CURRENT_XACT_ID|GEN_RANDOM_BYTES) \("),
    "null default": r"\bDEFAULT (?:\( )*NULL\b",
    "manual review": (r"\b(?:DO(?! (?:NOTHING|UPDATE)\b)|EXECUTE|CALL|FUNCTION|PROCEDURE|"
                      r"CASCADE|DELETE|REVOKE|PREPARE)\b"),
}


def table_clauses(words):
    """Only outer commas separate ALTER TABLE actions, including after CHECK."""
    stack, clause = [], []
    first, alter = True, False
    for word in [*words, ";"]:
        if word in ("(", "["):
            stack.append(")" if word == "(" else "]")
        elif word in (")", "]"):
            if not stack or stack.pop() != word:
                raise ValueError("unbalanced DDL")
        if not stack and word in (",", ";"):
            if first:
                alter = clause[:2] == ["ALTER", "TABLE"]
            if alter:
                yield clause
            clause = []
            first = word == ";"
        else:
            clause.append(word)
    if stack:
        raise ValueError("unbalanced DDL")


def unsafe_add(clause):
    # Collapse each nested expression so CHECK (x IS NOT NULL) does not
    # become a column constraint. Preserve a literal DEFAULT ((NULL)).
    outer, depth = [], 0
    for i, token in enumerate(clause):
        if token in ("(", "["):
            if not depth:
                start = i
            depth += 1
        elif token in (")", "]"):
            depth -= 1
            if not depth:
                expr = [x for x in clause[start:i+1] if x not in ("(", ")")]
                outer.append("NULL" if expr == ["NULL"] else "EXPR")
        elif not depth:
            outer.append(token)
    if "ADD" not in outer:
        return False
    action = outer[outer.index("ADD") + 1:]
    text = " ".join(action)
    if re.search(r"\b(?:UNIQUE|PRIMARY KEY|EXCLUDE)\b", text):
        return True
    if re.search(r"\b(?:CHECK|FOREIGN KEY|REFERENCES|CONSTRAINT)\b", text) and not text.endswith("NOT VALID"):
        return True
    if not any(a == "NOT" and b == "NULL" for a, b in zip(action, action[1:])):
        return False
    if "DEFAULT" not in action:
        return True
    value = action[action.index("DEFAULT") + 1:]
    return not value or value[0] == "NULL"


def findings(sql):
    words = list(tokens(sql))
    stream = " ".join(words)
    issues = [kind for kind, pattern in RULES.items() if re.search(pattern, stream)]
    for clause in table_clauses(words):
        if unsafe_add(clause) and "constraint" not in issues:
            issues.append("constraint")
    return issues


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
