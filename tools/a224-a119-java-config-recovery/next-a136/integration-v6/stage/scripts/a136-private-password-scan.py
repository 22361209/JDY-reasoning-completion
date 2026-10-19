"""Future approved private boundary. No authentication or password submission.

The human supplies three existing test values in a 0600 JSON list. The native
owner sends exact fixture log JSON through stdin. Only booleans leave this process.
Offline contracts may invoke it only with explicitly synthetic test values.
"""
import json, os, pathlib, stat, sys

def main():
    source = pathlib.Path(sys.argv[1])
    if not source.is_absolute() or any(p.is_symlink() for p in [source,*source.parents]):
        raise ValueError('A136_PRIVATE_SCANNER_PATH')
    before=source.stat()
    if not stat.S_ISREG(before.st_mode) or stat.S_IMODE(before.st_mode)!=0o600 or before.st_uid!=os.getuid() or before.st_nlink!=1 or before.st_size>16384:
        raise ValueError('A136_PRIVATE_SCANNER_FILE')
    with source.open('rb') as stream:
        values=json.load(stream)
    after=source.stat()
    if (before.st_dev,before.st_ino,before.st_mtime_ns,before.st_size)!=(after.st_dev,after.st_ino,after.st_mtime_ns,after.st_size):
        raise ValueError('A136_PRIVATE_SCANNER_CHANGED')
    if not isinstance(values,list) or len(values)!=3 or not all(isinstance(v,str) and v for v in values):
        raise ValueError('A136_THREE_PRIVATE_VALUES_REQUIRED')
    raw=sys.stdin.buffer.read(4*1024*1024+1)
    if len(raw)>4*1024*1024: raise ValueError('A136_PRIVATE_LOG_LIMIT')
    rows=json.loads(raw)
    if not isinstance(rows,list) or not rows: raise ValueError('A136_PRIVATE_LOGS_REQUIRED')
    # Compare both decoded values and JSON escaping, so Unicode/quotes cannot
    # accidentally evade the original JSON-string scan.
    texts=[]
    def collect(value):
        if isinstance(value,str): texts.append(value)
        elif isinstance(value,dict):
            for k,v in value.items(): texts.append(k);collect(v)
        elif isinstance(value,list):
            for v in value:collect(v)
    collect(rows)
    serialized=json.dumps(rows,ensure_ascii=False,separators=(',',':'))
    serialized=serialized.lower()
    texts=[text.lower() for text in texts]
    absent=[v.lower() not in serialized and not any(v.lower() in text for text in texts) for v in values]
    markers=[m not in serialized.lower() for m in ['password_hash','session_token','webhook_secret']]
    print(json.dumps({'passwordCount':3,'passwordValuesAbsent':absent,'fixedMarkersAbsent':markers,'checkedRows':len(rows)}))

if __name__=='__main__':
    try:main()
    except BaseException:
        print('A136_PRIVATE_SCAN_FAILED',file=sys.stderr);sys.exit(1)
