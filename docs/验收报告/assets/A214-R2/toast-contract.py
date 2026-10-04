"""Offline pure fixtures; extract only actual need/validate_catalog declarations."""
import ast
import copy
import hashlib
import json
from pathlib import Path
p = Path('/Users/linzhenyue/Projects/JDY 推理补完/scripts/recover-a142-58b21f11.py')
raw = p.read_bytes()
tree = ast.parse(raw)
nodes = [n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name in ('need', 'validate_catalog')]
assert len(nodes) == 2
schema = 'tenant_r6_a142_main_5835f6d90ac7aa9a'
tables = ('sys_account_set', 'sys_permission', 'sys_role', 'sys_user_account_set')
scope = {'SCHEMA': schema, 'PUBLIC_DELETES': tables}
exec(compile(ast.Module(body=nodes, type_ignores=[]), '<extracted-catalog-validator>', 'exec'), scope)
validate = scope['validate_catalog']
dep = {'classid': '1259', 'objid': '957271', 'objsubid': 0,
       'refclassid': '1259', 'refobjid': '957268', 'refobjsubid': 0, 'deptype': 'i',
       'object': {'type':'toast table','schema':'pg_toast','name':'pg_toast_957268','identity':'pg_toast.pg_toast_957268'},
       'referenced': {'type':'table','schema':schema,'name':'sys_list_filter_preset','identity':schema+'.sys_list_filter_preset'}}
fixture = {'deleteTables': [dict(name=t,kind='r',**{k:False for k in ('rls','forceRls','triggers','rules','inheritance','policies')}) for t in sorted(tables)],
           'eventTriggers': [], 'namespaceObjects': {'functions':[], 'relations': [['957268','sys_list_filter_preset','r','957271'],['957280','another_table','r','957281']]},
           'dependencies': [dep]}
checks=[]
validate(copy.deepcopy(fixture));checks.append('correct-owned-toast-accepted')
def reject(name, mutate):
    value=copy.deepcopy(fixture);mutate(value)
    try: validate(value)
    except RuntimeError: checks.append(name)
    else: raise AssertionError(name)
for name, field, bad in [('wrong-parent','refobjid','957280'),('wrong-toast-oid','objid','957272'),
                         ('wrong-dependency-kind','deptype','a'),('wrong-object-class','classid','1247'),
                         ('wrong-reference-class','refclassid','1247'),('wrong-object-subid','objsubid',1),
                         ('wrong-reference-subid','refobjsubid',1)]:
    reject(name, lambda v,f=field,b=bad:v['dependencies'][0].__setitem__(f,b))
for name, section, field, bad in [('wrong-object-type','object','type','table'),
                                ('wrong-object-name','object','name','pg_toast_957280'),
                                ('wrong-object-identity','object','identity','pg_toast.pg_toast_957280'),
                                ('wrong-reference-schema','referenced','schema','public'),
                                ('wrong-reference-type','referenced','type','index'),
                                ('wrong-reference-name','referenced','name','another_table'),
                                ('wrong-reference-identity','referenced','identity',schema+'.another_table')]:
    reject(name, lambda v,s=section,f=field,b=bad:v['dependencies'][0][s].__setitem__(f,b))
reject('nonordinary-parent',lambda v:v['namespaceObjects']['relations'][0].__setitem__(2,'i'))
reject('unbound-toast',lambda v:v['namespaceObjects']['relations'][0].__setitem__(3,'0'))
reject('changed-parent-toast-link',lambda v:v['namespaceObjects']['relations'][0].__setitem__(3,'957999'))
reject('legacy-three-column-relation',lambda v:v['namespaceObjects']['relations'][0].pop())
reject('duplicate-parent-oid',lambda v:v['namespaceObjects']['relations'].append(v['namespaceObjects']['relations'][0][:]))
reject('external-schema-remains-refused',lambda v:v['dependencies'][0]['object'].__setitem__('schema','unrelated'))
reject('extension-membership-remains-refused',lambda v:v['dependencies'][0].__setitem__('deptype','e'))
print(json.dumps({'ok':True,'offlineOnly':True,'realIOExecuted':False,'fixtureOnly':True,'checks':checks,'count':len(checks),'scriptSha256':hashlib.sha256(raw).hexdigest()},indent=2))
