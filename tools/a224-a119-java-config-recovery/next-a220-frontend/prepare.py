"""One fixed frontend inspection build; source-only preparation is not execution."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import signal
import stat
import sys

HERE=Path(__file__).resolve().parent
T=HERE.parent
E=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a220-20261019-1628/evidence')
WORK=Path('/private/tmp/a220-frontend-inspection-20261019')
DEPS=Path('/Users/linzhenyue/Projects/JDY 推理补完/frontend/node_modules')
DEP=E/'frontend-variant-DEPENDENCIES.json'
OUTPUT=E/'frontend-variant-MANIFEST.json'
NODE=Path('/opt/homebrew/Cellar/node/26.5.1/bin/node')
PYTHON=Path('/Users/linzhenyue/.local/share/uv/python/cpython-3.11.15-macos-aarch64-none/bin/python3.11')
CONFIGS=('package.json','package-lock.json','index.html','tsconfig.json','tsconfig.node.json','vite.config.ts')
CODE='A220_FRONTEND_VARIANT_REFUSED_RETAIN'


def require(value):
    if not value:raise RuntimeError(CODE)


def sig(s):return tuple(getattr(s,k) for k in ('st_dev','st_ino','st_mode','st_uid','st_nlink','st_size','st_mtime_ns','st_ctime_ns'))


def canonical(p):
    p=Path(p);require(p.is_absolute() and p.resolve()==p and not any(x.is_symlink() for x in (p,*p.parents)));return p


def data(p):
    p=canonical(p);before=p.lstat();require(stat.S_ISREG(before.st_mode))
    fd=os.open(p,os.O_RDONLY|os.O_NOFOLLOW)
    try:
        require(sig(os.fstat(fd))==sig(before));parts=[]
        while True:
            part=os.read(fd,1048576)
            if not part:break
            parts.append(part)
        require(sig(before)==sig(os.fstat(fd))==sig(p.lstat()));return b''.join(parts)
    finally:os.close(fd)


def pin(p):
    b=data(p);return {'path':str(p),'realpath':str(p),'sha256':hashlib.sha256(b).hexdigest(),'bytes':len(b)}


def read(p):
    def unique(items):
        d={}
        for k,v in items:require(k not in d);d[k]=v
        return d
    return json.loads(data(p),object_pairs_hook=unique,parse_constant=lambda _:require(False))


def verify(row):require(pin(row['path'])==row)


def put(p,value):
    fd=os.open(p,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,'w') as f:json.dump(value,f,ensure_ascii=False,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
    fd=os.open(p.parent,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
    try:os.fsync(fd)
    finally:os.close(fd)


def rel(value):
    require(type(value) is str and value and not Path(value).is_absolute() and '..' not in Path(value).parts and str(Path(value))==value)
    require(not any(x.startswith('.env') for x in Path(value).parts));return value


def changed_config(content):
    require(content.count(b'vue()')==1)
    return content.replace(b'vue()',b'vue({features:{prodDevtools:true}})')


def validate_output_contract(files,meta):
    require(type(files) is list and len(files)>0 and set(meta)=={'kind','fileCount','outputs'} and meta['kind']=='VITE_ACTUAL_OUTPUT_META')
    names={rel(row['relative']) for row in files};require(len(names)==len(files) and 'index.html' in names)
    require(type(meta['fileCount']) is int and meta['fileCount']==len(files) and len(meta['outputs'])==len(files))
    declared=[]
    for row in meta['outputs']:
        require(set(row)=={'relative','type','references'} and row['type'] in ('asset','chunk') and type(row['references']) is list)
        declared.append(rel(row['relative']))
        for reference in row['references']:require(rel(reference) in names)
    require(len(set(declared))==len(declared) and set(declared)==names)
    return {'fileCount':len(files),'fullOutputTreeMatchesViteMeta':True,'declaredViteReferencesPresent':True,'resourceClosureReviewRequired':True}


def dependency_tree():
    canonical(DEPS);files=[];aliases=[];directories=[];metadata={}
    for base,dirs,names in os.walk(DEPS,followlinks=False):
        base=Path(base);directories.append(str(base.relative_to(DEPS)) if base!=DEPS else '')
        metadata[str(base)]=sig(base.lstat())
        for name in sorted(dirs+names):
            p=base/name;r=rel(str(p.relative_to(DEPS)));metadata[str(p)]=sig(p.lstat())
            if p.is_symlink():
                target=p.resolve();require(target.is_relative_to(DEPS));kind='directory' if target.is_dir() else 'file';require(target.is_dir() or target.is_file())
                aliases.append({'relative':r,'linkTarget':os.readlink(p),'resolvedRelative':str(target.relative_to(DEPS)),'kind':kind})
            elif p.is_file():files.append({'relative':r,**pin(p)})
            else:require(p.is_dir())
    return {'files':sorted(files,key=lambda v:v['relative']),'aliases':sorted(aliases,key=lambda v:v['relative']),'directories':sorted(directories)},metadata


def dependencies(expected_sha):
    require(len(expected_sha)==64 and all(c in '0123456789abcdef' for c in expected_sha))
    p=pin(DEP);require(p['sha256']==expected_sha);d=read(DEP)
    require(set(d)=={'schemaVersion','task','kind','sourceRoot','files','aliases','directories'} and d['schemaVersion']==1 and d['task']=='A220' and d['kind']=='A220_FIXED_FRONTEND_DEPENDENCIES' and d['sourceRoot']==str(DEPS))
    for row in d['files']:
        require(set(row)=={'relative','path','realpath','sha256','bytes'} and row['path']==str(DEPS/rel(row['relative'])) and row['realpath']==row['path'])
    for row in d['aliases']:require(set(row)=={'relative','linkTarget','resolvedRelative','kind'} and row['kind'] in ('file','directory') and rel(row['relative']) and rel(row['resolvedRelative']))
    current,metadata=dependency_tree();require(all(d[k]==current[k] for k in current))
    require(all(r['resolvedRelative'] in {f['relative'] for f in d['files']} for r in d['aliases'] if r['kind']=='file'))
    return p,d,metadata


def main(args):
    require(sys.flags.isolated and sys.flags.dont_write_bytecode and sys.flags.no_site)
    require(Path(sys.executable).resolve()==PYTHON)
    require(len(args)==2 and args[0]=='--prepare-build');os.umask(0o077)
    inputs=read(HERE/'INPUTS-r2.json');require(inputs['kind']=='A220_FRONTEND_INSPECTION_SOURCE_INPUTS' and inputs['sourceFiles']==190)
    for p in inputs['toolAndControllerPins']:verify(p)
    pairs=inputs['sourcePairs'];require(len(pairs)==190 and len({p['relative'] for p in pairs})==190)
    for row in pairs:
        rel(row['relative']);verify(row['source']);verify(row['acceptedComparison']);require(row['source']['sha256']==row['acceptedComparison']['sha256'])
    dep_pin,dep,dep_metadata=dependencies(args[1]);require(not os.path.lexists(WORK) and not os.path.lexists(OUTPUT))
    os.mkdir(canonical(WORK),0o700);os.mkdir(WORK/'tmp',0o700)
    put(WORK/'claim.json',{'status':'CONSUMED_NO_RETRY','sourceInputsPin':pin(HERE/'INPUTS-r2.json'),'dependencyManifestPin':dep_pin})
    prepared=[]
    for row in pairs:
        dst=WORK/row['relative'];require(dst.is_relative_to(WORK));dst.parent.mkdir(parents=True,exist_ok=True,mode=0o700)
        content=data(row['source']['path']);content=changed_config(content) if row['relative']=='vite.config.ts' else content
        with dst.open('xb') as f:f.write(content)
        prepared.append(pin(dst))
    os.symlink(str(DEPS),WORK/'node_modules',target_is_directory=True)
    config=next(p for p in pairs if p['relative']=='vite.config.ts');source_inputs_pin=pin(HERE/'INPUTS-r2.json')
    def final_check():
        require(pin(HERE/'INPUTS-r2.json')==source_inputs_pin and pin(DEP)==dep_pin)
        for row in pairs:verify(row['source']);verify(row['acceptedComparison'])
        for row in inputs['toolAndControllerPins']:verify(row)
        for row in prepared:verify(row)
        require(os.readlink(WORK/'node_modules')==str(DEPS) and not any(p.name.startswith('.env') for p in WORK.iterdir()))
        now,meta=dependency_tree();require(all(dep[k]==now[k] for k in now) and meta==dep_metadata)
    closed_module=importlib.util.spec_from_file_location('a220_reviewed_build_process',T/'next-a220-execution/launch.py')
    process=importlib.util.module_from_spec(closed_module);closed_module.loader.exec_module(process);process.PACKAGE=WORK
    def cancel(_n,_frame):process.CANCELLED=True;raise RuntimeError(CODE)
    prior={n:signal.signal(n,cancel) for n in (signal.SIGINT,signal.SIGTERM,signal.SIGHUP)}
    try:
        lifecycle=process.run_process([str(NODE),str(HERE/'build.mjs'),args[1]],{'HOME':'/Users/linzhenyue','PATH':'/usr/bin:/bin','LANG':'C.UTF-8','TMPDIR':str(WORK/'tmp')},WORK,600,final_check)
    finally:
        for n,h in prior.items():signal.signal(n,h)
    put(WORK/'process-result.json',lifecycle)
    require(lifecycle['childStarted'] and lifecycle['closed'] and lifecycle['exitCode']==0 and not lifecycle['failureCode'] and not lifecycle['cancelled'])
    final_check();dist=WORK/'dist';files=[];file_pins=[]
    for base,dirs,names in os.walk(dist,followlinks=False):
        require(all(not (Path(base)/n).is_symlink() for n in dirs+names))
        for n in names:
            p=Path(base)/n;r=rel(str(p.relative_to(dist)));v=pin(p);file_pins.append(v);files.append({'relative':r,'sha256':v['sha256']})
    files.sort(key=lambda r:r['relative']);file_pins.sort(key=lambda r:r['path'])
    put(WORK/'output-inventory.json',{'kind':'ACTUAL_FRONTEND_OUTPUT_INVENTORY','fileCount':len(files),'files':files,'filePins':file_pins,'businessAccepted':False})
    meta_pin=pin(WORK/'vite-output-meta.json');contract=validate_output_contract(files,read(meta_pin['path']))
    build_inputs=[pin(HERE/'INPUTS-r2.json'),dep_pin,meta_pin,*inputs['toolAndControllerPins'],*[r['source'] for r in pairs],*[r['acceptedComparison'] for r in pairs],*[{k:v for k,v in r.items() if k!='relative'} for r in dep['files']],*prepared]
    unique={}
    for p in build_inputs:
        require(p['path'] not in unique or unique[p['path']]==p);unique[p['path']]=p
    value={'schemaVersion':1,'task':'A220','kind':'A220_FRONTEND_INSPECTION_VARIANT','status':'BUILT_OUTPUT_PINNED_REFERENCE_REVIEW_REQUIRED','newArtifact':True,'buildRoot':str(WORK),'distDirectory':str(dist),'files':files,'filePins':file_pins,'buildInputPins':list(unique.values()),'dependencyManifestPin':dep_pin,'sourceInputsPin':source_inputs_pin,'sourceFiles':190,'sourceParity':True,'viteConfigBeforePin':config['source'],'viteConfigAfterPin':pin(WORK/'vite.config.ts'),'configurationDelta':'vue() -> vue({features:{prodDevtools:true}}) only','configLoader':'native','cacheDirectory':str(WORK/'.vite-cache'),'dependencyFilesUnchanged':True,'dependencyMetadataUnchanged':True,'noEnvFilesCopiedOrRead':True,'viteOutputMetaPin':meta_pin,**contract,'lifecycle':lifecycle,'businessAccepted':False,'actualBusinessRuns':0,'automaticRetries':0}
    put(OUTPUT,value);print(json.dumps({'status':value['status'],'manifestPin':pin(OUTPUT),'files':len(files),'actualBusinessRuns':0}))
    return 0


if __name__=='__main__':
    try:sys.exit(main(sys.argv[1:]))
    except SystemExit:raise
    except BaseException:
        print(json.dumps({'status':'REFUSED_RETAIN','code':CODE,'automaticRetry':False,'actualBusinessRuns':0}));sys.exit(1)
