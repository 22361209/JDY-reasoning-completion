import assert from 'node:assert/strict';
import test from 'node:test';
import {backupDigestSql, exactOwnedInternalToastPredicate as predicate} from '../stage/scripts/a136-full-cas.mjs';

// Evaluate the actual finite SQL conjunction over nominal catalog values.
// PostgreSQL semantics and the retained owner are separately checked by the one read-only query.
function excludes(row) {
  return predicate.split(' AND ').every(term => {
    const match = /^([a-z]+\.[a-z]+)=(?:'([a-z_]+)'(?:::regclass)?|([a-z]+\.[a-z]+))$/.exec(term);
    assert(match, 'Unsupported predicate term');
    assert(Object.hasOwn(row, match[1]));
    if (match[3]) assert(Object.hasOwn(row, match[3]));
    return row[match[1]] === (match[3] ? row[match[3]] : match[2]);
  });
}

test('exact self TOAST is excluded while each non-exact relation remains', () => {
  assert(backupDigestSql('synthetic_owned').includes(`AND NOT (${predicate})`));
  const exact = {'d.deptype':'i','d.classid':'pg_class','d.refclassid':'pg_class','onsp.nspname':'pg_toast','owned.reltoastrelid':42,'outside.oid':42,'outside.relkind':'t'};
  const cases = [
    ['exact self TOAST', {}, true],
    ['different owned relation TOAST', {'owned.reltoastrelid':43}, false],
    ['normal dependency', {'d.deptype':'n'}, false],
    ['automatic dependency', {'d.deptype':'a'}, false],
    ['non relation dependent class', {'d.classid':'pg_proc'}, false],
    ['non relation referenced class', {'d.refclassid':'pg_proc'}, false],
    ['pg_catalog outside relation', {'onsp.nspname':'pg_catalog'}, false],
    ['outside user namespace', {'onsp.nspname':'other_tenant'}, false],
    ['non TOAST relation kind', {'outside.relkind':'r'}, false],
    ['different outside TOAST oid', {'outside.oid':44}, false]
  ];
  for (const [label, changes, expected] of cases) assert.equal(excludes({...exact,...changes}), expected, label);
  assert.equal(cases.length, 10);
});
