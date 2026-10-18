import importlib.util,pathlib,hashlib,json,datetime
HELPER_SHA='5881cd178095ef9847aa8c5c5456a8ad9656909449832b6c7e60cadcfa7e56fd'
LOG_SHA='af8eec71aad6bc28ff7c6b18adad4ca6297e969daea220197d35cfcc6b9ab2ed'
OUT=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a119-ui-20261019-0308/evidence/backend-property-diagnostic.json')
def classify(raw):
 assert isinstance(raw,bytes) and len(raw)<=4*1024*1024
 text=raw.decode('utf-8','replace')
 return {'PASSWORD_RESET_PROPERTIES':text.count('PasswordResetRequestProperties'),'REDIS_CONNECT_TIMEOUT_NONPOSITIVE':text.count('redisConnectTimeout 必须大于 0')}
def main():
 p=pathlib.Path(__file__).with_name('backend-start-projection.py');assert hashlib.sha256(p.read_bytes()).hexdigest()==HELPER_SHA
 spec=importlib.util.spec_from_file_location('a119_fixed_backend',p);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
 before=m.observed();raw=m.command(['logs','--timestamps=false',m.CID]);assert hashlib.sha256(raw).hexdigest()==LOG_SHA;after=m.observed();assert before==after
 result={'schema':'A119_EXACT_PROPERTY_MARKER_V1','observedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'containerId':m.CID,'logSha256':LOG_SHA,'logBytes':len(raw),'fixedMarkers':classify(raw),'samePriorLogBytesVerified':True,'rawContentExported':False,'mutations':0,'newBackendStarts':0,'baseHelperSha256':HELPER_SHA,'helperSha256':hashlib.sha256(pathlib.Path(__file__).read_bytes()).hexdigest()}
 with OUT.open('x') as f:json.dump(result,f,indent=2);f.write('\n')
 print(json.dumps({'status':'FIXED_PROPERTY_DIAGNOSTIC_WRITTEN','output':str(OUT)}))
if __name__=='__main__':
 try:main()
 except BaseException:raise SystemExit('A119_PROPERTY_DIAGNOSTIC_REFUSED')
