"""One A105 R2 closed private psql receipt projection. Offline; no subprocess, DB or raw export."""
import os,pathlib,stat,json,re,hashlib,datetime,sys
E=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-a105-recovery-contract-20261020-1139/execution-r4/original/evidence')
RUN='6578f93929b54dbb8884d9b6dd047867'
J=pathlib.Path('/private/tmp/a224-a105-'+RUN+'/journal')
MAX=8*1024*1024
PREFIX=b'{"kind":"a105-psql-command-failure",'
def need(v):
 if not v:raise RuntimeError('CLOSED_PROJECTION_REFUSED')
def read(p):return json.loads(p.read_text())
def pin(p):
 b=p.read_bytes();return {'path':str(p),'sha256':hashlib.sha256(b).hexdigest(),'bytes':len(b)}
def put(p,v):
 fd=os.open(p,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
 with os.fdopen(fd,'w') as f:json.dump(v,f,ensure_ascii=False,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
def closed_file(p,size):
 s=p.lstat();need(stat.S_ISREG(s.st_mode) and stat.S_IMODE(s.st_mode)==0o600 and s.st_uid==os.getuid() and s.st_nlink==1 and p.resolve()==p and s.st_size<=size)
 return s
def same(a,b):return all(getattr(a,k)==getattr(b,k) for k in ['st_dev','st_ino','st_size','st_mtime_ns','st_ctime_ns','st_nlink','st_mode','st_uid'])

def project_public_words(message,vocabulary):
 """Pure bounded lexer; every returned byte belongs to the pinned public closure."""
 identifiers=set(vocabulary['identifiers']);words=set(vocabulary['words']);tokens=[];truncated=False;i=0
 opaque_rx=re.compile(r'(?:[0-9A-Fa-f]{8}(?:-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}|[0-9A-Fa-f]{16,})(?![A-Za-z_0-9])');word_rx=re.compile(r'[A-Za-z_][A-Za-z_0-9$]*');number_rx=re.compile(r'[+-]?[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?')
 def emit(token):
  nonlocal truncated
  if token=='REDACTED' and tokens and tokens[-1]=='REDACTED':return True
  if len(tokens)>=64:truncated=True;return False
  if len(token.encode('utf-8'))>64:token='REDACTED'
  tokens.append(token);return True
 while i<len(message):
  c=message[i]
  if c.isspace():i+=1;continue
  if c in ('"',"'"):
   quote=c;j=i+1;closed=False
   while j<len(message):
    if message[j]=='\\':j+=2;continue
    if message[j]==quote:
     if j+1<len(message) and message[j+1]==quote:j+=2;continue
     closed=True;break
    j+=1
   inner=message[i+1:j] if closed else ''
   parts=inner.lower().split('.')
   known=quote=='"' and closed and re.fullmatch(r'[A-Za-z_][A-Za-z_0-9]{0,63}(?:\.[A-Za-z_][A-Za-z_0-9]{0,63})*',inner) and all(x in identifiers for x in parts)
   projected=['IDENT','(']+[x for pair in zip(parts,['.']*len(parts)) for x in pair][:-1]+[')'] if known else ['REDACTED']
   if not all(emit(x) for x in projected):break
   i=j+1 if closed else len(message);continue
  opaque=opaque_rx.match(message,i)
  if opaque:
   if not emit('REDACTED'):break
   i+=len(opaque[0]);continue
  word=word_rx.match(message,i)
  if word:
   value=word[0].lower()
   if not emit(value if value in words else 'REDACTED'):break
   i+=len(word[0]);continue
  number=number_rx.match(message,i)
  if number:
   if not emit('REDACTED'):break
   i+=len(number[0]);continue
  if message.startswith('::',i):token='::';i+=2
  elif c in '.,()=<>':token=c;i+=1
  else:token='REDACTED';i+=1
  if not emit(token):break
 return {'tokens':tokens,'truncated':truncated,'redactedRuns':tokens.count('REDACTED')}

def main():
 need(sys.flags.isolated and sys.flags.dont_write_bytecode and sys.flags.no_site and len(sys.argv)==1)
 scope=read(E/'PSQL-RECEIPT-SCOPE.json');review=read(E/'PSQL-RECEIPT-REVIEW.json')
 need(review['actualDiagnosticApproved'] is True and review['sourcePin']==pin(pathlib.Path(__file__).resolve()) and review['scopePin']==pin(E/'PSQL-RECEIPT-SCOPE.json'))
 for p in scope['inputPins']:need(pin(pathlib.Path(p['path']))==p)
 outer=read(E/'A105-OUTER-RESULT.json');need(outer['runId']==RUN and outer['status']=='FAILED_RETAIN' and all(outer['lifecycle'][k] for k in ['closed','childClosed','processGroupEmpty','outputDescriptorsClosed']))
 need(pin(pathlib.Path(scope['sourceFreezePin']['path']))==scope['sourceFreezePin'])
 for p in read(pathlib.Path(scope['sourceFreezePin']['path']))['files']:need(pin(pathlib.Path(p['path']))=={k:p[k] for k in ['path','sha256','bytes']})
 vocab=read(pathlib.Path(scope['vocabularyPin']['path']));need(pin(pathlib.Path(scope['vocabularyPin']['path']))==scope['vocabularyPin'])
 guards=set(scope['guardLiteralAllowlist']);need(len(guards)==37 and all(re.fullmatch('A105_[A-Z0-9_]+',g) for g in guards))
 st=J.lstat();need(stat.S_ISDIR(st.st_mode) and stat.S_IMODE(st.st_mode)==0o700 and st.st_uid==os.getuid() and J.resolve()==J)
 names=sorted(os.listdir(J));need(0<len(names)<=4096 and all(re.fullmatch('[0-9]{8}\.json',n) for n in names))
 put(E/'PSQL-RECEIPT-ATTEMPT.json',{'task':'A105','runId':RUN,'scopePin':pin(E/'PSQL-RECEIPT-SCOPE.json'),'attempts':1,'offline':True,'SQL':0,'nativeWrites':0,'rawExported':False})
 matched=[];prefixBytes=0
 for n in names:
  p=J/n;s=closed_file(p,64*1024*1024);fd=os.open(p,os.O_RDONLY|os.O_NOFOLLOW)
  try:
   need(same(s,os.fstat(fd)));prefix=os.read(fd,len(PREFIX));prefixBytes+=len(prefix)
   if prefix==PREFIX:matched.append((p,s))
   need(same(s,os.fstat(fd)) and same(s,p.lstat()))
  finally:os.close(fd)
 need(sorted(os.listdir(J))==names and same(st,J.lstat()) and len(matched)==1)
 p,prior=matched[0];s=closed_file(p,MAX);need(same(s,prior) and outer['lifecycle']['startedNs']<=s.st_mtime_ns<=outer['lifecycle']['endedNs']);fd=os.open(p,os.O_RDONLY|os.O_NOFOLLOW)
 try:
  need(same(s,os.fstat(fd)));parts=[];remaining=s.st_size
  while remaining:
   chunk=os.read(fd,min(65536,remaining));need(chunk);parts.append(chunk);remaining-=len(chunk)
  need(not os.read(fd,1) and same(s,os.fstat(fd)) and same(s,p.lstat()));found=[json.loads(b''.join(parts))]
 finally:os.close(fd)
 need(sorted(os.listdir(J))==names and same(st,J.lstat()))
 r=found[0];need(set(r)=={'kind','code','signal','closed','timedOut','out','err'} and r['kind']=='a105-psql-command-failure' and type(r['closed']) is bool and type(r['timedOut']) is bool)
 need(r['code'] is None or type(r['code']) is int and -255<=r['code']<=255);need(r['signal'] in [None,'SIGKILL','SIGTERM','SIGINT','SIGHUP'])
 need(type(r['out']) is str and type(r['err']) is str and len(r['out'].encode())+len(r['err'].encode())<=4*1024*1024)
 errors=[]
 for line in r['err'].splitlines():
  m=re.fullmatch(r'(?:psql:<stdin>:[0-9]+:)?\s*ERROR:\s+(.*)',line)
  if m:errors.append(m[1])
 message=errors[0] if len(errors)==1 else '';states={'P0001','42702','42703','42883','42804','22P02','23502','42601','40001','23503','23505','42P01'}
 m=re.fullmatch(r'([0-9A-Z]{5}):\s+(.*)',message);state=m[1] if m and m[1] in states else None
 if state:message=m[2]
 category='UNKNOWN';guard=message if message in guards else None
 if guard:category='ORIGINAL_RESTORE_GUARD'
 elif re.fullmatch(r'column reference "[A-Za-z_][A-Za-z_0-9]{0,62}" is ambiguous',message):category='PG_AMBIGUOUS_COLUMN'
 elif re.fullmatch(r'column "[A-Za-z_][A-Za-z_0-9.]{0,127}" does not exist',message):category='PG_UNDEFINED_COLUMN'
 elif message=='syntax error at end of input' or message.startswith('syntax error at or near "'):category='PG_SYNTAX_ERROR'
 elif message=='canceling statement due to statement timeout':category='PG_STATEMENT_TIMEOUT'
 elif message=='canceling statement due to lock timeout':category='PG_LOCK_TIMEOUT'
 elif message.startswith(('operator does not exist:','cannot cast type ')):category='PG_TYPE_MISMATCH'
 projected=project_public_words(message,vocab) if len(errors)==1 else {'tokens':[],'truncated':False,'redactedRuns':0}
 allowed=set(vocab['words'])|{'IDENT','REDACTED','.',',','(',')','::','=','<','>'};need(all(x in allowed and len(x.encode())<=64 for x in projected['tokens']) and len(projected['tokens'])<=64)
 v={'task':'A105','runId':RUN,'status':'CLOSED_RECEIPT_PROJECTED','scopePin':pin(E/'PSQL-RECEIPT-SCOPE.json'),'sourcePin':pin(pathlib.Path(__file__).resolve()),'journalEntries':len(names),'prefixBytesRead':prefixBytes,'matchingFailureReceipts':1,'psqlCode':r['code'],'psqlSignal':r['signal'],'psqlClosed':r['closed'],'psqlTimedOut':r['timedOut'],'stdoutUtf8Bytes':len(r['out'].encode()),'stderrUtf8Bytes':len(r['err'].encode()),'errorEntries':len(errors),'category':category,'originalGuard':guard,'structuredSqlstate':state,**projected,'restorationCommitOutcome':'UNKNOWN','restorationSuccessProven':False,'rollbackProven':False,'SQL':0,'nativeWrites':0,'rawRowsMessagesSqlCredentialsAndJournalsExported':False,'lastClassificationRound':True}
 put(E/'PSQL-RECEIPT-PROJECTION.json',v);print(json.dumps(v))
if __name__=='__main__':
 try:main()
 except BaseException:
  v={'task':'A105','status':'CLOSED_RECEIPT_PROJECTION_REFUSED','rawExported':False,'restorationCommitOutcome':'UNKNOWN','SQL':0,'nativeWrites':0}
  if not (E/'PSQL-RECEIPT-PROJECTION.json').exists():put(E/'PSQL-RECEIPT-PROJECTION.json',v)
  print(json.dumps(v));sys.exit(1)
