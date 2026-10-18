import json,hashlib,subprocess,pathlib,re,datetime
DOCKER='/opt/homebrew/Cellar/docker/29.6.0/bin/docker'
SOCKET='unix:///Users/linzhenyue/.docker/run/docker.sock'
DAEMON='1bce7378-0b88-44f3-b830-75868814963a'
CID='fe02759e85ffbd120bac76faca51fb23c5a691077593cb6f198921b54fd72228'
NAME='/a224-a119_ui-02a626b321de4470bc8be14029a14be3-a119-ui'
IMAGE='sha256:cff19e6215689161eb6162c11b86b0c60ddf802164f2eaf48d570f8fb79a36c5'
START='2026-10-18T19:33:35.036600254Z'
OUT=pathlib.Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a119-ui-20261019-0308/evidence/backend-start-diagnostic.json')
PATTERNS={
 'SPRING_STARTUP_FAILED':'Application run failed','FLYWAY_MIGRATION_FAILED':'Migration of schema',
 'DATABASE_AUTH_FAILED':'password authentication failed','DATABASE_CONNECTION_REFUSED':'Connection refused',
 'DATASOURCE_URL_MISSING':"'url' attribute is not specified",'JAR_ACCESS_FAILED':'Unable to access jarfile',
 'PERMISSION_DENIED':'Permission denied','CONFIG_BINDING_FAILED':'Binding to target',
 'PORT_IN_USE':'was already in use','UNRESOLVED_PROPERTY':'Could not resolve placeholder',
 'TEMP_DIR_FAILED':'Unable to create tempDir','BEAN_CREATION_EXCEPTION':'org.springframework.beans.factory.BeanCreationException',
 'UNSATISFIED_DEPENDENCY':'org.springframework.beans.factory.UnsatisfiedDependencyException',
 'POSTGRES_EXCEPTION':'org.postgresql.util.PSQLException','FLYWAY_VALIDATE_EXCEPTION':'FlywayValidateException',
 'ILLEGAL_STATE_EXCEPTION':'java.lang.IllegalStateException','ILLEGAL_ARGUMENT_EXCEPTION':'java.lang.IllegalArgumentException',
 'FILE_NOT_FOUND_EXCEPTION':'java.io.FileNotFoundException','ACCESS_DENIED_EXCEPTION':'java.nio.file.AccessDeniedException',
 'CONFIG_IMPORT_CHECK':'spring.config.import','REQUIRED_PASSWORD_RESET_SECRET':'password-reset',
}
SQLSTATES={'42P01','42703','42P07','23505','08001','08006','28P01','3D000','42501','42601','28000'}
def project(raw):
 assert isinstance(raw,bytes) and len(raw)<=4*1024*1024
 text=raw.decode('utf-8','replace')
 return {'logSha256':hashlib.sha256(raw).hexdigest(),'logBytes':len(raw),'matches':{code:text.count(literal) for code,literal in PATTERNS.items()},'sqlStates':sorted({m for m in re.findall(r'SQL State\s*:\s*([A-Z0-9]{5})',text) if m in SQLSTATES}),'matchedTextExported':False,'unknownMessagesExported':False}
def command(args):
 r=subprocess.run([DOCKER,'--host',SOCKET,*args],stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=15)
 assert r.returncode==0 and len(r.stdout)+len(r.stderr)<=4*1024*1024
 return r.stdout+b'\n'+r.stderr if args[0]=='logs' else r.stdout
FMT='{"id":{{json .Id}},"name":{{json .Name}},"image":{{json .Image}},"running":{{json .State.Running}},"exitCode":{{json .State.ExitCode}},"startedAt":{{json .State.StartedAt}},"finishedAt":{{json .State.FinishedAt}}}'
def observed():
 assert command(['info','--format','{{.ID}}']).decode().strip()==DAEMON
 row=json.loads(command(['inspect',CID,'--format',FMT]));assert row['id']==CID and row['name']==NAME and row['image']==IMAGE and row['startedAt']==START and row['running'] is False and row['exitCode']==1
 return row
def main():
 before=observed();raw=command(['logs','--timestamps=false',CID]);after=observed();assert before==after
 result={'schema':'A119_FIXED_BACKEND_LOG_PROJECTION_V1','observedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'before':before,'after':after,'projection':project(raw),'readOnly':True,'logContentReadByModel':False,'originalFailurePreserved':True,'newBackendStarts':0,'helperSha256':hashlib.sha256(pathlib.Path(__file__).read_bytes()).hexdigest()}
 with OUT.open('x') as f:json.dump(result,f,indent=2);f.write('\n')
 print(json.dumps({'status':'PUBLIC_DIAGNOSTIC_WRITTEN','output':str(OUT)}))
if __name__=='__main__':
 try:main()
 except BaseException:raise SystemExit('A119_BACKEND_DIAGNOSTIC_REFUSED')
